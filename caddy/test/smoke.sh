#!/usr/bin/env bash
# The image has the modules an installation's configuration names, accepts such a configuration, and serves with it.
# SPDX-License-Identifier: Apache-2.0
set -euo pipefail
image="${1:?image}"
modules="$(docker run --rm "$image" caddy list-modules)"
for module in dns.providers.cloudflare http.ip_sources.cloudflare http.handlers.reverse_proxy; do
  grep -qx "$module" <<< "$modules" || { echo "no $module in $image" >&2; exit 1; }
done
work="$(mktemp -d)"
name="caddy-smoke-$$"
trap 'docker rm -f "$name" > /dev/null 2>&1 || true; rm -rf "$work"' EXIT
cat > "$work/Caddyfile" <<'C'
{
	servers {
		trusted_proxies cloudflare
	}
}
hub.example.com {
	tls {
		dns cloudflare {env.CF_API_TOKEN}
	}
	reverse_proxy hub:8000
}
http://localhost:8080 {
	respond "caddy answers"
}
C
chmod -R a+rX "$work"
# The module checks the shape of the token, not whether it is a real one.
token="$(printf 'x%.0s' {1..40})"
docker run --rm -e CF_API_TOKEN="$token" -v "$work:/etc/caddy:ro" "$image" \
  caddy validate --config /etc/caddy/Caddyfile > /dev/null 2>&1 || { echo "the configuration is refused" >&2; exit 1; }
printf 'http://:8080 {\n\trespond "caddy answers"\n}\n' > "$work/Caddyfile"
docker run -d --name "$name" -v "$work:/etc/caddy:ro" "$image" > /dev/null
for _ in $(seq 20); do
  if [ "$(docker exec "$name" wget -qO- http://127.0.0.1:8080/ 2> /dev/null)" = "caddy answers" ]; then
    docker exec "$name" caddy version
    exit 0
  fi
  sleep 0.5
done
docker logs "$name" >&2
exit 1
