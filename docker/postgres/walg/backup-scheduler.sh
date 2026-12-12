#!/usr/bin/env bash
# Penjadwal backup (container `backup`, user postgres, berbagi volume data dengan `postgres`):
# - setiap hari pukul BACKUP_AT (HHMM, zona TZ): base backup WAL-G + hapus backup lama
#   (simpan BACKUP_RETAIN_FULL base backup terakhir beserta WAL-nya → PITR dalam rentang itu);
# - setiap BACKUP_RESTORE_TEST_DOW (0=Minggu … 6=Sabtu): uji restore otomatis setelah backup.
# Hasil dicetak ke log container; bila BACKUP_HEARTBEAT_URL diisi, sukses/gagal dilaporkan ke sana.
set -euo pipefail

BACKUP_AT="${BACKUP_AT:-0130}"
RETAIN="${BACKUP_RETAIN_FULL:-7}"
TEST_DOW="${BACKUP_RESTORE_TEST_DOW:-0}"
STATE=/tmp/hris-backup-last
log() { echo "[backup] $(date -Is) $*"; }

heartbeat() { # $1 = "" (sukses) | "/fail"
  [ -n "${BACKUP_HEARTBEAT_URL:-}" ] || return 0
  curl -fsS -m 10 --retry 3 "${BACKUP_HEARTBEAT_URL}$1" >/dev/null || log "heartbeat gagal dikirim"
}

run_backup() {
  log "mulai base backup"
  if wal-g backup-push "$PGDATA" && wal-g delete retain FULL "$RETAIN" --confirm; then
    log "base backup selesai; retensi $RETAIN backup penuh"
    if [ "$(date +%w)" = "$TEST_DOW" ]; then
      /usr/local/bin/hris-backup/restore-test.sh || { heartbeat /fail; return 1; }
    fi
    heartbeat ""
  else
    log "BACKUP GAGAL"
    heartbeat /fail
    return 1
  fi
}

if [ "${1:-}" = "--now" ]; then run_backup; exit $?; fi

log "penjadwal aktif: harian ${BACKUP_AT}, uji restore hari ke-${TEST_DOW}"
while true; do
  today="$(date +%F)"
  if [ "$(date +%H%M)" \> "$BACKUP_AT" ] || [ "$(date +%H%M)" = "$BACKUP_AT" ]; then
    if [ "$(cat "$STATE" 2>/dev/null || true)" != "$today" ]; then
      run_backup || true
      echo "$today" > "$STATE"
    fi
  fi
  sleep 60
done
