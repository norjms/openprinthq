# OpenPrintHQ Farm's slicing service: OrcaSlicer's command line behind a small HTTP API.
#
# OrcaSlicer is taken from a release's Linux AppImage and checked against its SHA-256: OrcaSlicer's own
# release, or James's fork (norjms/OrcaSlicer) while the farm needs fixes OrcaSlicer has not released yet.
# The release, file names, version and checksums come from slicer/orcaslicer.env, passed in as build arguments.
# Debian, not Ubuntu, underneath: the same libraries OrcaSlicer's Ubuntu 24.04 build
# needs, from Debian's own mirrors.
ARG ORCASLICER_VERSION
ARG ORCA_SLICER_API_COMMIT

FROM node:22-bookworm AS api
ARG ORCA_SLICER_API_COMMIT
WORKDIR /src
RUN test -n "$ORCA_SLICER_API_COMMIT" \
 && git init -q . \
 && git remote add origin https://github.com/maziggy/orca-slicer-api.git \
 && git fetch -q --depth 1 origin "$ORCA_SLICER_API_COMMIT" \
 && git checkout -q FETCH_HEAD \
 && npm ci --no-audit --no-fund \
 && npm run build \
 && npm prune --omit=dev

FROM node:22-bookworm AS orca
ARG TARGETARCH
ARG ORCASLICER_VERSION
ARG ORCASLICER_REPO=OrcaSlicer/OrcaSlicer
ARG ORCASLICER_TAG
ARG ORCASLICER_AMD64_FILE
ARG ORCASLICER_AMD64_SHA256
ARG ORCASLICER_ARM64_FILE
ARG ORCASLICER_ARM64_SHA256
WORKDIR /opt
RUN set -eu; \
    test -n "$ORCASLICER_VERSION"; \
    base="https://github.com/${ORCASLICER_REPO}/releases/download/${ORCASLICER_TAG:-v$ORCASLICER_VERSION}"; \
    case "$TARGETARCH" in \
      amd64) file="${ORCASLICER_AMD64_FILE:-OrcaSlicer_Linux_AppImage_Ubuntu2404_V${ORCASLICER_VERSION}.AppImage}"; sum="$ORCASLICER_AMD64_SHA256" ;; \
      arm64) file="${ORCASLICER_ARM64_FILE:-OrcaSlicer_Linux_AppImage_Ubuntu2404_aarch64_V${ORCASLICER_VERSION}.AppImage}"; sum="$ORCASLICER_ARM64_SHA256" ;; \
      *) echo "no OrcaSlicer build for $TARGETARCH" >&2; exit 1 ;; \
    esac; \
    curl -fsSL -o orca.AppImage "$base/$file"; \
    echo "$sum  orca.AppImage" | sha256sum -c -; \
    chmod +x orca.AppImage; \
    # The AppImage magic bytes (offset 8) keep binfmt_misc from handing the file to QEMU when another
    # architecture's image is built under emulation; zeroing them after the checksum leaves a plain ELF.
    printf '\000\000\000' | dd of=orca.AppImage bs=1 seek=8 count=3 conv=notrunc status=none; \
    ./orca.AppImage --appimage-extract >/dev/null; \
    rm orca.AppImage

FROM debian:trixie-slim
ARG ORCASLICER_VERSION
ARG ORCASLICER_REPO=OrcaSlicer/OrcaSlicer
ARG ORCASLICER_TAG
ARG ORCA_SLICER_API_COMMIT
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      ca-certificates curl \
      libgl1 libgl1-mesa-dri libegl1 libopengl0 libgtk-3-0t64 libsm6 libice6 \
      libgstreamer1.0-0 libgstreamer-plugins-base1.0-0 libwebkit2gtk-4.1-0 \
 && rm -rf /var/lib/apt/lists/*
COPY --from=api /usr/local/bin/node /usr/local/bin/node
COPY --from=api /src/dist/src /app/dist
COPY --from=api /src/node_modules /app/node_modules
COPY --from=orca /opt/squashfs-root /app/squashfs-root
RUN mkdir -p /app/data
ENV PORT=3000 \
    ORCASLICER_PATH=/app/squashfs-root/AppRun \
    DATA_PATH=/app/data \
    NODE_ENV=production \
    ORCASLICER_VERSION=${ORCASLICER_VERSION}
LABEL org.opencontainers.image.title="openprinthq-farm-slicer" \
      org.opencontainers.image.version="${ORCASLICER_VERSION}" \
      org.opencontainers.image.licenses="AGPL-3.0-or-later" \
      org.openprinthq.orcaslicer.version="${ORCASLICER_VERSION}" \
      org.openprinthq.orcaslicer.release="${ORCASLICER_REPO}@${ORCASLICER_TAG}" \
      org.openprinthq.orca-slicer-api.revision="${ORCA_SLICER_API_COMMIT}"
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD curl -fsS http://localhost:3000/health || exit 1
CMD ["node", "/app/dist/index.js"]
