# syntax=docker/dockerfile:1.7
# PostgreSQL 16 + pgvector + WAL-G (T-12.07): arsip WAL berkelanjutan & base backup ke S3/MinIO.
#   docker build -t hris-postgres docker/postgres
FROM pgvector/pgvector:pg16

ARG WALG_VERSION=v3.0.10
# SHA-256 berkas rilis resmi wal-g-pg-22.04-amd64.tar.gz (dari .sha256 di halaman rilis).
ARG WALG_SHA256=5dac31ca337fda10a0e22cf722ee751cd64d4b972fb99fe3cedac1f73f5a2fa4
ADD --checksum=sha256:${WALG_SHA256} \
    https://github.com/wal-g/wal-g/releases/download/${WALG_VERSION}/wal-g-pg-22.04-amd64.tar.gz \
    /tmp/wal-g.tar.gz
RUN tar -xzf /tmp/wal-g.tar.gz -C /tmp \
 && install -m 0755 /tmp/wal-g-pg-22.04-amd64 /usr/local/bin/wal-g \
 && rm -f /tmp/wal-g* \
 && apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl \
 && rm -rf /var/lib/apt/lists/* \
 && wal-g --version

COPY init-prod.sql /docker-entrypoint-initdb.d/01-init.sql
COPY --chmod=0755 walg/ /usr/local/bin/hris-backup/
