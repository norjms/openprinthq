#!/bin/sh
# Builds the demo and puts it online, or takes it off:  demo/publish.sh trial | live | check [address] | offline   (docs/demo.md)
# CF_KEY and FEED_KEY are files; the keys go into the container only and are never printed.
set -eu
CF_KEY=${CF_KEY:-/mnt/ssd_pool/ai-workspace/keys/cloudflare-workers.key}
FEED_KEY=${FEED_KEY:-/mnt/ssd_pool/ai-workspace/keys/openprinthq-demo-feed.key}
cd "$(dirname "$0")/.."
if [ "${1:-}" != offline ] || ! docker image inspect openprinthq-demo-publish:local >/dev/null 2>&1; then
  docker build -q -f demo/Dockerfile --target publish -t openprinthq-demo-publish:local .
fi
if [ "${1:-}" = check ]; then exec docker run --rm --entrypoint node openprinthq-demo-publish:local /src/demo/tools/check-live.mjs "${2:-https://demo.openprinthq.com}" /app/dist; fi
CLOUDFLARE_API_TOKEN=$(tr -d '\r\n ' < "$CF_KEY") && export CLOUDFLARE_API_TOKEN
tr -d '\r\n ' < "$FEED_KEY" | docker run --rm -i --read-only --tmpfs /tmp:mode=1777 --tmpfs /home/node:mode=0777 --cap-drop ALL --security-opt no-new-privileges \
  -e CLOUDFLARE_API_TOKEN -e FEED_KEY_FILE=/dev/stdin -e HOME=/tmp -e WRANGLER_LOG_PATH=/tmp/logs openprinthq-demo-publish:local "${1:-}"
