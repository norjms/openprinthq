# restic, the program that keeps the model files' copies beside the backups, for OpenPrintHQ (README.md in the folder
# above): its makers' own image at the same version, with the system's updates.
# SPDX-License-Identifier: AGPL-3.0-or-later
FROM restic/restic:0.20.0@sha256:93999df80d4ac6cb148e82d2ef1fe6a81996f17ff535e772723538211b31555a
LABEL org.opencontainers.image.title="restic for OpenPrintHQ" \
      org.opencontainers.image.description="The official restic image with the system's updates. Not made by the restic project." \
      org.opencontainers.image.source="https://github.com/norjms/openprinthq" \
      org.opencontainers.image.licenses="BSD-2-Clause"
# The system's own updates. A new date here is what brings newer ones in.
ARG OS_UPDATES=2026-12-31
RUN apk upgrade --no-cache && restic version
