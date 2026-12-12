#!/usr/bin/env bash
# Uji asap stack produksi (T-12.01–03, T-12.07) dengan image yang SUDAH dibangun:
#   IMAGE_REGISTRY=local IMAGE_TAG=ci docker/smoke-test.sh
# Membuat .env sementara dengan secret acak, menyalakan docker-compose.prod.yml dengan domain
# localhost (Caddy memakai CA internal), lalu memeriksa: migrasi, peran DB berhak minimum,
# kesehatan api/worker/web, routing & keamanan Caddy, metrik, bootstrap + login, serta backup
# WAL-G dan uji restore. Semua kontainer & volume dihapus di akhir. Dipakai workflow Docker.
set -euo pipefail
cd "$(dirname "$0")/.."

: "${IMAGE_REGISTRY:?isi IMAGE_REGISTRY}" "${IMAGE_TAG:?isi IMAGE_TAG}"
ENV_FILE="$(mktemp)"
OUT_FILE="$(mktemp)"
C=(docker compose -p hris-smoke -f docker/docker-compose.prod.yml --env-file "$ENV_FILE")
rnd() { openssl rand -hex "${1:-24}"; }
log() { echo "::group::$*" 2>/dev/null || true; echo "[smoke] $*"; }
end() { echo "::endgroup::" 2>/dev/null || true; }
annotate() { # judul, isi multibaris → anotasi ::error (terlihat di ringkasan run GitHub)
  local body
  body=$(sed -e 's/%/%25/g' -e 's/\r//g' | awk 'BEGIN{ORS="%0A"} {print}')
  echo "::error title=$1::$body"
}
fail() {
  echo "[smoke] GAGAL: $*" >&2
  tail -n 40 "$OUT_FILE" | cut -c1-300 | annotate "keluaran terakhir" || true
  "${C[@]}" ps -a --format 'table {{.Service}}\t{{.Status}}' 2>&1 | annotate "GAGAL: $*" || true
  for svc in migrate api worker web caddy postgres backup seaweedfs storage-init prometheus grafana; do
    "${C[@]}" logs --no-color --tail 25 "$svc" 2>&1 | cut -c1-300 | annotate "log $svc" || true
  done
  "${C[@]}" logs --tail 120 || true
  exit 1
}
trap 'echo "perintah gagal: $BASH_COMMAND" | annotate "smoke-test.sh baris $LINENO"' ERR
cleanup() {
  "${C[@]}" down -v --remove-orphans >/dev/null 2>&1 || true
  rm -f "$ENV_FILE" "$OUT_FILE"
}
trap cleanup EXIT

PG_PW=$(rnd) API_PW=$(rnd) FACE_PW=$(rnd)
cat >"$ENV_FILE" <<EOF
DEPLOY_ENV=smoke
IMAGE_REGISTRY=$IMAGE_REGISTRY
IMAGE_TAG=$IMAGE_TAG
APP_DOMAIN=localhost
STORAGE_DOMAIN=files.localhost
ACME_EMAIL=smoke@example.com
POSTGRES_USER=hris
POSTGRES_PASSWORD=$PG_PW
POSTGRES_DB=hris
APP_DATABASE_URL=postgresql://hris_api:$API_PW@postgres:5432/hris
FACE_DATABASE_URL=postgresql://hris_api_face:$FACE_PW@postgres:5432/hris
REDIS_PASSWORD=$(rnd)
JWT_ACCESS_SECRET=$(rnd 32)
TOKEN_HASH_SECRET=$(rnd 32)
FACE_EMBEDDING_KEY=$(openssl rand -base64 32)
S3_ACCESS_KEY=hris_smoke
S3_SECRET_KEY=$(rnd)
WALG_LIBSODIUM_KEY=$(rnd 32)
SMTP_HOST=localhost
MAIL_FROM=smoke@example.com
METRICS_TOKEN=$(rnd 24)
GRAFANA_ADMIN_PASSWORD=$(rnd)
EOF
METRICS_TOKEN=$(grep '^METRICS_TOKEN=' "$ENV_FILE" | cut -d= -f2)
GRAFANA_PW=$(grep '^GRAFANA_ADMIN_PASSWORD=' "$ENV_FILE" | cut -d= -f2)
# Sumber secret `metrics_token` (environment: METRICS_TOKEN) dibaca dari environment compose.
export METRICS_TOKEN

log "infrastruktur: postgres (+WAL-G), redis, seaweedfs"
"${C[@]}" up -d --wait postgres redis seaweedfs >"$OUT_FILE" 2>&1 || fail "infrastruktur tidak sehat"
cat "$OUT_FILE"
end

log "migrasi"
"${C[@]}" run --rm migrate >"$OUT_FILE" 2>&1 || fail "migrasi"
cat "$OUT_FILE"
end

log "peran database berhak minimum"
"${C[@]}" exec -T postgres psql -v ON_ERROR_STOP=1 -U hris -d hris \
  < packages/database/sql/least-privilege.sql >/dev/null || fail "least-privilege.sql"
"${C[@]}" exec -T postgres psql -v ON_ERROR_STOP=1 -U hris -d hris -q <<SQL || fail "buat peran login"
CREATE ROLE hris_api LOGIN PASSWORD '$API_PW' IN ROLE hris_app;
CREATE ROLE hris_api_face LOGIN PASSWORD '$FACE_PW' IN ROLE hris_face;
SQL
end

log "aplikasi: api, worker, web, caddy, backup (menunggu sehat, maks. 6 menit)"
"${C[@]}" up -d --wait --wait-timeout 360 api worker web caddy backup >"$OUT_FILE" 2>&1 || fail "layanan tidak sehat"
cat "$OUT_FILE"
"${C[@]}" ps
end

log "routing & keamanan lewat Caddy (HTTPS, CA internal)"
code() { curl -sk -o /dev/null -w '%{http_code}' --resolve "$1:443:127.0.0.1" "https://$1$2"; }
expect() { # host path status
  local got
  got=$(code "$1" "$2")
  echo "  https://$1$2 → $got"
  [ "$got" = "$3" ] || fail "https://$1$2 diharapkan $3, dapat $got"
}
expect localhost /login 200
expect localhost /manifest.webmanifest 200
expect localhost /sw.js 200
expect localhost /offline.html 200
expect localhost /api/v1/health 404
expect localhost /metrics 404
redirect=$(curl -s -o /dev/null -w '%{http_code}' http://localhost/login)
echo "  http://localhost/login → $redirect"
[ "$redirect" = 308 ] || fail "HTTP harus dialihkan ke HTTPS (308), dapat $redirect"
headers=$(curl -skI --resolve localhost:443:127.0.0.1 https://localhost/login)
grep -qi '^strict-transport-security:' <<<"$headers" || fail "header HSTS tidak ada"
grep -qi '^content-security-policy:' <<<"$headers" || fail "header CSP tidak ada"
grep -qi '^server:' <<<"$headers" && fail "header Server seharusnya dihapus"
storage=$(code files.localhost /healthz)
echo "  https://files.localhost/healthz → $storage"
[ "$storage" = 200 ] || fail "storage tidak bisa diakses lewat Caddy"
end

log "readiness & metrik (jaringan internal)"
apijs() { "${C[@]}" exec -T api node -e "$1" "${@:2}"; }
apijs "fetch('http://127.0.0.1:4000/api/v1/health/ready').then(r=>r.json()).then(j=>{console.log(JSON.stringify(j));process.exit((j.data??j).status==='ok'?0:1)})" \
  || fail "API belum siap"
"${C[@]}" exec -T worker node -e "fetch('http://127.0.0.1:4001/health/ready').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))" \
  || fail "worker belum siap"
apijs "fetch('http://127.0.0.1:4000/api/v1/metrics',{headers:{authorization:'Bearer $METRICS_TOKEN'}}).then(r=>r.text()).then(t=>{const ok=t.includes('hris_http_request_duration_seconds')&&t.includes('hris_queue_jobs');console.log(ok?'  metrik ok':'  metrik kosong');process.exit(ok?0:1)})" \
  || fail "metrik"
end

log "bootstrap perusahaan + Super Admin, lalu login"
out=$("${C[@]}" run --rm --no-deps -e BOOTSTRAP_COMPANY_NAME="PT Uji Asap" -e BOOTSTRAP_COMPANY_CODE=SMOKE \
  -e BOOTSTRAP_ADMIN_EMAIL=admin@smoke.example -e BOOTSTRAP_PRINT_PASSWORD=1 api node dist/cli/bootstrap.js 2>&1) \
  || { echo "$out" | grep -v 'Password sementara'; fail "bootstrap"; }
ADMIN_PW=$(sed -n 's/^Password sementara (ganti segera setelah login): //p' <<<"$out")
echo "::add-mask::$ADMIN_PW"
grep -v 'Password sementara' <<<"$out"
apijs "fetch('http://127.0.0.1:4000/api/v1/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({identifier:'admin@smoke.example',password:process.argv[1]})}).then(async r=>{const j=await r.json();console.log('  login', r.status, j.data?.user?.role ?? '');process.exit(r.ok?0:1)})" "$ADMIN_PW" \
  || fail "login Super Admin"
end

log "backup WAL-G + uji restore"
"${C[@]}" exec -T postgres psql -U hris -d hris -qc 'select pg_switch_wal()' >/dev/null
"${C[@]}" exec -T backup /usr/local/bin/hris-backup/backup-scheduler.sh --now || fail "backup"
"${C[@]}" exec -T backup wal-g backup-list || fail "daftar backup"
"${C[@]}" exec -T backup /usr/local/bin/hris-backup/restore-test.sh || fail "uji restore"
archived=$("${C[@]}" exec -T postgres psql -U hris -d hris -tAc 'select archived_count from pg_stat_archiver')
failed=$("${C[@]}" exec -T postgres psql -U hris -d hris -tAc 'select failed_count from pg_stat_archiver')
echo "  WAL terarsip: $archived, gagal: $failed"
[ "$archived" -ge 1 ] && [ "$failed" = 0 ] || fail "arsip WAL"
end

log "monitoring: Prometheus (scrape API ber-token, aturan alert) + Grafana (datasource, dasbor)"
M=("${C[@]}" --profile monitoring)
"${M[@]}" up -d --wait --wait-timeout 180 prometheus grafana >"$OUT_FILE" 2>&1 || fail "monitoring tidak jalan"
cat "$OUT_FILE"
promq() { "${M[@]}" exec -T prometheus wget -qO- "http://127.0.0.1:9090$1"; }
jsq() { node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const j=JSON.parse(s);const r=($1);console.log(r);process.exit(r===false?1:0)})"; }
target=""
for _ in $(seq 1 24); do
  target=$(promq /api/v1/targets 2>/dev/null | jsq "(j.data.activeTargets.find(t=>t.labels.job==='hris-api')||{}).health+' '+((j.data.activeTargets.find(t=>t.labels.job==='hris-api')||{}).lastError||'')" || true)
  case "$target" in up*) break ;; esac
  sleep 5
done
echo "  target hris-api: $target"
case "$target" in up*) ;; *) fail "Prometheus tidak bisa mengikis API ($target)" ;; esac
# Aturan dievaluasi tiap evaluation_interval (30 dtk); sebelum itu health = "unknown".
rules=""
for _ in $(seq 1 18); do
  rules=$(promq /api/v1/rules | jsq "(()=>{const r=j.data.groups.flatMap(g=>g.rules);const c=k=>r.filter(x=>x.health===k).length;const err=r.filter(x=>x.health==='err').map(x=>x.name+': '+x.lastError);return r.length+' aturan, ok='+c('ok')+' belum='+c('unknown')+(err.length?' GALAT '+err.join('; '):'')})()" || true)
  case "$rules" in *GALAT*) break ;; *"belum=0"*) break ;; esac
  sleep 5
done
echo "  aturan alert: $rules"
case "$rules" in
  *GALAT*) fail "aturan alert Prometheus: $rules" ;;
  6\ aturan,\ ok=6\ belum=0) ;;
  *) fail "aturan alert Prometheus belum dievaluasi/tidak lengkap: $rules" ;;
esac
promq '/api/v1/query?query=hris_http_request_duration_seconds_count' | jsq "(()=>{console.log('  seri hris_http_request_duration_seconds_count:',j.data.result.length);return j.data.result.length>0})()" \
  || fail "metrik HRIS tidak masuk Prometheus"
gf() { curl -fsS -u "admin:$GRAFANA_PW" "http://127.0.0.1:3001$1"; }
for _ in $(seq 1 24); do gf /api/health >/dev/null 2>&1 && break; sleep 5; done
gf /api/health | jsq "j.database==='ok'" || fail "Grafana tidak sehat"
gf /api/datasources/uid/prometheus/health | jsq "(()=>{console.log('  datasource:',j.status,j.message);return j.status==='OK'})()" \
  || fail "datasource Prometheus di Grafana"
gf /api/dashboards/uid/hris-overview | jsq "(()=>{console.log('  dasbor:',j.dashboard.title,'panel:',j.dashboard.panels.length);return j.dashboard.panels.length>0})()" \
  || fail "dasbor Grafana tidak terprovisi"
end

log "ukuran image"
docker image ls --format '{{.Repository}}:{{.Tag}} {{.Size}}' | grep -E "hris-(api|web|migrate|postgres)" || true
end

echo "[smoke] SEMUA PEMERIKSAAN LULUS"
