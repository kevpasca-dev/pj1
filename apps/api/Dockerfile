# syntax=docker/dockerfile:1.7
# Image API & worker HRIS (T-12.01). Bangun dari root repo:
#   docker build -f apps/api/Dockerfile -t hris-api .                 # runtime (api/worker)
#   docker build -f apps/api/Dockerfile --target migrate -t hris-migrate .
# Satu image runtime untuk dua proses: `node dist/main.js` (PROCESS_ROLE=api) dan
# `node dist/worker.js` (PROCESS_ROLE=worker).

ARG NODE_VERSION=26
# Debian (glibc), bukan Alpine: onnxruntime-node, sharp, dan argon2 memakai binary glibc.
FROM node:${NODE_VERSION}-bookworm-slim AS base
ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    CI=true \
    TURBO_TELEMETRY_DISABLED=1
# Mesin skema Prisma (CLI migrate) butuh OpenSSL; dipasang SEBELUM install agar Prisma memilih
# binary engine yang cocok (openssl-3.0.x), bukan cadangan openssl-1.1.x.
RUN apt-get update && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/*
WORKDIR /repo
# Node 25+ tidak lagi membawa corepack: pasang pnpm sesuai "packageManager" di package.json.
COPY package.json ./
RUN npm install -g "$(node -p "require('./package.json').packageManager")" && pnpm --version

# ---------------------------------------------------------------- build
FROM base AS build
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm fetch
COPY . .
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile --offline
RUN pnpm turbo run build --filter=@hris/api...
# Model wajah ONNX (YuNet + SFace, opencv_zoo) diunduh & diverifikasi SHA-256 oleh skrip.
RUN cd apps/api && node scripts/download-face-models.mjs
# Bundel produksi: hanya dependensi runtime + paket workspace hasil build.
# (Tanpa --offline: deploy menyusun lockfile sendiri dan bisa butuh paket yang tidak diambil fetch.)
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm --filter @hris/api deploy --prod /out/api
RUN cp -r apps/api/models /out/api/models
# onnxruntime-node membawa binary semua OS (~290 MB); sisakan Linux saja.
RUN find /out/api/node_modules/.pnpm -type d -name 'napi-v*' -path '*onnxruntime-node/bin/*' \
      -exec sh -c 'for d in "$1"/*; do [ "$(basename "$d")" = linux ] || rm -rf "$d"; done' _ {} \; \
 && du -sh /out/api /out/api/node_modules /out/api/models

# ---------------------------------------------------------------- migrate
# Job sekali jalan sebelum deploy: `prisma migrate deploy` (CLI Prisma = devDependency).
FROM build AS migrate
WORKDIR /repo/packages/database
USER node
CMD ["./node_modules/.bin/prisma", "migrate", "deploy"]

# ---------------------------------------------------------------- runtime
FROM node:${NODE_VERSION}-bookworm-slim AS runtime
ENV NODE_ENV=production \
    PORT=4000 \
    FACE_MODEL_DIR=models/face
WORKDIR /app
COPY --from=build --chown=node:node /out/api ./
USER node
EXPOSE 4000
# Liveness; readiness (DB/Redis/model) di /api/v1/health/ready dipakai orkestrator/Caddy.
HEALTHCHECK --interval=15s --timeout=5s --start-period=60s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||4000)+'/api/v1/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "--import", "./dist/instrument.js", "dist/main.js"]
