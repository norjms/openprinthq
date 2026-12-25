# The demo for looking at on a home network, before anything is public: the same files, mailbox and refusals as online,
# without https. From the repository's root:  docker build -f demo/Dockerfile -t openprinthq-demo-preview .
# The target "publish" holds the files as they go online, and Cloudflare's own tool to put them there: publish.sh.
# The folder with the owner's timelapses, when publish.sh names one (a build context); empty otherwise.
ARG TIMELAPSES=scratch

FROM node:22-alpine AS hub
WORKDIR /src
COPY . .
RUN cd frontend && npm install --no-audit --no-fund && npm run build

FROM node:22-alpine AS farm
WORKDIR /src
COPY . .
RUN cd farm/web && npm ci --no-audit --no-fund && OPHQ_DEMO=1 BASE_PATH=/apps/farm npx vite build

FROM ${TIMELAPSES} AS timelapses

FROM node:22-alpine AS laser
WORKDIR /src/laser
COPY laser .
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund && sh tools/build.sh

FROM node:22-alpine AS pages
WORKDIR /src
COPY demo demo
# The timelapses the owner chose, if any: publish.sh hands over the folder. An empty stage when built without it.
COPY --from=timelapses / /timelapses/
COPY --from=hub /src/frontend/build frontend/build
COPY --from=farm /src/farm/web/build-demo farm/web/build-demo
# The Filaments page's samples, and the list of settings they are made of.
COPY farm/web/test/fixtures/filaments.mjs farm/web/test/fixtures/
COPY farm/control-plane/src/filament-fields.js farm/control-plane/src/
COPY farm/control-plane/package.json farm/control-plane/

COPY --from=laser /src/laser/dist laser/dist

# Debian, not Alpine: Cloudflare's tool needs glibc.
FROM node:22-slim AS publish
WORKDIR /app
RUN apt-get update -qq && apt-get install -y -qq --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/* && npm install -g --no-audit --no-fund wrangler@4.177.0
COPY --from=pages /src /src
COPY --from=pages /timelapses /timelapses
RUN cd /src/demo && node --test test/*.test.mjs && node build.mjs --timelapses /timelapses && cp -r dist dist-worker wrangler.jsonc /app/
COPY demo/tools/publish.mjs ./
ENV WRANGLER_SEND_METRICS=false
USER node
ENTRYPOINT ["node", "publish.mjs"]

FROM pages AS site
RUN node demo/build.mjs --preview --out /out/dist --timelapses /timelapses

FROM node:22-alpine
WORKDIR /app
COPY demo/serve.mjs demo/package.json ./
COPY demo/relay relay
COPY demo/src src
COPY demo/tools/types.mjs tools/types.mjs
COPY --from=site /out/dist dist
COPY --from=site /src/demo/dist-worker dist-worker
USER node
EXPOSE 8788
CMD ["node", "serve.mjs", "dist"]
