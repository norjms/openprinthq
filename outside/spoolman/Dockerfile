# Spoolman for OpenPrintHQ (README.md in the folder above): its makers' own image at the same version, with the
# system's updates, the current Python 3.14, and gosu, its start script's helper, compiled with the current Go.
# SPDX-License-Identifier: AGPL-3.0-or-later
FROM --platform=$BUILDPLATFORM golang:1.27.5-alpine@sha256:8a75a689dd0c842764e6df05ff6d8a06fd2c2824f3668352f747bef28e6b39fa AS gosu
WORKDIR /src
COPY gosu/go.mod gosu/go.sum ./
ARG TARGETOS TARGETARCH
RUN CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH go build -trimpath -ldflags "-w -s" -o /gosu github.com/tianon/gosu

FROM ghcr.io/donkie/spoolman:0.27.1@sha256:1ebb4f6a62c2e72a07f18b07ebfdbd96322f5bc2eb72570af3088f68d7c393b1
LABEL org.opencontainers.image.title="Spoolman for OpenPrintHQ" \
      org.opencontainers.image.description="The official Spoolman image with the system's updates, the current Python 3.14 and gosu rebuilt with the current Go. Not made by the Spoolman project." \
      org.opencontainers.image.source="https://github.com/norjms/openprinthq" \
      org.opencontainers.image.licenses="MIT"
# The system's own updates. A new date here is what brings newer ones in.
ARG OS_UPDATES=2026-12-24
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get -y upgrade && rm -rf /var/lib/apt/lists/*
# Python as its makers build it, on the same Debian: the program's own packages are in a folder that only points at it.
COPY --from=python:3.14.11-slim-bookworm@sha256:4d84f2ac464feeb211ba2fdc3e8766446938404b01ab71b16171404119d20b85 /usr/local /usr/local
ENV PYTHON_VERSION=3.14.11
# After the system's updates: Debian's own gosu is years old, and this one takes its place.
COPY --from=gosu /gosu /usr/sbin/gosu
RUN gosu --version && gosu nobody true && python -c 'import platform, spoolman; assert platform.python_version() == "3.14.11"'
