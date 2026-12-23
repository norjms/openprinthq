# OpenPrintHQ control-plane
# SPDX-License-Identifier: AGPL-3.0-or-later
FROM node:22-alpine
# The system's own updates. A new date here is what brings newer ones in: the scan for known vulnerabilities says when.
ARG OS_UPDATES=2026-12-23
RUN apk upgrade --no-cache
WORKDIR /app
# docker CLI so the provisioner can orchestrate per-tenant engine containers
RUN apk add --no-cache docker-cli
COPY package.json ./
# npm and its companions are only needed for this step: they and their own weaknesses need not ship.
RUN npm install --no-audit --no-fund --omit=dev && npm cache clean --force \
 && rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /opt/yarn-v*
COPY . .
ENV NODE_ENV=production
ENV PORT=8080
EXPOSE 8080
CMD ["node", "src/server.js"]
