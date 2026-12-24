# MariaDB for OpenPrintHQ (README.md in the folder above): its makers' own image at the same version, with the
# system's updates and gosu, its start script's helper, compiled with the current Go.
# SPDX-License-Identifier: AGPL-3.0-or-later
FROM --platform=$BUILDPLATFORM golang:1.27.5-alpine@sha256:8a75a689dd0c842764e6df05ff6d8a06fd2c2824f3668352f747bef28e6b39fa AS gosu
WORKDIR /src
COPY gosu/go.mod gosu/go.sum ./
ARG TARGETOS TARGETARCH
RUN CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH go build -trimpath -ldflags "-w -s" -o /gosu github.com/tianon/gosu

FROM mariadb:11.8.10@sha256:2b25eed044d8a905fc485627cd479a424b44561ae5f5a39b63cc3e89edbb20d8
LABEL org.opencontainers.image.title="MariaDB for OpenPrintHQ" \
      org.opencontainers.image.description="The official MariaDB image with the system's updates and gosu rebuilt with the current Go. Not made by the MariaDB project." \
      org.opencontainers.image.source="https://github.com/norjms/openprinthq" \
      org.opencontainers.image.licenses="GPL-2.0-only"
# The system's own updates. A new date here is what brings newer ones in.
ARG OS_UPDATES=2026-12-24
COPY --from=gosu /gosu /usr/local/bin/gosu
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get -y upgrade && rm -rf /var/lib/apt/lists/* \
    && gosu --version && gosu nobody true
