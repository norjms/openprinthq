# PostgreSQL for OpenPrintHQ (README.md in the folder above): its makers' own image at the same version, with the
# system's updates and gosu, its start script's helper, compiled with the current Go.
# SPDX-License-Identifier: AGPL-3.0-or-later
FROM --platform=$BUILDPLATFORM golang:1.27.5-alpine@sha256:8a75a689dd0c842764e6df05ff6d8a06fd2c2824f3668352f747bef28e6b39fa AS gosu
WORKDIR /src
COPY gosu/go.mod gosu/go.sum ./
ARG TARGETOS TARGETARCH
RUN CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH go build -trimpath -ldflags "-w -s" -o /gosu github.com/tianon/gosu

FROM postgres:16.16-alpine@sha256:e7642ac3e515e24afb33f63eb6a21f3326e4c0ae6110129f5ef206ee48502c93
LABEL org.opencontainers.image.title="PostgreSQL for OpenPrintHQ" \
      org.opencontainers.image.description="The official PostgreSQL image with the system's updates and gosu rebuilt with the current Go. Not made by the PostgreSQL project." \
      org.opencontainers.image.source="https://github.com/norjms/openprinthq" \
      org.opencontainers.image.licenses="PostgreSQL"
# The system's own updates. A new date here is what brings newer ones in.
ARG OS_UPDATES=2026-12-24
COPY --from=gosu /gosu /usr/local/bin/gosu
RUN apk upgrade --no-cache && gosu --version && gosu nobody true && postgres --version
