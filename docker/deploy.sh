#!/usr/bin/env bash
# Deploy satu rilis di server (dipanggil workflow CD lewat SSH, atau manual):
#   docker/deploy.sh v1.2.3
# Urutan: pull image → backup darurat → migrasi → ganti container → tunggu sehat.
# Gagal sehat → container aplikasi dikembalikan ke tag sebelumnya (migrasi tidak di-rollback:
# migrasi wajib kompatibel mundur satu rilis, lihat docs/runbook.md).
set -euo pipefail

TAG="${1:?pakai: deploy.sh <tag-image>}"
cd "$(dirname "$0")/.."
ENV_FILE=docker/.env.prod
C=(docker compose -f docker/docker-compose.prod.yml --env-file "$ENV_FILE")
log() { echo "[deploy] $(date -Is) $*"; }

[ -f "$ENV_FILE" ] || { log "tidak ada $ENV_FILE"; exit 1; }
PREV="$(grep -E '^IMAGE_TAG=' "$ENV_FILE" | cut -d= -f2- || true)"
set_tag() { sed -i "s/^IMAGE_TAG=.*/IMAGE_TAG=$1/" "$ENV_FILE"; }

log "rilis $TAG (sebelumnya: ${PREV:-tidak ada})"
set_tag "$TAG"
if ! "${C[@]}" pull web api worker migrate; then
  set_tag "$PREV"
  log "GAGAL menarik image $TAG"
  exit 1
fi
"${C[@]}" up -d --build postgres redis seaweedfs storage-init backup

if [ "${SKIP_BACKUP:-0}" != "1" ] && "${C[@]}" ps --status running backup | grep -q backup; then
  log "base backup sebelum migrasi"
  "${C[@]}" exec -T backup /usr/local/bin/hris-backup/backup-scheduler.sh --now
fi

log "migrasi database"
if ! "${C[@]}" run --rm migrate; then
  set_tag "$PREV"
  log "GAGAL migrasi; rilis dibatalkan (container lama tetap berjalan)"
  exit 1
fi

"${C[@]}" up -d --remove-orphans web api worker caddy

wait_healthy() {
  for _ in $(seq 1 60); do
    local bad=0
    for svc in api worker web; do
      id="$("${C[@]}" ps -q "$svc")"
      state="$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$id" 2>/dev/null || echo missing)"
      [ "$state" = healthy ] || bad=1
    done
    [ "$bad" = 0 ] && return 0
    sleep 5
  done
  return 1
}

if wait_healthy; then
  log "BERHASIL: $TAG sehat"
  docker image prune -f >/dev/null
  exit 0
fi

log "GAGAL: $TAG tidak sehat dalam 5 menit"
"${C[@]}" logs --tail 80 api worker web || true
if [ -n "$PREV" ] && [ "$PREV" != "$TAG" ]; then
  log "rollback aplikasi ke $PREV"
  set_tag "$PREV"
  "${C[@]}" up -d web api worker
  wait_healthy && log "rollback ke $PREV sehat" || log "rollback juga tidak sehat — tangani manual"
fi
exit 1
