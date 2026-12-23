// Caddy as OpenPrintHQ runs it: its standard modules, certificates proven by a Cloudflare DNS record, and Cloudflare's
// addresses as trusted proxies.
// SPDX-License-Identifier: Apache-2.0
package main

import (
	caddycmd "github.com/caddyserver/caddy/v2/cmd"

	_ "github.com/WeidiDeng/caddy-cloudflare-ip"
	_ "github.com/caddy-dns/cloudflare"
	_ "github.com/caddyserver/caddy/v2/modules/standard"
)

func main() { caddycmd.Main() }
