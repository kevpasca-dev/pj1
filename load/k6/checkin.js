/**
 * Uji beban T-11.05: N karyawan check-in wajah BERSAMAAN (bawaan 200) seperti jam masuk.
 *
 * Persiapan (API dengan FACE_ENGINE=synthetic):
 *   LOAD_USERS=200 pnpm --filter @hris/api load:seed     → load/data/users.json + frames/
 * Jalankan:
 *   k6 run -e API_URL=http://localhost:4000/api/v1 load/k6/checkin.js
 *
 * Setiap VU meniru satu ponsel (X-Forwarded-For berbeda): login di setup(), lalu semua VU
 * menunggu di titik start yang sama dan melakukan tantangan → check-in (frame sintetis).
 * Ambang mengikuti PRD §NFR: verifikasi wajah p95 < 1,5 s; API non-wajah p95 < 300 ms.
 */
import http from 'k6/http';
import { check, fail, sleep } from 'k6';
import { Counter, Trend } from 'k6/metrics';

const API = (__ENV.API_URL || 'http://localhost:4000/api/v1').replace(/\/$/, '');
const DATA = __ENV.LOAD_DATA_DIR || '../data';
const data = JSON.parse(open(`${DATA}/users.json`));
const VUS = Math.min(Number(__ENV.VUS || 200), data.users.length);
const LABELS = ['NEUTRAL', 'TURN_LEFT', 'TURN_RIGHT', 'BLINK', 'SMILE'];
// Init context dijalankan per VU: muat HANYA frame milik VU ini (__VU 1-based; 0 = fase setup)
// agar memori tidak membengkak (200 VU × 1000 frame).
const myFrames =
  __VU > 0 && __VU <= VUS
    ? Object.fromEntries(LABELS.map((l) => [l, open(`${DATA}/frames/${__VU - 1}-${l}.png`, 'b')]))
    : null;

const checkinDuration = new Trend('checkin_duration', true);
const checkinResults = new Counter('checkin_results');

export const options = {
  setupTimeout: '10m',
  scenarios: {
    jam_masuk: {
      executor: 'per-vu-iterations',
      vus: VUS,
      iterations: 1,
      maxDuration: '5m',
    },
  },
  thresholds: {
    'http_req_failed{name:checkin}': ['rate<0.01'],
    'http_req_duration{name:checkin}': ['p(95)<1500'],
    'http_req_duration{name:challenge}': ['p(95)<300'],
    'checks{step:checkin}': ['rate>0.99'],
  },
  summaryTrendStats: ['avg', 'min', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
};

const ipFor = (i) => `10.${100 + (i >> 16)}.${(i >> 8) & 255}.${i & 255}`;
const headers = (i, token) => ({
  'X-Forwarded-For': ipFor(i + 1),
  'User-Agent': `k6-hris-load/${i}`,
  ...(token ? { Authorization: `Bearer ${token}` } : {}),
});

export function setup() {
  const tokens = [];
  for (let i = 0; i < VUS; i++) {
    const res = http.post(
      `${API}/auth/login`,
      JSON.stringify({ identifier: data.users[i], password: data.password }),
      { headers: { ...headers(i), 'Content-Type': 'application/json' }, tags: { name: 'login' } },
    );
    if (res.status !== 200) fail(`login ${i} gagal: ${res.status}`);
    tokens.push(res.json('data.accessToken'));
  }
  // Semua VU mulai bersamaan beberapa detik setelah setup selesai.
  return { tokens, startAt: Date.now() + 5_000 };
}

export default function (ctx) {
  const i = __VU - 1;
  const token = ctx.tokens[i];
  const wait = ctx.startAt - Date.now();
  if (wait > 0) sleep(wait / 1000);

  const ch = http.post(`${API}/attendance/challenge`, '{}', {
    headers: { ...headers(i, token), 'Content-Type': 'application/json' },
    tags: { name: 'challenge' },
  });
  if (!check(ch, { 'tantangan dibuat': (r) => r.status === 201 }, { step: 'challenge' })) return;
  const { nonce, actions } = ch.json('data');
  const labels = ['NEUTRAL', ...actions];

  const fields = [
    ['nonce', nonce],
    ['idempotencyKey', `k6-${data.run}-${i}-${Date.now()}`],
    ['frameLabels', labels.join(',')],
    ['clientLiveness', '0.9'],
    ['latitude', String(data.location.latitude)],
    ['longitude', String(data.location.longitude)],
    ['accuracy', '10'],
  ];
  const files = labels.map((label, n) => ['frames', `frame-${n}.png`, myFrames[label]]);
  const form = multipart(fields, files);
  const res = http.post(`${API}/attendance/check-in`, form.body, {
    headers: { ...headers(i, token), 'Content-Type': form.contentType },
    tags: { name: 'checkin' },
  });
  checkinDuration.add(res.timings.duration);
  const result = res.status === 201 ? res.json('data.result') : `HTTP_${res.status}`;
  checkinResults.add(1, { result });
  check(
    res,
    {
      'check-in tercatat': (r) =>
        r.status === 201 && ['ACCEPTED', 'PENDING_REVIEW'].includes(result),
    },
    { step: 'checkin' },
  );
}

/**
 * Multipart manual: objek body k6 tidak bisa memuat field `frames` berulang, padahal API
 * (sama seperti klien web) menerima beberapa frame dengan nama field yang sama.
 */
function multipart(fields, files) {
  const boundary = `----hrisk6${Math.random().toString(16).slice(2)}`;
  const chunks = [];
  for (const [name, value] of fields) {
    chunks.push(
      utf8(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`),
    );
  }
  for (const [name, filename, data] of files) {
    chunks.push(
      utf8(
        `--${boundary}\r\nContent-Disposition: form-data; name="${name}"; filename="${filename}"\r\nContent-Type: image/png\r\n\r\n`,
      ),
      new Uint8Array(data),
      utf8('\r\n'),
    );
  }
  chunks.push(utf8(`--${boundary}--\r\n`));
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return { body: out.buffer, contentType: `multipart/form-data; boundary=${boundary}` };
}

/** Teks ASCII/UTF-8 → byte (k6 tidak menyediakan TextEncoder). */
function utf8(text) {
  return Uint8Array.from(unescape(encodeURIComponent(text)), (ch) => ch.charCodeAt(0));
}
