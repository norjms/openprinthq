# OpenPrintHQ's slicing: OrcaSlicer's command line behind two small HTTP APIs, each run as a container of its own.
# The farm's (the default command, port 3000) is what the engine speaks; the hub's (hub/, port 8090, "uvicorn
# hub.main:app") lists every maker's presets, slices with the hub's settings and answers with grams and times.
#
# OrcaSlicer is taken from a release's Linux AppImage and checked against its SHA-256: OrcaSlicer's own
# release, or James's fork (norjms/OrcaSlicer) while the farm needs fixes OrcaSlicer has not released yet.
# The release, file names, version and checksums come from slicer/orcaslicer.env, passed in as build arguments.
# Debian, not Ubuntu, underneath: the same libraries OrcaSlicer's Ubuntu 24.04 build
# needs, from Debian's own mirrors.
ARG ORCASLICER_VERSION
ARG ORCA_SLICER_API_COMMIT

# The API is the one Bambuddy's engine is written against (maziggy/orca-slicer-api, branch
# bambuddy/profile-resolver): it lists OrcaSlicer's own presets (GET /profiles/bundled), flattens a preset's
# `inherits:` chain before slicing (POST /profiles/resolve), and takes one filament per plate filament. The farm's
# own changes ride on top as patches (patches/): other vendors beside Bambu Lab (BUNDLED_PROFILES_VENDORS), so a
# Prusa MK4S or a Snapmaker U1 in the farm lists and slices with its own presets. Libraries its lock file holds at a
# version with a known weakness move up within the range it asks for.
FROM node:22-bookworm AS api
ARG ORCA_SLICER_API_COMMIT
WORKDIR /src
COPY patches/ /patches/
RUN test -n "$ORCA_SLICER_API_COMMIT" \
 && git init -q . \
 && git remote add origin https://github.com/maziggy/orca-slicer-api.git \
 && git fetch -q --depth 1 origin "$ORCA_SLICER_API_COMMIT" \
 && git checkout -q FETCH_HEAD \
 && for p in /patches/*.patch; do git apply --whitespace=nowarn "$p"; done \
 && npm ci --no-audit --no-fund \
 && npm update --no-audit --no-fund cross-spawn glob minimatch brace-expansion \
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
# OrcaSlicer's package carries an FFmpeg of its own, for the camera view of its window, and it falls behind on security
# fixes. The same library versions come from Debian below, patched with the system's updates.
RUN rm squashfs-root/lib/orca-runtime/libavcodec.so.61* squashfs-root/lib/orca-runtime/libavformat.so.61* \
       squashfs-root/lib/orca-runtime/libavutil.so.59* squashfs-root/lib/orca-runtime/libswscale.so.8*

FROM debian:trixie-slim
ARG ORCASLICER_VERSION
ARG ORCASLICER_REPO=OrcaSlicer/OrcaSlicer
ARG ORCASLICER_TAG
ARG ORCA_SLICER_API_COMMIT
# The system's own updates. A new date here is what brings newer ones in: the scan for known vulnerabilities says when.
ARG OS_UPDATES=2026-12-31
RUN apt-get update && apt-get upgrade -y \
 && apt-get install -y --no-install-recommends \
      ca-certificates curl python3 python3-venv xvfb xauth \
      libgl1 libgl1-mesa-dri libegl1 libopengl0 libgtk-3-0t64 libsm6 libice6 \
      libgstreamer1.0-0 libgstreamer-plugins-base1.0-0 libwebkit2gtk-4.1-0 \
      libavcodec61 libavformat61 libavutil59 libswscale8 \
 && rm -rf /var/lib/apt/lists/*
COPY --from=api /usr/local/bin/node /usr/local/bin/node
COPY --from=api /src/dist/src /app/dist
COPY --from=api /src/node_modules /app/node_modules
COPY --from=orca /opt/squashfs-root /app/squashfs-root
RUN mkdir -p /app/data /work
# The hub's service (hub/). It keeps its work in /work and asks for the token in SLICER_TOKEN.
COPY hub/requirements.txt /srv/hub/requirements.txt
RUN python3 -m venv /opt/venv && /opt/venv/bin/pip install --no-cache-dir -r /srv/hub/requirements.txt
COPY hub/ /srv/hub/
# BUNDLED_PROFILES_PATH is the primary vendor (Bambu Lab); BUNDLED_PROFILES_VENDORS the others listed beside it.
# The OrcaSlicer builds the farm runs ship their presets as JSON, so the API reads them in place.
ENV PORT=3000 \
    ORCASLICER_PATH=/app/squashfs-root/AppRun \
    BUNDLED_PROFILES_PATH=/app/squashfs-root/resources/profiles/BBL \
    BUNDLED_PROFILES_VENDORS=Prusa,Snapmaker,Voron \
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
  CMD curl -fsS http://localhost:${PORT}/health || exit 1
CMD ["node", "/app/dist/index.js"]
