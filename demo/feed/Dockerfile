# Built from demo/:  docker build -f feed/Dockerfile -t openprinthq-demo-feed .
FROM node:22-alpine
WORKDIR /app/feed
COPY feed/package.json feed/package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY feed/*.mjs ./
COPY relay/relay.mjs ../relay/relay.mjs
RUN mkdir /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 8790
HEALTHCHECK --interval=60s CMD wget -qO- http://127.0.0.1:8790/healthz || exit 1
CMD ["node", "feeder.mjs"]
