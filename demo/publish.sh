#!/bin/sh
# Builds the demo and puts it online, or takes it off:  demo/publish.sh trial | trial-off | live | check [address] | offline   (docs/demo.md)
# CF_KEY, FEED_KEY and THING_KEY are files; the keys go into the container only and are never printed.
# TIMELAPSES is the folder with the timelapses the owner chose to show (timelapses.json and its files); without it there are none.
set -eu
KEYS=${KEYS:-/mnt/ssd_pool/ai-workspace/keys}
CF_KEY=${CF_KEY:-$KEYS/cloudflare-workers.key}
FEED_KEY=${FEED_KEY:-$KEYS/openprinthq-demo-feed.key}
THING_KEY=${THING_KEY:-$KEYS/thingiverse-api.key}
TIMELAPSES=${TIMELAPSES:-/mnt/ssd_pool/ai-workspace/ophq-demo-timelapses/public}
cd "$(dirname "$0")/.."
if { [ "${1:-}" != offline ] && [ "${1:-}" != trial-off ]; } || ! docker image inspect openprinthq-demo-publish:local >/dev/null 2>&1; then
  if [ -f "$TIMELAPSES/timelapses.json" ]; then set -- "$@" -- --build-arg TIMELAPSES=films --build-context "films=$TIMELAPSES"; else set -- "$@" --; fi
  WHAT=${1:-}; ADDR=; [ "${2:-}" = -- ] || ADDR=${2:-}
  while [ "$1" != -- ]; do shift; done; shift
  docker build -q -f demo/Dockerfile --target publish "$@" -t openprinthq-demo-publish:local .
  set -- "$WHAT" $ADDR
fi
if [ "${1:-}" = check ]; then exec docker run --rm --entrypoint node openprinthq-demo-publish:local /src/demo/tools/check-live.mjs "${2:-https://demo.openprinthq.com}" /app/dist; fi
CLOUDFLARE_API_TOKEN=$(tr -d '\r\n ' < "$CF_KEY") && export CLOUDFLARE_API_TOKEN
{ tr -d '\r\n ' < "$FEED_KEY"; echo; [ ! -f "$THING_KEY" ] || tr -d '\r\n ' < "$THING_KEY"; } | docker run --rm -i --read-only --tmpfs /tmp:mode=1777 --tmpfs /home/node:mode=0777 --cap-drop ALL --security-opt no-new-privileges \
  -e CLOUDFLARE_API_TOKEN -e FEED_KEY_FILE=/dev/stdin -e HOME=/tmp -e WRANGLER_LOG_PATH=/tmp/logs openprinthq-demo-publish:local "${1:-}"
