# Running your own farm: single-tenant mode

OpenPrintHQ has two ways to run.

- **Multi-tenant**, for a service with many separate farms: every account gets its own engine and its own Spoolman, which
  the control-plane starts itself. For that it mounts the Docker socket.
- **Single-tenant**, for running your own farm: one engine and one Spoolman, started next to the control-plane
  like any other service, shared by every account. The control-plane talks to them by address and runs no
  `docker` command, so it never needs the Docker socket. Anything that can use the Docker socket is root on
  the host, so a web service should not have it when it does not need it.

Setting `OPHQ_ENGINE_URL` turns single-tenant mode on.

## Quick start

`docker-compose.single.yml` is a complete single-tenant stack: the router, the web app, the control-plane, one
engine, Spoolman, the slicing service, go2rtc for cameras, and Postgres.

```sh
cd farm
cp .env.single.example .env      # fill in the secrets: openssl rand -hex 32
sh images.sh >> .env             # the images of the current version, which fit each other
docker compose -f docker-compose.single.yml up -d
```

The published images serve the farm at `/apps/farm` (`http://<this machine>:8088/apps/farm/`): the web image is
built for that path, and the router serves it and sends the API to the control-plane without it. For the root,
build the web image with `BASE_PATH` empty and set `OPHQ_BASE_PATH=` in `.env`.

Then put it behind your reverse proxy with Authentik forward-auth (below). The first person to sign in becomes
the owner.

## Settings

| Variable | |
|---|---|
| `OPHQ_ENGINE_URL` | The engine every account uses, for example `http://engine:8000`. Turns single-tenant mode on. |
| `OPHQ_SPOOLMAN_URL` | The Spoolman that engine uses for filament, for example `http://spoolman:8000`. The control-plane switches the engine onto it, copying any spools it already had. Leave it out to keep the engine's built-in inventory. One Spoolman can serve other programs too, so filament on hand has one record. |
| `OPHQ_GO2RTC_URL` | go2rtc's API, for example `http://go2rtc:1984`. |
| `OPHQ_SLICER_URL` | The slicing service, for example `http://orca-slicer-api:3000`. |
| `OPHQ_GATEWAY_SECRET` | The proxy adds it as `X-ophq-gateway` on every request; identity headers are believed only alongside it. Required: without it nobody can sign in. |
| `OPHQ_TEAM_MODE` | `1` for one farm shared by a team, with printers per person (below). |
| `OPHQ_OWNER_GROUP`, `OPHQ_USER_GROUP` | Authentik groups for owners and users (default `openprinthq-owners`, `openprinthq-users`). |

The per-tenant settings (`OPHQ_ENGINE_IMAGE`, `OPHQ_SPOOLMAN_IMAGE`, `OPHQ_DOCKER_NETWORK`, `OPHQ_VAULT_IMAGE`,
the bucket mount) do nothing in this mode. The model library (vault) and per-tenant object storage are
multi-tenant features.

The engine reaches printers from its own container. Add printers by address; network discovery needs the engine
on the host's network, which this compose file does not do.

## Team mode: one farm for a team, printers per person

`OPHQ_TEAM_MODE=1`, with `OPHQ_ENGINE_URL` set, makes the farm one farm for one team, as an OpenPrintHQ
installation is:

- The owner's account holds the printers, the queue and the files. Everyone else signed in works on that same
  farm and never gets a farm of their own. A person the team knows (see below) gets an account on their first
  visit, with no invite.
- Which printers each person may see and use comes from the hub, which pushes the whole list with the owner's
  API key (scope `control`) whenever it changes:

  ```
  PUT /api/team/printer-access
  {"version": 1, "people": {"ana@example.com": "all", "ben@example.com": [2, 3]}, "owners": ["owner@example.com"],
   "rights": {"ana@example.com": ["watch", "queue"], "ben@example.com": ["watch"]}}
  ```

  It answers `{"rights": true}`, or `{"rights": false}` when the list came without them; a farm from before
  December 2026 answers 204 and ignores them. Owners always have every printer. A person missing from the list has none. An empty list means no
  printers: that person watches, and looks after spools if they may, but `queue` and `control` wait until an owner
  picks a printer, whatever `rights` says. `GET` on the same path returns the list to an owner.
- Everything about a printer follows the list: the printers page and overview, status, cameras, the queue,
  archives, batches, commands, the print host's printer list and its per-printer addresses, and the engine
  gateway (`/api/engine/...`), which refuses a printer outside the list with 404 and filters it out of every
  answer. A job sent with no printer by someone limited to some printers goes to their one printer, or is
  refused when they have several, so the scheduler never places it elsewhere. A request that names a job, batch,
  alarm, smart plug, archive, maintenance task or planned drying instead of a printer is looked up first, and answers
  404 when it is on a printer outside their list. What touches every printer at once (clearing the queue's history or
  the maintenance log, resuming a whole model) needs every printer.
- What each person may do comes in the same list, as `rights`: `watch` (look, change nothing), `queue` (send work:
  files, slicing, jobs, projects), `control` (every other change: printers, plates, filament slots, maintenance,
  settings) and `inventory` (spools). Owners have all of them. Someone in the list without rights, as from an older
  hub, only watches; someone not in the list does nothing. The rules are in `control-plane/src/rights.js`: a request
  that changes something and is not named there needs `control`, so a new route starts out closed. They hold for
  pages, the engine gateway, the queue, the print host, the OrcaSlicer add-on and tag writer, and for a person's keys:
  a key does what its scope and its person's rights both allow, from the moment the rights change. A refusal is 403
  with the reason and `needs`. `GET /api/me` answers the person's `rights`, and the pages hide or disable the rest.
- The engine's accounts, sign-ins, own API keys, cloud and Orca Cloud logins, backups, support files and updates
  are for owners.
- Adding a printer, changing or removing one, cameras' setup, circuits, automation, the integration
  token, logging and the look are for owners. The engine gateway holds to that for everyone else, people with every
  printer included, and so for their keys: 403. Restoring or resetting the engine is for owners too.
- Stored credentials are for owners. Everyone else, whichever printers they have, gets every answer with printer
  access codes, passwords, tokens and API keys blank and camera addresses without their sign-in, and gets 403 for
  the engine's backups and support files, which hold them. Saving a form that shows a blank keeps the stored value.

Without `OPHQ_TEAM_MODE` nothing of this applies.

## The proxy in front

Whatever proxy you use, it does four things:

1. Forward-auth through an Authentik proxy provider for the OpenPrintHQ name, passing `X-authentik-email`,
   `X-authentik-name` and `X-authentik-groups` to the router, and removing any copies the client sent.
2. Add `X-ophq-gateway: <OPHQ_GATEWAY_SECRET>` to every request.
3. Let API key requests through without forward-auth, as `docs/api-keys-and-webhooks.md` describes.
4. WebSockets on for `/api/camera/mse/`, the cameras' live view.

## Cameras

Every printer's cameras are go2rtc streams: its own camera, the engine's external camera when one is set, and any
added on the printer's page by stream address (a chamber camera, say). In single-tenant mode the control-plane
registers all of them when it starts and whenever the list changes, and checks each one every five minutes, so
the camera list shows whether each is online without anyone opening it. `GET /api/cameras` lists them and
`GET /api/cameras/frame.jpeg` serves single frames to anything holding a read key; see
`docs/api-keys-and-webhooks.md`.

To add a camera, open the printer's page, then Cameras, Add camera. It takes a label, the stream address
(`rtsps://192.0.2.13:322/stream0`), and the user name and password if the camera asks for them. Type those exactly as they
are on the camera: the farm writes `@`, `#`, `/`, `%`, spaces and the like as an address needs them. An address pasted with the
user name and password already in it works as well. They are never shown again; Edit says that they are saved, keeps them when
only the label or the address changes, and can remove them.

For an ONVIF camera choose "ONVIF camera" there and type its address, `192.0.2.60` or `192.0.2.60:8000` when ONVIF is on another
port, with the user name and password of its ONVIF account (many cameras want that account made in their own app first). "Find its
streams" asks the camera, through go2rtc, and lists its video streams: usually a large and a small one. The one picked is saved as
`onvif://192.0.2.60?subtype=...`, and go2rtc asks the camera for the stream's address each time it connects, so a camera that
changes it keeps working. Cameras aren't found by themselves: that needs multicast, which go2rtc's container doesn't get.

An RTSP camera added this way is two go2rtc streams: `p3_c4_src` pulls the camera, and `p3_c4`, the one that is shown, reads it
through the ffmpeg in go2rtc's container. It copies picture and sound without encoding them. Some cameras need that, such as the
Wyze v4: it sends nothing when it is asked for the picture alone, and it leaves out the decoder settings that Safari needs at
the start. To pull such cameras directly instead, set `OPHQ_GO2RTC_RESTREAM=off`.

Everyone who looks at an added RTSP camera shares one connection to it. go2rtc keeps it open all the time (its `preload`) and
opens it again when the camera comes back, so nobody waits for the camera to start and a page of single pictures doesn't sign in
to it again for each one. To open such cameras only while someone looks, set `OPHQ_GO2RTC_PRELOAD=off`.
A camera that gives no picture is asked again after 2 seconds, then less often, up to every 30.

The live view is go2rtc's own web player. It gets video through the farm's HTTPS address, and straight from go2rtc when the
browser can reach it; whichever comes first shows. For browsers to get live video straight from go2rtc, set go2rtc's WebRTC candidate in
`infra/go2rtc/go2rtc.yaml` to this machine's address on your network, and keep port 8555 (TCP and UDP) reachable
from the network the browsers are on.

## Backups

Back up the Postgres databases (`ophq_control`, `ophq_engine`, `spoolman`) and the `engine_data` volume, which
holds uploaded files, thumbnails and archives.
