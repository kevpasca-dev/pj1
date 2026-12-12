// Periksa layanan docker-compose.dev.yml dari sisi aplikasi (T-00.08). Jalankan dari root setelah
// `pnpm docker:up` (dan `pnpm db:deploy`):
//   node docker/dev-check.mjs
// Memeriksa ekstensi PostgreSQL (hris & hris_test), Redis, S3 SeaweedFS (bucket, presigned PUT/GET,
// CORS dari origin web dev), dan Mailpit (SMTP + API). Kredensial = nilai bawaan dev compose.
import { createRequire } from 'node:module';
import net from 'node:net';

const require = createRequire(new URL('../apps/api/package.json', import.meta.url));
const {
  S3Client,
  ListBucketsCommand,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
} = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');
const { Client } = createRequire(new URL('../packages/database/package.json', import.meta.url))(
  'pg',
);
const nodemailer = require('nodemailer');

const env = process.env;
const PG = `postgresql://${env.POSTGRES_USER ?? 'hris'}:${env.POSTGRES_PASSWORD ?? 'hris_dev_password'}@localhost:5432`;
let failed = 0;
/** Ringkas respons galat XML S3 menjadi "Code: Message". */
const s3Error = (xml) =>
  [/<Code>([^<]*)/, /<Message>([^<]*)/]
    .map((re) => xml.match(re)?.[1])
    .filter(Boolean)
    .join(': ') || xml.slice(0, 200);
async function check(name, fn) {
  try {
    const detail = await fn();
    console.log(`✓ ${name}${detail ? ` — ${detail}` : ''}`);
  } catch (error) {
    failed++;
    console.error(`✗ ${name}: ${error?.message || error?.code || String(error)}`);
    if (env.GITHUB_ACTIONS) {
      console.log(
        `::error title=dev-check::${name}: ${error?.message || error?.code || String(error)}`,
      );
    }
  }
}

for (const db of ['hris', 'hris_test']) {
  await check(`PostgreSQL ${db}: ekstensi vector, pgcrypto, citext`, async () => {
    const client = new Client({ connectionString: `${PG}/${db}` });
    await client.connect();
    try {
      const { rows } = await client.query(
        "select extname from pg_extension where extname in ('vector','pgcrypto','citext') order by 1",
      );
      const names = rows.map((r) => r.extname).join(',');
      if (names !== 'citext,pgcrypto,vector') throw new Error(`hanya ${names || '(tidak ada)'}`);
      await client.query("select '[1,2,3]'::vector <-> '[1,2,4]'::vector as d");
      return names;
    } finally {
      await client.end();
    }
  });
}

await check('PostgreSQL hris: migrasi Prisma terpasang', async () => {
  const client = new Client({ connectionString: `${PG}/hris` });
  await client.connect();
  try {
    const { rows } = await client.query(
      'select count(*)::int as n from _prisma_migrations where finished_at is not null',
    );
    if (rows[0].n < 1) throw new Error('belum ada migrasi');
    return `${rows[0].n} migrasi`;
  } finally {
    await client.end();
  }
});

await check(
  'Redis: PING',
  () =>
    new Promise((resolve, reject) => {
      const socket = net.connect(6379, '127.0.0.1');
      socket.setTimeout(5000, () => reject(new Error('timeout')));
      socket.on('error', reject);
      socket.on('data', (data) => {
        socket.end();
        data.toString().startsWith('+PONG') ? resolve('PONG') : reject(new Error(data.toString()));
      });
      socket.write('PING\r\n');
    }),
);

const s3 = new S3Client({
  endpoint: 'http://localhost:9000',
  region: 'us-east-1',
  forcePathStyle: true,
  // Sama dengan StorageService API: tanpa checksum otomatis di presigned URL.
  requestChecksumCalculation: 'WHEN_REQUIRED',
  responseChecksumValidation: 'WHEN_REQUIRED',
  credentials: {
    accessKeyId: env.S3_ACCESS_KEY ?? 'hris_minio',
    secretAccessKey: env.S3_SECRET_KEY ?? 'hris_minio_password',
  },
});

await check('S3: bucket dev tersedia', async () => {
  const { Buckets = [] } = await s3.send(new ListBucketsCommand({}));
  const names = Buckets.map((b) => b.Name);
  for (const b of ['hris-documents', 'hris-attendance-photos']) {
    if (!names.includes(b)) throw new Error(`bucket ${b} tidak ada (ada: ${names.join(',')})`);
  }
  return names.join(', ');
});

await check('S3: presigned PUT/GET dari browser (CORS origin web dev)', async () => {
  const key = `dev-check/${Date.now()}.txt`;
  const Bucket = 'hris-documents';
  const origin = 'http://localhost:3000';
  const putUrl = await getSignedUrl(
    s3,
    new PutObjectCommand({ Bucket, Key: key, ContentType: 'text/plain', ContentLength: 9 }),
    { expiresIn: 60 },
  );
  const preflight = await fetch(putUrl, {
    method: 'OPTIONS',
    headers: {
      Origin: origin,
      'Access-Control-Request-Method': 'PUT',
      'Access-Control-Request-Headers': 'content-type',
    },
  });
  const allowed = preflight.headers.get('access-control-allow-origin');
  if (!preflight.ok || (allowed !== '*' && allowed !== origin)) {
    throw new Error(`preflight CORS ${preflight.status}, allow-origin=${allowed}`);
  }
  const put = await fetch(putUrl, {
    method: 'PUT',
    headers: { Origin: origin, 'content-type': 'text/plain' },
    body: 'halo hris',
  });
  if (!put.ok) throw new Error(`PUT ${put.status}: ${s3Error(await put.text())}`);
  const getUrl = await getSignedUrl(s3, new GetObjectCommand({ Bucket, Key: key }), {
    expiresIn: 60,
  });
  const got = await fetch(getUrl);
  const text = await got.text();
  if (text !== 'halo hris') throw new Error(`GET ${got.status}: ${text.slice(0, 120)}`);
  const unsigned = await fetch(`http://localhost:9000/${Bucket}/${key}`);
  if (unsigned.ok) throw new Error('objek bisa dibaca tanpa tanda tangan (bucket publik)');
  await s3.send(new DeleteObjectCommand({ Bucket, Key: key }));
  return `tanpa tanda tangan → ${unsigned.status}`;
});

await check('Mailpit: kirim lewat SMTP 1025 & terbaca di API 8025', async () => {
  const subject = `dev-check ${Date.now()}`;
  await nodemailer
    .createTransport({ host: 'localhost', port: 1025, secure: false })
    .sendMail({ from: 'hris@example.com', to: 'uji@example.com', subject, text: 'halo' });
  const res = await fetch(
    `http://localhost:8025/api/v1/search?query=${encodeURIComponent(subject)}`,
  );
  const body = await res.json();
  if (!res.ok || !body.messages?.length) throw new Error(`pesan tidak ditemukan (${res.status})`);
  return `${body.messages.length} pesan`;
});

if (failed) {
  console.error(`\n${failed} pemeriksaan gagal`);
  process.exit(1);
}
console.log('\nSemua layanan dev siap.');
