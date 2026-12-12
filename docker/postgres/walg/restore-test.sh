#!/usr/bin/env bash
# Uji restore (T-12.07): ambil base backup terbaru + putar ulang WAL ke direktori sementara,
# jalankan PostgreSQL di socket lokal (tanpa TCP), lalu periksa data. Tidak menyentuh database
# produksi. Untuk PITR ke waktu tertentu: RESTORE_TARGET_TIME="2026-12-01 10:00:00+07".
set -euo pipefail
log() { echo "[restore-test] $(date -Is) $*"; }

DIR="$(mktemp -d /tmp/hris-restore.XXXXXX)"
PORT=55499
cleanup() {
  status=$?
  if [ "$status" != 0 ] && [ -f "$DIR/restore.log" ]; then
    log "GAGAL (kode $status); log PostgreSQL terakhir:"
    tail -n 40 "$DIR/restore.log" >&2 || true
  fi
  pg_ctl -D "$DIR" -m immediate stop >/dev/null 2>&1 || true
  rm -rf "$DIR"
}
trap cleanup EXIT

start=$(date +%s)
log "ambil backup ${RESTORE_BACKUP:-LATEST} ke $DIR"
wal-g backup-fetch "$DIR" "${RESTORE_BACKUP:-LATEST}"
chmod 0700 "$DIR"
rm -f "$DIR/postmaster.pid"
touch "$DIR/recovery.signal"
{
  echo "restore_command = 'wal-g wal-fetch %f %p'"
  echo "recovery_target_action = 'promote'"
  [ -n "${RESTORE_TARGET_TIME:-}" ] && echo "recovery_target_time = '${RESTORE_TARGET_TIME}'"
  echo "archive_mode = off"
  # Tanpa hot standby: tidak ada syarat max_connections dkk. >= primer (primer memakai 200),
  # dan koneksi baru diterima setelah recovery selesai & promote.
  echo "hot_standby = off"
  echo "listen_addresses = ''"
  echo "unix_socket_directories = '/tmp'"
  echo "port = ${PORT}"
} >> "$DIR/postgresql.auto.conf"

pg_ctl -D "$DIR" -w -t 900 -l "$DIR/restore.log" start
psql_q() { psql -h /tmp -p "$PORT" -U "${POSTGRES_USER:-postgres}" -d "${POSTGRES_DB:-postgres}" -tAc "$1"; }
for _ in $(seq 1 900); do
  [ "$(psql_q 'select pg_is_in_recovery()')" = "f" ] && break
  sleep 1
done
[ "$(psql_q 'select pg_is_in_recovery()')" = "f" ] || { log "GAGAL: recovery tidak selesai"; exit 1; }

companies=$(psql_q 'select count(*) from companies')
users=$(psql_q 'select count(*) from users')
last_audit=$(psql_q 'select coalesce(max(created_at)::text, '"'"'-'"'"') from audit_logs')
migrations=$(psql_q 'select count(*) from _prisma_migrations where finished_at is not null')
[ "$companies" -ge 1 ] && [ "$migrations" -ge 1 ] || { log "GAGAL: data kosong"; exit 1; }
log "BERHASIL dalam $(( $(date +%s) - start )) dtk: perusahaan=$companies pengguna=$users migrasi=$migrations audit_terakhir=$last_audit"
