# Your shop's logo

A hub has one logo, its shop's own. Upload it on **Settings, Shop and orders**: an SVG or a PNG, wide rather than tall, at
most 256 KB. The hub keeps it in its data folder (`brand/`), so it stays through updates and backups and needs nothing from
whoever installed the hub. Three places draw it:

- the phone app, in place of the OpenPrintHQ wordmark
- the farm's print reports (**Farm**, **Print reports**), on screen and in the PDF, in place of the name. A logo in light
  colors keeps a dark ground on paper.
- the farm's license page (`/apps/farm/legal`)

The hub's own pages show the shop's name.

Until January 2027 the farm had a second logo, for its license page. A hub without a logo takes that one over by itself,
once; a hub that has one keeps its own. The farm's old picture stays in the farm's saved settings and is not shown. A farm
without the hub keeps its own logo, under **Settings**, **This farm**.

An SVG is refused when it could run or load anything: scripts, event handlers, `foreignObject`, entities, or links
and styles that reach outside the file. Fonts it names are used when the device has them. Without an uploaded logo
the phone app draws `HUB_WORDMARK` (`docs/configuration.md`).

## `GET /api/brand/v1`

No authentication. `{"wordmark": "/api/brand/v1/wordmark?v=<version>"}`, or `{"wordmark": null}` without a logo.
The version changes with the file.

## `GET /api/brand/v1/wordmark`

No authentication. The logo, as `image/svg+xml` or `image/png`, served with a policy that lets it run and load
nothing. 404 without one.

## `PUT /api/brand/v1/wordmark` and `DELETE /api/brand/v1/wordmark`

Multipart, field `file`. Changing the logo needs the hub owner, or the settings permission in the installation's
first team. 401 not signed in, 403 not allowed, 422 not an acceptable file (the reason says which rule).
