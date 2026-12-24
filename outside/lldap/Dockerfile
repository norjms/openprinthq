# LLDAP, the directory of people, for OpenPrintHQ (README.md in the folder above): its makers' own image at the same
# version, with the system's updates.
# SPDX-License-Identifier: AGPL-3.0-or-later
FROM lldap/lldap:v0.6.4-alpine-rootless@sha256:98f9d3d5f73e8390fdb4a01bb571e3aa8a0b317724e7641f4bbb5f4219e37e58
LABEL org.opencontainers.image.title="LLDAP for OpenPrintHQ" \
      org.opencontainers.image.description="The official LLDAP image with the system's updates. Not made by the LLDAP project." \
      org.opencontainers.image.source="https://github.com/norjms/openprinthq" \
      org.opencontainers.image.licenses="GPL-3.0-only"
# The system's own updates. A new date here is what brings newer ones in.
ARG OS_UPDATES=2026-12-24
USER root
RUN apk upgrade --no-cache
USER lldap
