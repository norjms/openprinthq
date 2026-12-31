# restic, the program that keeps the model files' copies beside the backups, for OpenPrintHQ (README.md in the folder
# above): its makers' own image at the same version, with the system's updates, and restic compiled from its own source
# with the current Go and network libraries.
# SPDX-License-Identifier: AGPL-3.0-or-later
FROM --platform=$BUILDPLATFORM golang:1.27.5-alpine@sha256:8a75a689dd0c842764e6df05ff6d8a06fd2c2824f3668352f747bef28e6b39fa AS restic
WORKDIR /src
COPY restic/go.mod restic/go.sum ./
ARG TARGETOS TARGETARCH
RUN CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH go build -trimpath -ldflags "-w -s" -o /restic github.com/restic/restic/cmd/restic

FROM restic/restic:0.20.0@sha256:93999df80d4ac6cb148e82d2ef1fe6a81996f17ff535e772723538211b31555a
LABEL org.opencontainers.image.title="restic for OpenPrintHQ" \
      org.opencontainers.image.description="The official restic image with the system's updates, and restic of the same version compiled with the current Go. Not made by the restic project." \
      org.opencontainers.image.source="https://github.com/norjms/openprinthq" \
      org.opencontainers.image.licenses="BSD-2-Clause"
# The system's own updates. A new date here is what brings newer ones in.
ARG OS_UPDATES=2026-12-31
RUN apk upgrade --no-cache
COPY --from=restic /restic /usr/bin/restic
RUN restic version
