# Caddy for OpenPrintHQ

The web server in front of an installation: it answers on ports 80 and 443, gets the certificate and hands each request
to the right part. This is [Caddy](https://caddyserver.com) as its makers release it, with two modules added:

- [caddy-dns/cloudflare](https://github.com/caddy-dns/cloudflare): a certificate proven by a DNS record, for a hub that
  the internet cannot reach.
- [caddy-cloudflare-ip](https://github.com/WeidiDeng/caddy-cloudflare-ip): Cloudflare's own addresses as trusted proxies.

It is built here because the ready-made image with these modules is compiled once for each Caddy release, so flaws found
later in Go or in the libraries stay in it for months. This one is compiled with the current Go and current libraries,
on Caddy's official image with the system's updates.

It is not made or endorsed by the Caddy project. Caddy is under the Apache License 2.0, as are `main.go` here and the
Cloudflare DNS module.

## Raise something

- **A library:** `go get <module>@<version> && go mod tidy` in this folder.
- **Go:** the `golang` image in the `Dockerfile` and `go` in `go.mod`.
- **Caddy:** its version in `go.mod` and the `caddy` image in the `Dockerfile`, both to the same release.
- **The system's updates:** the date in `OS_UPDATES`.

The release pipeline builds it when anything here changes, scans it, and pins it in the installer like every other part.

## Try it

```
docker build -t ophq-caddy caddy && caddy/test/smoke.sh ophq-caddy
```
