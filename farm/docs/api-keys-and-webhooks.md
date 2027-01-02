# API keys and webhooks for integrations

For scripts and other apps (the OpenPrintHQ hub, n8n, the phone app). People in a browser keep signing in through
Authentik; nothing about that changes.

## Keys

Make one while signed in: `POST /api/api-keys` with `{"label": "OpenPrintHQ hub", "scope": "submit", "expiresInDays": 365}`
(`expiresInDays` 0 or left out means no expiry). The answer holds the key, `ophqk_...`, once. `GET /api/api-keys`
lists keys (never the secret); `DELETE /api/api-keys/{id}` revokes one. Keys cannot list, make or revoke keys.

Send it as `Authorization: Bearer ophqk_...` (or `X-API-Key`). It works on `/api/me`, on the engine API under
`/api/engine/...`, the same routes the web app uses, and on the camera routes below.

### Cameras

Every printer has a list of named cameras, each a go2rtc stream: the printer's own camera (a Bambu Lab printer's
RTSPS feed, a Klipper printer's Moonraker webcam, an OctoPrint webcam), the engine's external camera when one is
set, and any camera added by URL, such as a chamber camera.

| Route | Scope | |
|---|---|---|
| `GET /api/cameras` | `read` | `{"streams": [{printer_id, printer_name, camera_name, stream_name, kind, enabled, state, checked_at, source, has_login, has_password, id}]}`. `kind` is `builtin`, `engine` or `extra`; `state` is `ONLINE`, `OFFLINE`, `UNKNOWN` or `DISABLED`; `source` never includes a user name or password; `has_login` says whether an added camera has one saved, `has_password` whether a password is part of it. A camera named with "chamber" comes first within its printer. |
| `GET /api/cameras/frame.jpeg?src=<stream_name>` | `read` | One JPEG from one of your cameras. |
| `POST /api/cameras` | `control` | Add a camera: `{"printer_id": 3, "name": "Chamber", "url": "rtsp://...", "username": "cam", "password": "..."}`. The URL is `rtsp`, `rtsps`, `onvif`, `rtmp`, `http` or `https`. `username` and `password` are optional and taken letter for letter: never encode them. |
| `POST /api/cameras/onvif` | `control` | The video streams an ONVIF camera offers: `{"address": "192.0.2.60:8000", "username": "cam", "password": "..."}` answers `{"streams": [{name, url}]}`. Each `url` is ready for `POST /api/cameras` and holds no password. Nothing is saved. |
| `PATCH /api/cameras/{id}` | `control` | Change an added camera's `name`, `url`, `username`, `password` or `enabled`. What is left out stays as it was: a new `url` keeps the saved user name and password. `username` and `password` both sent as `""` remove them. |
| `DELETE /api/cameras/{id}` | `control` | Remove an added camera. |
| `PUT /api/cameras/printer/{printer_id}/{builtin or engine}` | `control` | Rename or switch off a printer's own camera, or the engine's: `{"name": "Top", "enabled": false}`. |

A `url` with the user name and password inside it works too, plain (`rtsp://cam:p@ss/word@192.0.2.13/stream`) or already
encoded (`rtsp://cam:p%40ss%2Fword@192.0.2.13/stream`); it is stored encoded once. One that can be read in two ways, because
of where its password has an `@` and a `/`, `?` or `#`, answers 400 and asks for the separate fields. In a `url`, `%40` is read as an
encoded `@`; a password that really holds `%40` goes in `password`.

A browser can also play any of them live: `POST /api/camera/webrtc/{printer_id}?stream=<stream_name>`.

| Scope | What it can do |
|---|---|
| `read` | Every `GET`: printers and their status, the queue, files, spools, history |
| `submit` | `read`, plus getting work in: upload a library file, add to the queue, print or slice a library file, upload or reprint an archive, MakerWorld import, mark a printer's bed clear (`POST .../printers/{id}/clear-plate`, Set ready), start a project version (`POST .../projects/{id}/versions`, for OrcaSlicer's Send) |
| `control` | `submit`, plus every other change a person can make: printer commands, queue edits, settings |
| `feed` | Only what a status display needs, all `GET`: the printer list, each printer's status and the current print's picture, loaded spools, the farm's totals, the camera list and one still at a time. Nothing else, not even `/api/me`. The public demo's program at home uses it (`docs/demo.md`) |

The Download Capture browser add-on uses a `submit` key, the desktop tag writer (`/printhost/tags`, `/printhost/genfilament`) a
`control` key. The browser extension keys (`ophqx_...`) that Settings made until January 2027 keep working for both. `GET /api/api-keys`
lists them, and any other key its person has on the farm, with what the key is for as the `scope`.

In team mode a key also stays within what its person may do on the farm: a `control` key made by someone who has since
become a viewer only reads, and nobody makes a key with a scope beyond their own permissions
(`docs/single-tenant.md`). A `read` or `feed` key sends nothing through the print host.

A key below `control` never sees a stored credential: printer access codes, passwords, tokens and API keys come back
blank, and camera addresses come back without their sign-in. In team mode the same goes for everyone who is not an
owner, and for their keys whatever the scope (`docs/single-tenant.md`).

Never with a key, whatever the scope: sign-in and tokens, users, groups, MFA, the engine's own API keys, cloud
logins, backup and restore, support bundles. Those answer 403 and need a signed-in person.

A key's request path holds only plain characters and the escapes it needs. An escaped letter, digit, dot or slash, a
backslash, `//` or `..` answers 403: the rules above read the path as it was sent.

Writes made with a key are logged with the key id.

### The proxy in front

The reverse proxy in front runs Authentik forward-auth before requests reach the router, so a request that only carries a key is
turned away there. Let these through to the router without forward-auth, and the control plane checks the key:

- requests to `/api/` whose `Authorization` header starts with `Bearer ophqk_`, or that carry an `X-API-Key`
  header starting with `ophqk_`.

The bypass rule must still remove any `X-authentik-*` headers the client sent, exactly as forward-auth does, and
`OPHQ_GATEWAY_SECRET` must be set: the control plane believes identity headers only beside it, and none without it. A request
that carries a key is judged by the key alone (the control plane ignores identity headers next to it on the routes
that take keys), but every other route still reads those headers, so a bypassed request must never be able to
supply them.

## Webhooks

The engine already sends events through its notification providers. Add a provider of type `webhook` (Settings,
Notifications, or `POST /api/engine/api/v1/notifications/` with a `control` key) with:

- `webhook_url`: where to send, for example the hub's `/hooks/openprinthq`;
- `signing_secret`: a long random string shared with the receiver;
- the events to send (print start and complete, failures, queue job added, started, failed, printer offline or
  error, plate not empty, filament low, maintenance due, and the rest the provider offers).

Each delivery is a JSON POST with `event`, `title`, `message`, `timestamp`, `source` ("OpenPrintHQ") and the
event's fields. Headers: `X-OPHQ-Event` (the event name) and, with a secret, `X-OPHQ-Signature: sha256=<hex>`,
the HMAC-SHA256 of the exact body with the secret. Check it against the raw body before parsing.
