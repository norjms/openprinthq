# Caddy for OpenPrintHQ (README.md in this folder): the release its makers publish, compiled with the current Go and
# current libraries, in their own image with the system's updates.
# SPDX-License-Identifier: AGPL-3.0-or-later
FROM --platform=$BUILDPLATFORM golang:1.27.5-alpine@sha256:8a75a689dd0c842764e6df05ff6d8a06fd2c2824f3668352f747bef28e6b39fa AS build
WORKDIR /src
COPY go.mod go.sum main.go ./
ARG TARGETOS TARGETARCH
RUN CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH go build -trimpath -tags nobadger,nomysql,nopgx -ldflags "-w -s" -o /caddy .

FROM caddy:2.11.9-alpine@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0
LABEL org.opencontainers.image.title="Caddy for OpenPrintHQ" \
      org.opencontainers.image.description="Caddy with the Cloudflare DNS and trusted proxy modules, rebuilt with current libraries. Not made by the Caddy project." \
      org.opencontainers.image.source="https://github.com/norjms/openprinthq" \
      org.opencontainers.image.licenses="Apache-2.0"
# The system's own updates. A new date here is what brings newer ones in.
ARG OS_UPDATES=2026-12-23
COPY --from=build /caddy /usr/bin/caddy
RUN apk upgrade --no-cache && setcap cap_net_bind_service=+ep /usr/bin/caddy && caddy version
