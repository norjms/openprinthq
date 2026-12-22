# The demo for looking at on a home network, before anything is public: the same files, mailbox and refusals as online,
# without https. From the repository's root:  docker build -f demo/Dockerfile -t openprinthq-demo-preview .
FROM node:22-alpine AS hub
WORKDIR /src
COPY . .
RUN cd frontend && npm install --no-audit --no-fund && npm run build

FROM node:22-alpine AS farm
WORKDIR /src
COPY . .
RUN cd farm/web && npm ci --no-audit --no-fund && OPHQ_DEMO=1 BASE_PATH=/apps/farm npx vite build

FROM node:22-alpine AS site
WORKDIR /src
COPY demo demo
COPY --from=hub /src/frontend/build frontend/build
COPY --from=farm /src/farm/web/build-demo farm/web/build-demo
RUN node demo/build.mjs --preview --out /out/dist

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
