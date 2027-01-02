# OpenPrintHQ mobile API (v1)

One API for phone apps. The hub is the relay: the phone only ever talks to the hub, and the hub talks to
The farm, Spoolman, InvenTree, WooCommerce, Manyfold, the DAM and the Klipper printers with the team's stored
credentials. The phone never holds those credentials.

- Base URL: `https://<hub>/api/mobile/v1`, for example `https://hub.example.com/api/mobile/v1`
- Interactive reference: `https://<hub>/api/docs` (tag "mobile")
- Push notifications: sealed messages through a push relay (`docs/push.md`); other ways, such as ntfy: see "Push" below

## Keys

Every call sends:

```
Authorization: Bearer ahk_<prefix>_<secret>
X-Hub-Instance: <the app install's id>     (when the key is tied to an instance)
```

Make keys in the hub (Settings, Keys and other apps) or with `POST /keys`:

```json
{"name": "Workshop iPhone", "scopes": ["read", "write"], "expires_in_days": 90,
 "instance_id": null, "bind_instance": true, "note": "Artisan app"}
```

- **Time**: `expires_in_days` (1 to 3650, or null for no expiry). Expired keys get 401 "this API key has expired".
- **Instance**: `instance_id` ties the key to one named install. With `bind_instance: true` and no id, the key
  binds to the first `X-Hub-Instance` it sees and refuses every other one (401 "this API key belongs to another
  app instance"). `POST /keys/{id}/unbind` frees it for a new phone.
- **Scopes**:
  - `read`, `write`, `admin`: the usual role sets.
  - Any single permission: `view`, `models`, `slice`, `inventory`, `store`, `delete`, `licenses`, `settings`,
    `connections`, `api_keys`, `invite`, `people`, `team`, `farm_queue`, `farm_control`.
  - `farm`, the one farm permission until December 2026, still works and means both `farm_queue` and `farm_control`.
    `GET /me` lists it too, after the others, for someone who has both, so an app from before keeps working. A new app
    goes by the two.
    `no_printers: true` there means an owner has not picked any printers for this person yet (someone new starts that
    way): the farm permissions are left out until they do, and a farm call answers 403 with that reason.
  - `relay:<app>` or `relay:*`: raw access to a connected app. Also needs `connections`.
  - `owner`: the hub owner's provisioning endpoints. Only works on a key made by a platform admin.
- A key can never have more than the person who made it. Keys record their last IP and last use.

## Curated endpoints

| Area | Endpoints |
|---|---|
| Account | `GET /me`, `GET /overview` |
| App | `GET /look`, `GET /tiles` |
| Printers | `GET /printers`, `GET /printers/{name}`, `GET /printers/{name}/snapshot` (JPEG; `?w=640` for one no wider than that), `GET /printers/{name}/cover` (PNG), `POST /printers/{name}/command`, `POST /printers/{name}/answer`, nozzles, filament paths, loaded (below) |
| Queue | `GET /queue`, `POST /queue/{id}/priority`, `POST /queue/{id}/cancel` |
| Plate checks | `GET /plate-checks`, `GET /plate-checks/{id}/photo`, `POST /plate-checks/{id}/pass`, `/fail`, `/skip` |
| Spools | `GET /spools`, `GET/PATCH/DELETE /spools/{id}`, `POST /spools`, `/use`, `/move`, `/assign`, `/unassign` (below) |
| Filaments | `GET /filaments`, `GET /filaments/lookup`, `POST /filaments/barcodes`, `POST /filaments/identify` |
| Locations, scanning, labels | `GET/POST /locations`, `PATCH/DELETE /locations/{id}`, `POST /locations/sync-printers`, `GET /scan/{code}`, `POST /labels`, `GET /labels/file`, `GET/POST /labels/printers` |
| Library | `GET/POST /library/files`, `GET /library/files/{id}`, `/picture`, `/slice-options`, `POST /library/files/{id}/slice`, `/queue`, `GET /library/slice-jobs/{id}` (below) |
| Running the farm | `/printers/{name}/controls`, `/temperature`, `/speed`, `/fan`, `/air`, `/objects`, `/filament`, `/drying`, `/move`, `/extrude`, `/home`, `/calibrate`, `/power`, `/drying`, `/queue/order`, `/projects`, `/library/collections`, `/library/remove`, `/timelapses`, `/history`, `/bulk` (below) |
| Parts | `GET /parts`, `POST /parts/{id}/adjust` |
| Orders | `GET /orders`, `GET /orders/{id}`, `POST /orders/{id}/prioritise`, `POST /orders/{id}/status`. A line that came from an instant quote names it: `"quote": {"id": 5, "status": "ordered", "filename": "bracket.stl", "material": "PETG", "colour": "Black"}`, else null. In `GET /orders/{id}` each line says how far it has printed: `"print": {"state": "not_sent" \| "waiting" \| "printing" \| "paused" \| "stopped" \| "done", "done": 1, "of": 2, "percent": 82, "printers": ["Maple"]}` |
| Products | `GET /products`, `GET/PATCH /products/{id}`, `POST /products/{id}/push`, `POST /products/{id}/live` |
| Store sources | `GET /sources/status`, `GET /sources/search`, `GET /sources/preview`, `POST /sources/import`, `GET /jobs/{id}` |
| Quotes | `GET /quotes`, `POST /quotes/{id}/approve`, `POST /quotes/{id}/refuse` |
| Maintenance | `GET /maintenance`, `POST /maintenance/tasks/{id}/done` |
| Alarms | `GET /alarms`, `GET /alarms/summary`, `POST /alarms/{id}/ack`, `/dismiss`, `/suppress`, `POST /printers/{name}/alarms/ack`, `GET /alarm-suppressions`, `DELETE /alarm-suppressions/{id}` (below) |
| Activity | `GET /events?since_id=` (poll for new hub events) |
| Push | `GET /push`, `POST /push/test` |
| Keys | `GET /keys`, `POST /keys`, `DELETE /keys/{id}`, `POST /keys/{id}/unbind` |

Printer commands (`set_ready` also closes the open alert about that plate): `set_ready`, `clear_ready`, `pause`, `resume`, `cancel`, `stop`, `home`, `light_on`,
`light_off`, `set_temperature`, `preheat`, `cooldown` (what each farm maps: see Mobile control, Printers).

Each printer in `GET /printers` and `GET /printers/{name}` may carry `commands`, the ones its connection
supports. OpenPrintHQ engines from 2026-11-07 send it from the engine's `controls`: a PrusaLink printer (Prusa
MK4, MK4S, MINI, XL) has `set_ready`, `clear_ready`, `pause`, `resume`, `cancel` and `stop` only, because PrusaLink
cannot home, set temperatures or run G-code over the network; the chamber light is offered on Bambu and Klipper
printers only. A printer without `commands` (older engines) takes every command. Hide the buttons a
printer does not list; a command it does not list answers 502 with "<printer> cannot <command> over the network".

These run the same hub logic as the web app, so permissions, staggered start, reprints and the event log behave
the same way.

## Which farm

The print farm is the farm, connected under Admin, Connections. `GET /me` answers
`farm`: `{"kind": "openprinthq", "label", "capabilities": [...], "connected"}`. Show a feature only when its
capability is listed (`commands`, `snapshot`, `priority`, `maintenance`, ...), since an older engine may not have
every one yet. A call the farm cannot do answers 502 with "not supported by this farm".

The farm lists `out_of_service` and `maintenance_log` only when its engine has them. The driver asks the engine once and keeps the answer for ten minutes, so the app
sees them appear within that time of an engine upgrade. Priority:
25 low, 50 normal, 75 high, 100 urgent; on an older OpenPrintHQ engine only 75 and up has an effect (front of the
queue).

## Build plates and plate reslicing (OpenPrintHQ)

The hub keeps the team's plate catalog and the plate on each printer, and turns a plate hold into a print.

| Endpoint | Permission | What it does |
|---|---|---|
| `GET /plates` | view | The catalog (seeded on first use: Darkmoon CFX, Bambu SuperTack, Bambu Textured PEI) and the slicer plate types |
| `POST /plates`, `PATCH /plates/{id}`, `DELETE /plates/{id}` | slice | Edit it: `name`, `slicer_type`, `bambu_marker`, `materials` (filament families), `notes` |
| `GET /printer-profiles/plates` | view | Each printer's usual plate (`bed_type`) and installed plate |
| `PUT /printer-profiles/{id}/plate` `{"plate_id"}` | farm_control | Swap a plate: writes the engine's `installed_plate`, turns Bambu plate marker detection off for a plate without Bambu's marker (on for one with it), and logs it as maintenance |
| `GET /plate-slices?state=review` | view | Plate reslices waiting for a look |
| `POST /plate-slices/{id}/approve` | slice | Approve one; the waiting job is swapped on the next scan |

How a plate hold is handled (`services/plate_reslice.py`, every minute, task `farm.plate_scan`):

1. A pending farm job whose only reason on some idle printer is the plate (engine preflight `plate_mismatch`).
2. The plate on that printer must suit every filament family the job uses. A plate with no filament list suits
   nothing, so fill it in first.
3. The model is resliced from its source for that plate (task `farm.plate_reslice`), or the cached plate slice
   for (model, printer, plate) is reused while its inputs are unchanged. Plate slices never replace the
   production files or change the bill of materials.
4. No problems from the slicer: it is approved and the engine's queue item is pointed at the new file and pinned
   to that printer (same id, position, priority). Problems: it waits in review.
5. Just before the swap the printer is checked again; if it was taken, the slice stays cached and the job waits.

The farm job's `plate_reslice` holds the state: `slicing`, `swapped`, `review`, `waiting_printer`, `unsuitable`,
`no_source` or `failed`, with a message.

## Plates, service, Print now and orders (app parity, 2026-10-25)

The same features as the web, over the same services, so the app and the web never disagree.

| Endpoint | Permission | What it does |
|---|---|---|
| `GET /printers/{name}/plate` | view | Fitted plate (with `slices_as` for this printer), usual plate, whether it is a Bambu, and the catalog |
| `PUT /printers/{name}/plate` `{"plate_id"}` | farm_control | Record a swap (null clears it): engine plate check, Bambu marker detection, maintenance log |
| `POST /printers/{name}/service` `{"down", "reason"}` | farm_control | Out of service (no new jobs) or back in service |
| `GET /products/{id}/print-options` | view | Printers with an approved slice (time, grams), `can_print_now`, suggested order `price`, and `to_check`: the slices that wait for a yes first (The print step, below) |
| `POST /products/{id}/print` `{"profile_id", "quantity"}` | farm_queue | Print now: the approved slice pinned to that printer |
| `POST /products/{id}/order` | store | Create order (same body as the web's `POST /api/models/{id}/order`): pending WooCommerce order, `payment_url`, invoice when `send_invoice`, the farm now when `print_now` |
| `POST /orders/{id}/invoice` | store | Email Woo's invoice (with the Pay link) again |

Printer names match the farm's without case (`voron01` and `Voron01`). The web uses the spool routes above
(`/spools`, `/spools/{id}/assign`, `/printers/{name}/loaded`) for the Farm page's Filament tab, and
`/printers/{name}/nozzles` for the tool display (a `rack` means a tool switcher).

## Library and slicing

The farm's files beside the models, the ones Loose files shows in the hub (`docs/files.md`): put an STL or 3MF there,
slice it, and queue the result. Code: `backend/app/routers/mobile_library.py`, `backend/app/services/phone_slicing.py`.

| Endpoint | Permission | What it does |
|---|---|---|
| `GET /library/files?all=` | view | `{"files": [file], "collections": [{"id", "name", "count"}], "may": {"upload", "slice", "queue", "remove"}}`, newest first. Files that belong to a model are left out unless `all=true` |
| `POST /library/files` | farm_queue | multipart `file`, an STL or 3MF up to 800 MB: `{"id", "filename", "reused"}`. `reused` is true when the library had the same content already; it is not kept twice. Optional `source_url`: the model's page on the site it was downloaded from. It stays with the file as its `link` for people to open; the hub never opens it |
| `POST /library/from-site` `{"url"}` | farm_queue | The hub downloads that model's STL and 3MF files (also out of a zip) into the library, with its page, designer, license and pictures: `{"job_id", "platform"}`. No draft product is made. Follow `GET /jobs/{job_id}`; its result has `title`, `files` (`id`, `filename`, `reused`) and `left_out`, how many files of other kinds were not taken. 409 for a site that gives files only to a person, or needs an account first |
| `GET /library/known?url=` | view | What the hub has of the model at that address: `{"files": [file], "model": {"id", "code", "name"} or null, "can_fetch"}`. The hub compares addresses and opens nothing. `can_fetch`: `/library/from-site` takes it (`GET /sources/preview` says so too) |
| `GET /library/files/{id}` | view | The file with its `plates` and, when it is sliced, `filaments` (`slot_id`, `type`, `color`, `grams`) and `queue_printers`: the printers its G-code runs on |
| `GET /library/files/{id}/picture?plate=&n=` | view | Its picture, or one plate's. A file without one answers the first picture of its model's page; `n` asks for one of those by number. 404 without any |
| `GET /library/files/{id}/download` | view | The file itself, a model or a sliced one, under its own name |
| `GET /library/files/{id}/slice-options?printer_id=&plate=` | slice | What to choose from (below). Without `printer_id`, for the first printer that can be sliced for |
| `POST /library/files/{id}/slice` | slice | `{"printer_id", "plate", "profile", "process", "filaments": [{"slot_id", "slot", "preset"}]}`: `{"job_id", "status", "printer"}`. Only `printer_id` is needed; what is left out gets the choice the options started on. 409 for a choice that does not fit |
| `GET /library/slice-jobs/{job_id}` | slice | `status` (`pending`, `running`, `completed`, `failed`), `stage`, `progress` (percent, or null), `error`, and `file` (`id`, `title`, `time_s`, `grams`) once it is sliced |
| `POST /library/files/{id}/queue` `{"printer_id"}` | farm_queue | Add a sliced file to that printer's queue. 409 when it was sliced for another model |

A file: `{id, filename, title, kind: "stl" | "3mf" | "gcode" | ..., sliced, can_slice, size, created_at, has_picture,
sliced_for, time_s, grams, in_model, link, from, collections}`; `link` is the page it was downloaded from, or null; `from` is what is known about the model, or null: `{site, title, designer,
license, sellable, pictures}`, from the site or from the 3MF itself, where `pictures` is how many the hub has; `collections` is the ids of the ones it is in.

Slice options: `printers` (`can_slice` is false for a model OrcaSlicer has no profile for), `printer` with the `nozzle`
it reports, `plates` and `plate` (only when there is more than one), `profiles`, `processes`, `presets` (filament) and
`slots` (what the printer has loaded), each with a `key`, and the starting choices `profile`, `process` and
`filaments`: per filament of the plate its `slot` and `preset`, and `matches`, false when what is loaded is another
material. `problem` says why it cannot be sliced for this printer. `slots` is empty for a printer that does not say what
it has loaded (a Prusa, a Klipper printer): pick a preset per filament there. Changing the printer or the plate asks for
the options again.

Slicing never queues anything. The farm starts a queued job when that printer is free and its plate is clear.

## Running the farm

What the farm's own pages do with a printer, for an OpenPrintHQ farm. `GET /me` answers `features`, the names of what this
hub has, and an app hides the screens whose name is not in it: `bulk`, `controls`, `objects`, `load`, `drying`, `power`,
`motion`, `queue_order`, `projects`, `collections`, `remove_files`, `timelapses`, `history`, `shop`, `setup`. Code:
`backend/app/routers/mobile_farm.py`, `backend/app/services/phone_controls.py`.

The hub looks at the printer's live state before every command, so a stale screen cannot get past these: nothing loads,
unloads, moves, extrudes, homes or calibrates while a job is on the printer, paused ones included (409); filament moves only
through a nozzle of 170 C or more; and what can end or spoil a print answers 409 with the reason until it is sent again
with `confirm: true`.

| Endpoint | Permission | What it does |
|---|---|---|
| `GET /printers/{name}/controls` | view | Everything a printer page can set, and how it stands (below) |
| `POST /printers/{name}/temperature` `{"key", "target", "confirm"}` | farm_control | One heater; 0 is off. `confirm` while a job is on the printer |
| `POST /printers/{name}/speed` `{"level"}`, `/fan` `{"fan", "percent"}`, `/air` `{"mode": "cooling" \| "heating"}` | farm_control | Print speed (1 to 4, only while it prints), one fan, the chamber's air flap |
| `GET /printers/{name}/objects?reload=` | view | `{"objects": [{"id", "name", "x", "y", "skipped"}], "ratio", "printing"}`: the running print's objects; `x` and `y` go from 0 to 1, left to right and front to back |
| `POST /printers/{name}/objects/skip` `{"ids"}` | farm_control | Leave them out of the rest of the print, for good. Never the last one |
| `POST /printers/{name}/filament/load` `{"tray"}`, `/filament/unload` `{"tray"}` | farm_control | The printer's motors feed a slot's filament to the nozzle, or pull it back. This is not what the hub has written down for a slot: that is `/loaded` (below) |
| `POST /printers/{name}/drying/start` `{"unit", "temp", "hours", "filament"}`, `/drying/stop` `{"unit"}` | farm_control | Drying in one AMS |
| `GET /drying`, `PUT /drying` | view, farm_control | Automatic drying for the whole farm: `between_prints`, `wait_for_it`, `when_idle`, `while_printing` |
| `POST /printers/{name}/move` `{"axis", "mm"}`, `/extrude` `{"mm", "side"}` | farm_control | One step, of the sizes in `motion`. For z, more is further from the nozzle |
| `POST /printers/{name}/home` `{"hotend"}` | farm_control | `{"ok": true}`, or `{"ok": false, "needs_hotend": true, "hotends"}` when a printer with a hotend rack needs to be told which one to pick up. Nothing has moved then |
| `POST /printers/{name}/calibrate` `{"routines"}` | farm_control | Run some of `motion.calibrate` |
| `POST /printers/{name}/power` `{"on", "confirm"}` | farm_control | The printer's plug. Off takes `confirm` while a job is on it or the nozzle is hot |
| `PUT /queue/order` `{"ids", "moved"}` | farm_queue | The waiting jobs in their new order. The farm takes a higher priority first, so a job moved past one of another priority takes that priority (`priority`, `changed_priority`) |
| `POST /queue/{id}/next` | farm_queue | To the front. It starts when a printer it can run on is free and its plate is clear |
| `GET /queue/{id}/printers` | view | `printers` (`id`, `name`, `fits`, `why`): who could take a waiting job, and why the others can't; `printer`, the one it waits for now; `any` (`can`, `model`). `queue_printer` in `features` says the hub has this and the next one |
| `POST /queue/{id}/printer` `{"printer_id"}` | farm_queue | Give a waiting job to that printer; null: the first free one of its model. 409 says why it can't print there, and it stays where it was |
| `POST /queue/{id}/release` `{"yes", "anyway"}` | farm_queue | Let a held job go. 409 with `{"detail": {"detail": why, "ask": what}}` when somebody has to be asked first; the job stays held. `ask` is `printers` (none can take it now) or `plate` (the farm doesn't wait for a cleared plate, and it isn't marked as cleared): send it in the list `yes` to go on. `filament` (too little is loaded): send `anyway: true`. One yes never answers another question. Send `yes` always, empty at first: without it (apps before 0.35.2) the plate can't be answered, and `anyway` counts for `printers` too |
| `GET /projects`, `/projects/{id}`, `/projects/{id}/versions/{version}` | view | Projects, one with its `versions` (sliced files, their plates and the `printers` they run on), `parts` and waiting `jobs`. Only the three newest versions carry plates; ask for an older one by itself |
| `POST /projects/{id}/queue` `{"plates": [{"file_id", "plate"}], "printer_id", "copies", "hold"}` | farm_queue | One job a plate. Without a printer, the first free one of the model it was sliced for |
| `PATCH /projects/{id}/parts/{item}` `{"have"}` | farm_queue | How many of a part are there |
| `POST /library/collections` `{"name"}`, `DELETE /library/collections/{id}`, `POST /library/collections/{id}/files` `{"ids", "put_in"}` | farm_queue | Collections are the farm library's tags: a file stays where it is and can be in several |
| `POST /library/remove` `{"ids"}` | farm_control | To the farm's trash: `{"removed": [id], "kept": [{"id", "title", "why"}]}`. A file of a model, or one a queued job needs, stays |
| `GET /timelapses`, `/timelapses/{id}/video` | view | Recordings, and one as video. The video answers byte ranges, which phone players need |
| `GET /history?printer=&days=` | view | `prints` (the newest 300), and `total`, `printers` and `materials` over those days; `days=0` is everything |
| `GET /prints/{id}/picture`, `/prints/{id}/photos/{name}` | view | A print's picture, and the photo taken when it ended |
| `POST /bulk/alerts/dismiss` `{"ids"}`, `/bulk/alarms` `{"ids", "action": "ack" \| "dismiss"}`, `/bulk/maintenance` `{"ids", "action": "done" \| "dismiss", "notes"}` | as for one | Several at once: `{"done": [id], "failed": [{"id", "why"}]}` |

`GET /queue` gives each waiting job its `position` in the farm's order, and `held` when it waits for Release.

Controls: `online`, `printing`, `paused`, `job`, `note` (why the printer ignores commands, or null), `may.control`,
`temps` (`key`, `label`, `now`, `target`, `max`, `can_set`), `speed` (`level`, `levels`) and `air`, null when they do not
apply, `fans` (`key`, `label`, `percent`), `objects` (how many there are to skip), `power` (`name`, `on`, `reachable`,
`watts`, `kwh_today`, `warning`), `filament` and `motion`. `filament.units` is the AMS units with their `slots` (`tray`,
the number to load it by, `label`, `material`, `color`, `percent`, `loaded`) and `dry` (`on`, `minutes_left`, `blocked`,
the reason it cannot dry now, `suggest`, `min`, `max`); `filament.outside` is the spool holders. `motion` says what the
printer can do: `home`, `move`, `extrude`, the step sizes, `sides` for two nozzles, and `calibrate`.

### The print step

Everything about one print on one page, the same for a sliced file of the library and for an earlier print (`features`:
`print_step`, `print_again`, `slice_check`).

| Endpoint | Permission | What it does |
|---|---|---|
| `GET /library/files/{id}/print-options?printer_id=&any=` | view | What can be chosen (below). `any=true` looks at it for any printer of the model |
| `POST /library/files/{id}/print` `{"printer_id", "plates", "copies", "now", "hold", "spools": [{"slot", "key"}]}` | farm_queue | One job for each plate. Without a printer, the first free one of the model it was sliced for. `now` puts it ahead of the jobs that wait. Leave `spools` out unless somebody picked them: the farm matches the filament when the job's turn comes |
| `GET /prints/last?printer=` | view | The newest prints that can be printed again, each model once, as in `/history` |
| `GET /prints/{id}/print-options`, `POST /prints/{id}/print` | view, farm_queue | The same for an earlier print, with `last` (`printer_id`, `plates`, `copies`) to fill the page in. A Bambu Lab printer prints from the farm's own copy; any other one only while the same file is still in the library |
| `GET /slices/{id}`, `/slices/{id}/picture/{n}` | view | A product's slice: `state`, `pictures` (how many, from 1), `time_s`, `grams`, `filaments`, `warnings`, `process`, `slicer`, `may.approve` |
| `POST /slices/{id}/approve`, `/slices/{id}/again` | slice | Its printer uses it from now on, or it is sliced once more with the same settings |

The choices: `plates` (`index`, `name`, `has_picture`, `time_s`, `grams`, and the `filaments` each uses), `printers` (`fits`, or `why`
not, and `state`, when it could start, in words), `any` (`can`, `model`, `count`), `printer`, the one the rest is about, `filaments`
(`slot`, `type`, `color`, `grams`, the loaded spools it `can` print from, and `pick`, the nearest), `loaded` (the spools: `key`,
`label`, `type`, `name`, `color`, `left_g`) and `may.queue`. The print answers `queued`, `jobs`, `printer` or `any`, `copies`, `held`,
`spools`, and `failed` with the plates that could not be queued and why; it is an error only when none could.

## For the phone app

### `GET /look`

The look to draw with, read from the hub's shared stylesheet (`/theme/apps.css`), so it always matches the web apps.

- The key owner's skin and light/dark choice (`mode` is `system`, `light` or `dark`; `system` means follow the phone).
- `colors.light` and `colors.dark`: every plain color token (`bg`, `panel`, `panel_2`, `line`, `text`, `muted`,
  `accent`, `accent_hover`, `accent_text`, `ok`, `warn`, `bad`, `info`, and the rest).
- `fonts.body` and `fonts.mono`: family name and its font files (weight, style, `url` of the web font and `ttf`
  of a TrueType copy, which is what phones load). URLs are paths on the hub;
  join them with the hub address. Body fonts include a Light (300) weight for Metro headings.
- `wordmark`: path of the instance's wordmark SVG. `web_radius_px`: the web skin's corner radius (the app keeps
  square corners).
- `?skin=openprinthq` previews another skin; `?all=true` adds every skin under `all` for a picker.
- Sends an `ETag`; send `If-None-Match` to get `304` when nothing changed.

### `GET /tiles`

Everything the Start screen tiles show, in one call, cheap enough for background refresh:
`farm` (printing, idle, offline, and the printers printing now with progress and time left), `plate_checks`
(waiting count and the latest one with its photo path), `queue` (counts by status), `orders` (open and the next due),
`filament` (spools under `?spool_low_g=`, default 150 g, and the three lowest), `parts` (below minimum), `quotes`
(waiting), `store` (products live), `maintenance` (open, due, printers down) and `activity` (latest event).
A part that fails (for example the farm down) is left out and named in `errors`; the rest still answers.

### Connecting a phone by QR code

The usual way to connect a phone. In the hub, Admin, Devices, **Connect a phone**: choose what the phone can
do (View only, View and act, Everything I can do) and for how long (30 days, 90 days, 1 year, no expiry), then
**Show QR code**. The code works once, for 10 minutes; the page shows a countdown and then "connected".

The QR holds a plain link, `https://<hub>/pair?code=<one-time code>`, so any phone camera opens it (2026-10-22;
before that it held the app's own link below, which only opened with the app installed). The app's scanner reads
it directly. Opened in a browser, the public **/pair** page (no hub sign-in) checks the code without using it and:

- Android: opens the app at once through an `intent://` link (`package=` the app id in `HUB_APP_ID`); without the app,
  Chrome goes to **/get-app?code=...**, which offers the newest APK from `HUB_ANDROID_APK_DIR` (or the Play listing
  in `HUB_ANDROID_STORE_URL`) and an "I've installed it, open OpenPrintHQ" button.
- iPhone: an **Open in OpenPrintHQ** button with the app's link `openprinthq://pair?hub=<hub address>&code=<code>`
  (Safari opens other apps only from a tap). If nothing opens, the page points at the install part: the TestFlight
  or App Store link in `HUB_IOS_STORE_URL` when set, otherwise a note that the app is installed from a Mac for now.
  `HUB_IOS_APP_STORE_ID` adds Safari's Smart App Banner.

A label's link, `https://<hub>/l/<code>`, works the same way: its page opens the app on Android, and has the button with
`openprinthq://l/<code>?hub=<hub address>` on an iPhone. Without the app the phone stays on the label's page. Both need app
0.17.1 or later.

The store app has no hub's address in it, so Android App Links and iOS Universal Links, which skip the page, are only for an
app you build with your hub's address in it. For that, the hub serves `/.well-known/assetlinks.json` (signing key
`HUB_ANDROID_CERT_SHA256`) and, with `HUB_IOS_TEAM_ID`, `/.well-known/apple-app-site-association`.

The app shows a confirmation screen; only after **Connect** does the hub make the key, already tied to that phone.
The key itself never appears on a screen. The panel's **Copy link** gives the same link for a phone that cannot scan.

| Call | Auth | What |
|---|---|---|
| `POST /pairings` `{"access": "act", "days": 90}` | anybody signed in to the hub's pages; a key needs api_keys | Start: returns `id`, `url`, `qr_svg`, `expires_at` |
| `GET /pairings/{id}` | who made the code, or api_keys | `waiting`, `connected` (with the phone's name), `expired` or `cancelled` |
| `DELETE /pairings/{id}` | who made the code, or api_keys | Cancel a code that has not been used |
| `GET /devices` | view | Connected phones and TVs: one's own, or everybody's with api_keys. `choices` is the `access` a phone of this person can have, empty for a key without api_keys |
| `DELETE /devices/{id}` | whose phone it is, or api_keys | Disconnect it |
| `GET /pair/{code}` | none (the code) | Preview for the confirmation screen: hub, team, who made it, what the phone can do, how long, the hub's accent colors. Uses nothing up |
| `POST /pair/{code}/claim` `{"device": "iPhone"}` | none (the code) + `X-Hub-Instance` | Makes the key tied to that install and uses the code up; returns the key once |

- Only a hash of the code is stored. Two phones racing for one code: the first wins, the other gets 410.
- The phone is always its maker's: a code can't connect it as anybody else. Each request is held to what that person may do
  at that moment, their printers included, and ends with a 401 when they leave the team.
- A pairing never grants more than its maker holds; "Everything" leaves out the owner scope, raw relay and the
  permission to make keys. So a phone can't connect another phone. Somebody who may only look gets "view".
- Unauthenticated pairing calls are limited to 30 a minute per address.
- Errors the app shows as they come: 404 (not from this hub), 410 (used, canceled or expired), 429 (too many tries).

### Keys for a phone

Settings, API keys, **Phone key (paste)** still makes a read and write key that lasts 90 days and ties itself to the first
phone that uses it. It is shown once with a Copy button and the hub address to paste into the app. The key list
shows each key's expiry and whether it is tied to a device. A new phone: `POST /keys/{id}/unbind`.

## Owner endpoints (scope `owner`)

`GET /owner/teams`, `POST /owner/teams`, `POST /owner/people`, `POST /owner/teams/{id}/keys`,
`GET /owner/teams/{id}/members`. Used to set up a new team, invite its people and hand it a first key.

## Raw relay

```
GET|POST|PUT|PATCH|DELETE /relay/{app}/{path}
```

| app | `{path}` is relative to |
|---|---|
| `openprinthq` | OpenPrintHQ engine `/api/v1/`, through its control plane with the team's API key |
| `spoolman` | Spoolman `/api/` (so `v1/spool`) |
| `inventree` | InvenTree `/api/` (so `part/`) |
| `woo` | WordPress `/wp-json/` (so `wc/v3/orders`) |
| `manyfold` | Manyfold `/` (OAuth token added by the hub) |
| `moonraker` | `/{printer}/...` on that Klipper printer's Moonraker |
| `dam` | `POST /relay/dam` with `{"function": "...", "params": [...]}` |

- The phone's Authorization, cookies, Host and forwarding headers are never passed on.
- Bodies are capped at 20 MB each way.
- Every change (anything but GET) is written to the hub's event log with who made it.
- Manyfold answers 409 until its first-run setup is finished.

## Mobile control (2026-10-23)

The phone runs spools, locations, labels, printer hardware and the store through these calls. Code:
`backend/app/routers/mobile_control.py`, services `spool_library.py`, `barcodes.py`, `scan.py`, `labels.py`.

### One spool library

When the farm is connected, it keeps the filament library: the engine tenant's Spoolman, reached through the
engine's `/spoolman/inventory/*` routes. Every spool read and write goes there and the hub's spool cache is filled
from it. Until the farm is connected the hub's own Spoolman connection stays the library; spools still get codes,
but locations with codes, slot assignments and moves by code need the farm (400 otherwise).
`GET /spools` answers `source: "farm" | "spoolman"`.

Moving the hub's Spoolman into the farm library is the job `spools.migrate_to_farm` (web: `POST
/api/actions/spools-migrate-to-farm`, settings permission; payload `dry_run`, `keep_spoolman`). It is idempotent: every
copied spool, filament and vendor is recorded in the hub table `farm_library_migration` (the engine API cannot write
Spoolman extra fields, so `hub_migrated_from` is kept there, and each farm spool's note ends with `(hub Spoolman spool
#<old id>)`). Vendors and filaments come along with their spools; a filament with no spool cannot be made through
the engine and is listed in `filaments_without_spools`. Product variant and materials-list filament ids are moved to
The farm's ids once. When every spool made it, the hub's `spoolman` connection is turned off (kept, not deleted).

### Spools and filaments [inventory; `GET /spools` and `GET /spools/{id}` need view]

| Call | What |
|---|---|
| `GET /spools?q=&location=&material=` | `{"spools": [spool], "source"}`. `location` matches the name or the location code. |
| `GET /spools/{id}` | One spool. |
| `POST /spools` | `{"filament_id" \| "filament": {vendor, name, material, color_hex, color_name, weight_g, diameter_mm, spool_weight_g, price, barcode}, "quantity": 1..50, "remaining_g", "location_code", "lot", "note", "print_labels": {"format", "printer_id", "copies"}}` -> `{"spools", "filament", "labels": {"printed"} \| {"pdf_url"} \| {"file_url"} \| null}`. The filament (and vendor) is made when only `filament` is given; its `barcode` is learned. |
| `PATCH /spools/{id}` | `{remaining_weight, location, comment}` |
| `POST /spools/{id}/use` | `{"grams"}` |
| `DELETE /spools/{id}` | Archive (nothing is deleted). |
| `POST /spools/{id}/move` | `{"location_code": "L..."}` |
| `POST /spools/{id}/assign` | `{"target_code": "L..."}` (a slot's code) or `{"printer", "ams_id", "tray_id"}`, plus optional `extruder_index`. 409 `{"detail", "allowed": [..]}` when that extruder is not on the slot's path. Answers the spool plus `extruder_index`, `slot_location_id`. |
| `POST /spools/{id}/unassign` | Take it out of its slot (its location stays). |
| `GET /filaments?q=&material=&catalog=true` | Library filaments (`source` farm or spoolman), then SpoolmanDB catalog hits (`source: "catalog"`, `id: null`, `catalog_id`). `catalog_ok` false: the SpoolmanDB list could not be read, so no hits from it says nothing. |
| `GET /filaments/lookup?barcode=` | `{"barcode", "match", "source": "learned" \| "upc" \| "none", "candidates", "product": {"title", "brand", "weight_g", "material", "color_name", "images"} \| null}` |
| `POST /filaments/barcodes` | `{"barcode", "filament_id"}`: learn. |
| `POST /filaments/identify` | multipart `photo` (JPEG), `text` (OCR) and `hints` (JSON), or JSON `{"text", "hints"}` -> `{"guess": {vendor, name, material, color_name, color_hex, weight_g, diameter_mm, barcode}, "candidates", "engine": "ollama:<model>" \| "rules", "note"?}` |

A spool: `{id, code: "S<id>", created_at, filament_id, vendor, name, material, subtype, color_hex, color_name, remaining_g,
label_weight_g, location, location_id, location_code, assigned: {printer, printer_id, ams_id, tray_id,
extruder_index, slot_label} | null, barcode, archived, sealed, opened_at, note, slicer_preset, source}`. Slot labels follow the
engine: `AMS A slot 2`, `HT 1`, `External left` / `External right` (dual nozzle; ams 255 tray 0 is left, extruder 1),
`External` (one nozzle).

Barcode lookup order: the team's learned barcodes (`filament_barcode`), then UPCitemdb's free trial API (no key,
about 100 a day, 6 s timeout, cached for every team in `upc_lookup` for 30 days, misses too; when it is down or
over its limit the answer is just `source: "none"`). The product title is read by rules (brand, material such as
PLA, PLA+, PETG, PETG-CF, ABS, ASA, TPU, PA, PC, weight like 1kg / 1000g / 750 g, diameter 1.75 / 2.85) and the
candidates are ranked against the library and SpoolmanDB.

Identify asks the hub's vision model (Ollama `/api/chat`, JSON format, strict prompt) with the photo and the OCR
text, then fills gaps from the rules parser; when the model is not set up, down or answers nonsense the rules parser
answers alone (`engine: "rules"`, `note` says why). It never fails because of the model. Settings:
`GET/PUT /settings/identify` `{vision_url, vision_model}` [settings] (team settings; defaults from `HUB_VISION_URL`,
`HUB_VISION_MODEL`, `HUB_VISION_TIMEOUT`).

### Locations and scanning [reading: view; changes: inventory]

| Call | What |
|---|---|
| `GET /locations?kind=&flat=` | The farm's locations as a tree (`children`); flat with `flat=true` or `kind`. Each: `id, name, kind, parent_id, printer_id, ams_id, tray_id, code, note, spool_count, spools` (spool summaries: `id, code, vendor, name, material, color_hex, remaining_g, printer, slot_label`). |
| `POST /locations` | `{name, kind (storage, drybox, printer, ams, ams_slot, external, other), parent_id, printer_id, ams_id, tray_id, code?, note}`; the code is made when left out. |
| `PATCH /locations/{id}`, `DELETE /locations/{id}` | Only fields sent change (`{"parent_id": null}` clears it). |
| `POST /locations/sync-printers` | One location per printer, AMS unit, slot and external holder (idempotent). The hub also runs it itself (job `farm.sync_locations`, checked every 5 minutes): when a printer has come online since the last check (its AMS is only known while it reports), and at least every 30 minutes. |
| `GET /scan/{code}` | What a code is (below). Needs view, and answers no `actions` without inventory; a barcode from a shop needs inventory. |
| `POST /spools/{id}/open` | `{"opened": true}`: a sealed roll was opened; `false`: it is sealed after all. Answers the spool. |
| `GET /codes`, `POST /codes`, `DELETE /codes/{id}` | QR codes and NFC tags of one's own: `{"code", "spool_id" \| "filament_id"}`. An NFC tag without a label link is `NFC:` and its number in hex. A known code moves to the new spool or filament. `/scan` answers a spool's code as that spool, and a filament's as a learned barcode with its `spools`. A code of a spool that was deleted is `unknown` with the action `link`, also when a new spool got its number. |

`GET /scan/{code}` takes `S12`, `L7K2QX`, `P5`, `O9` (any case) or a whole label link (`https://<hub>/l/S12`), and
any UPC/EAN. It answers `{"kind": "spool" | "location" | "printer" | "ams" | "ams_slot" | "external" | "product" |
"order" | "barcode" | "unknown", "code", "title", "subtitle", "actions": [...]}` plus `spool`, `location` (with its
`spools`), `printer`, `slot: {printer, printer_id, ams_id, tray_id, label, extruders, fixed, loaded: spool | null,
live}`, `product`, `order` or `lookup` (barcodes); `location.spools` are spool summaries as in `GET /locations`, and a
slot of an offline printer is still named (`AMS C slot 4`) and shows what is installed. Actions: spool `details, use, move, assign, unassign, label,
archive`; slot `assign, unassign, details, label`; storage `details, move_here, label`; product `details, live, push`;
order `details, status`; barcode `new_spool, learn`. A code that is not found answers `kind: "unknown"`.

### Labels [inventory; printer setup: settings]

| Call | What |
|---|---|
| `GET /labels/printers` | `{"printers": [{id, name, kind: brother_ql \| zpl \| pdf, model, tape, dpi}], "formats"}`; `pdf` (id null) is the built-in file output. |
| `GET /labels/address`, `PUT /labels/address` | `{"address", "own"}`: the address in the labels' QR codes and the hub's own. `PUT {"address": null}` goes back to its own [settings]. |
| `POST /labels/printers` | `{id? (to change one), name, kind, host, port (9100), model, tape, dpi}` [settings] |
| `DELETE /labels/printers/{id}`, `POST /labels/printers/{id}/test` | [settings]; the test only opens a TCP connection. |
| `POST /labels` | `{"targets": [{"kind": "spool" \| "location", "id"}], "format", "printer_id", "copies"}` -> PDF, PNG, ZIP (several PNGs) or `{"printed": n}`. Location ids may be the numeric id or the L code. `format` may also be `pdf_WxH` or `png_WxH` in mm (12 to 210, for example `pdf_50x30`): one label on each page, or pictures at 300 DPI. |
| `GET /labels/file?targets=spool:12,location:L7K2QX&format=&copies=` | The same file as a link (what `POST /spools` answers in `pdf_url`). |

Formats: `pdf_avery5160` (US Letter sheet of 30, Avery 5160 layout), `pdf_62x29`, `pdf_62x100` (one label per
page), `png_62x29`, `png_40x30` (300 dpi, for a Bluetooth label maker), `printer`. Every label has a big QR code
with `https://<hub public URL>/l/<code>` (the hub's `HUB_PUBLIC_URL`, the same base the pairing links use), the
name, what it is (and the printer for slots), and for spools vendor, material, weight, a color swatch and the code.

Label printers are the team's `labelprinter` connection (web: Admin, Connections, Label printers, a JSON list).
Brother QL: raster built by the `brother_ql` package, sent raw to TCP 9100 (tapes 62x29, 62, 62x100, 29x90, 29,
39x90; 38x90 is read as 39x90). ZPL: the label as one `^GFA` graphic, sent raw to TCP 9100 (`tape` is WxH in mm, `dpi` 203, 300 or 600).

The public page `GET /l/<code>` (no key) shows what kind of thing a code is and its code, with Open in OpenPrintHQ
(`openprinthq://l/<code>?hub=...`, Android intent with a fallback to `/get-app`) and Get the app. Only someone signed in
to the hub on the web sees the name. iOS universal links list `/l/*` next to `/pair`.

### Printers [view to read, farm_control to change]

`GET /printers` items carry `id`, `nozzle_count`, `job_name` and `cover_available` (true while an OpenPrintHQ
printer is printing; nothing is fetched for it). `has_camera` is `false` only for a printer that has no camera (a
Prusa on PrusaLink, say): leave its camera frame out and don't ask for `/snapshot`, `/live.m3u8` or `/stream`. It is
`true` for a printer with a camera, also while that camera is switched off or not answering, so keep the frame and
keep trying; `null` when the farm cannot say, and missing from hubs before December 2026: treat both as `true`. It
is at most 30 seconds old, so a camera added later shows up on its own. A printer the engine reports as not connected has `state:
"offline"`, `online: false`, `busy: false`.

`GET /printers/{name}` also answers `job_name`, `eta` (ISO time), `cover_available`, `has_camera`, and with OpenPrintHQ
`nozzles`, `paths` and `loaded` (the engine's `GET /printers/{id}/nozzles`, `/filament-paths`, `/loaded`).

| Call | What |
|---|---|
| `GET /printers/{name}/cover?view=top\|side` | PNG of the current job's sliced plate (the engine's cover, with a camera stream token the hub fetches); 404 when idle. |
| `GET /printers/{name}/nozzles`, `PUT /printers/{name}/nozzles/{extruder_index}` `{diameter_mm, nozzle_type, volume_type}`, `DELETE ...` | Manual nozzle override (422 on an unknown type, DELETE 404 without one). |
| `GET /printers/{name}/filament-paths`, `PUT ...` `{track_switch_mode?, slots?: [{ams_id, tray_id, extruders}]}` | `slots` replaces the hand-set paths (`[]` clears). |
| `GET /printers/{name}/loaded` | What each slot has loaded, with its extruder. |

`POST /printers/{name}/command` on OpenPrintHQ maps `set_ready`, `pause`, `resume`, `stop`/`cancel`, `light_on`,
`light_off` (chamber light), `home`, `set_temperature` (`args`: `nozzle`, `bed`, `chamber`, `extruder_index`),
`preheat` (`args`: `material`, or `nozzle` and `bed`) and `cooldown`. Others answer "not supported by this farm".

`POST /printers/{name}/answer` `{"print", "do": "pause" | "resume" | "stop"}` [farm_control] is a notification's button
(`features`: `answer`). `print` is the code the notification carried. 409, with nothing sent to the printer, when that
print is over or another one runs. Answers `{"ok", "did"}`, what was done in words. See [push.md](push.md).

### Store [view to read, models to import and edit, store to push and change orders]

| Call | What |
|---|---|
| `GET /sources/status` | Which model sites are signed in. |
| `GET /sources/search?platform=printables\|makerworld\|thingiverse\|creality&q=&sellable=true&sort=&offset=&limit=` | Licenses that allow selling only, or every license with `sellable=false`. Printables and MakerWorld answer no items, with `by_hand` and `open_url`: only people read them. |
| `GET /sources/preview?url=` | |
| `POST /sources/import` | `{"url", "profile_id"?}` -> `{"job_id", "model_id" (set when already imported), "platform"}` |
| `GET /jobs/{id}` | `{id, kind, status: queued \| running \| done \| failed, result: {model_id, product_id, ...} \| null, error}` |
| `GET /media/{image_id}/thumb\|large\|original` | A product or model image with the phone's key (send the same headers as every call). |
| `GET /products/{id}` | `images: [{id, thumb, large, role, public}]`: `thumb` and `large` are `/api/mobile/v1/media/...` links (key needed), `public` is a signed JPEG link that needs no headers (for image loaders that can't send them). Also title, descriptions, price, sale price, SKU, category, images, variants, BOM summary, license (`problems` = why it can't be sold), slice status, live, store URL. |
| `PATCH /products/{id}` | `{title, short_description, description, price, sale_price, categories}`; a model has one category: the first name or id is used (a new name is made). |
| `POST /products/{id}/push` | `{"job_id"}`; 400 with the license problems when it can't be sold. |
| `POST /products/{id}/live` | (as before) |
| `POST /orders/{id}/status` | `{"status": "processing" \| "completed" \| "on-hold"}` [store]: set in WooCommerce, then here. |

Quotes (`GET /quotes`) carry `customer_name` and `customer_email` from the store order when there is one.

### Setting up printers [farm_control; adding needs an owner]

`setup` in `features`; `adds_printers` in `GET /me` says whether this person may add one. An access code or key goes to the farm and never comes back. Code: `backend/app/routers/mobile_setup.py`.

| Call | What |
|---|---|
| `GET /printer-kinds` [owner] | `{kinds: [{key, label, about, serial, code: access_code \| api_key \| null, code_needed, port, note, tested}], network}`: what each kind asks for, and the network to look on. `tested` is false for a kind nobody has tried on a real printer; its `label` and `note` say so. |
| `POST /printer-finder` [owner] | `{network}`, one of your own with at most 1,024 addresses. |
| `GET /printer-finder` [owner] | `{running, scanned, total, found: [{kind, label, name, address, model, serial, port}]}`, without the printers the farm has. |
| `POST /printers` [owner] | `{kind, name, address, port?, serial?, code?, model?, location?, anyway?}`. 409 with the reason when it doesn't answer, until it is sent again with `anyway`. |
| `GET /printers/{name}/setup` | `{name, kind, model, address, port, location, notes, keep_prints, plate_check, camera_rotation, wear_cost_per_hour, hours_before, code}`; `code` is the kind of key it takes. |
| `PATCH /printers/{name}/setup` | Only what changes; `code` sets a new key. |
| `GET /printer-groups` [view] | `{groups: [{id, name, description, color, printers: [{id, name}]}]}`, with the printers this person uses. |
| `POST /printer-groups`, `PUT` / `DELETE /printer-groups/{id}` | `{name, description, color, printer_ids}`, by someone who has all printers. |

### The shop on a big screen [view to read, store to change orders, slice to price a file, settings for the prices]

`GET /me` has `shop` in `features` when the hub answers these. Each one is the web page's own call, with the same answer and the
same permission. Code: `backend/app/routers/mobile_shop.py`.

| Call | What |
|---|---|
| `GET /reports?days=30` | `{days, farm, filament, prints: {colors, tags}, profit}`: the four reports of the web page. `profit.rows` has the first 200 products, best first. |
| `GET /shopping-list?include=live\|all` | `{filament, parts}`: what open orders, the print queue and each product's buffer need, what is here, and what to buy. |
| `GET /skus` | `{skus: [{sku, title, color, product_id, variant_id}]}`, to pick the items of a new order. |
| `POST /orders` | An order that is in no store: `{customer: {first_name, last_name, email, phone}, address?, lines: [{product_id, variant_id, quantity}], total, paid, due_date, note, print_now}`. A paid one goes to the farm; an unpaid one waits. |
| `POST /orders/{id}/ship` | `{company, number, url}`, all optional. Marks it shipped in its store, which tells the buyer. |
| `GET /print-files` | `{files: [{id, name}]}`: the farm's sliced files, newest first. |
| `POST /orders/{id}/steps/{step}` | `{"done": true}` or false: a step between printing and shipping. An order has them as `steps: [{id, name, done, by, at}]`, empty when the team named none. Needs the right to work the queue. |
| `PUT /orders/{id}/problem` | `{"text"}`: what is wrong with the order, shown as `problem` until it is sent empty. |
| `PUT /orders/{id}/lines/{line}/file` | `{file_id}` (null takes it off): the print file made for this line alone. |
| `POST /quotes/calculate` | Multipart `file` (STL, 3MF or OBJ). Slices it to say what it costs. |
| `GET /quotes/calculate/{id}` | `{status: slicing \| ready \| failed, error, size_mm, time_s, printer, previews, materials: [{label, grams, material_cost, machine_cost, price_per_kg}], markup, setup_fee, minimum}`. `previews` are paths under this API. |
| `GET` / `PUT /quotes/settings` | What the store's quotes are priced with. |

### The web pages' own calls [each call's own permission]

An app that has a whole page of the hub, such as the model page on an iPad, uses that page's calls: `/api/mobile/v1/web/X` is the
hub's `/api/X`, with the same handler, answer and permission. `GET /me` has `web` in `features`. Open this way are `models`, `files`,
`images`, `products`, `designers`, `categories`, `inventory`, `filaments`, `prints`, `slicing`, `slicer`, `slice-results`,
`printer-profiles` and `evidence` (license records). Pictures an answer names as `/media/{id}/{size}` are at `/media/{id}/{size}` of this API. Code: `backend/app/services/web_pages.py`.

### The admin pages [a person's own app, with their password]

People, connections, devices and settings are under the same `/web/` address, but closed to every key: they answer 403 with
the header `Admin-Closed: 1` until the person behind the key opens them on that device. `GET /me` has `admin` in `features` when
they hold anything for that person.

| | |
|---|---|
| `POST /admin` | `{url}`: an address good once and for 10 minutes. Open it in the device's browser. The person signs in on the hub's own sign-in page, says yes, and `openprinthq://admin` brings them back to the app. |
| `GET /admin` | `{open_for}`: how many seconds the admin pages stay open on this device, 0 when they are closed. |
| `DELETE /admin` | Closes them now. |

They stay open for 10 minutes, for that key alone, with everything its person may do. The app never sees the password.
Code: `backend/app/services/phone_admin.py`.

### The filament library [view, farm_control to change]

The farm's filaments with their print settings, as on its Filament page. `GET /me` has `filament_library` in `features`.

| | |
|---|---|
| `GET /filament-library` | `{fields, groups, types, bases, printers, bambu, filaments}`: what can be set, and what there is. |
| `GET /filament-library/defaults?type=&base=` | What the slicer itself uses for that material on each printer model. |
| `POST /filament-library`, `PUT /filament-library/{id}` | `{vendor, name, type, base, support, to_bambu, settings, printers, source}`. `settings` holds only what differs from the slicer's own, with `hf` inside for high-flow nozzles; `printers` the same for one printer model. |
| `DELETE /filament-library/{id}` | Takes it out of the hub, the slicer and the printers' screens. |
| `POST /filament-library/send` | Tries again to put them on the printers' screens. |

## Push

The phone app registers with the hub and gets sealed messages through the push relay: `docs/push.md`. That is the normal way.

A hub can also send its alerts to ntfy, Telegram or Slack. `GET /push` names the ways that are set up in `channels`; `ntfy` is null
on a hub that doesn't use it. To read them in the ntfy app:

- Server: your ntfy server, for example `https://ntfy.example.com`
- Topic: the topic set in the hub's alerts connection
- Sign in with a ntfy user that can read the topic. A good setup gives the phone user read access only and
  gives anonymous users no access.

Which alerts go where is set in the hub under Settings, Alerts. `POST /push/test` sends a test to ntfy, Telegram and Slack,
`POST /push/devices/test` to the caller's own phones.

## Errors

JSON `{"detail": "..."}` with 400 (bad input), 401 (key missing, expired, wrong instance), 403 (scope or
permission), 404, 409 (a conflict; slot assignment adds `allowed`), 413 (too large), 422 (validation), 502 (the farm,
engine or other app did not answer or refused; the detail carries its message).

## Filament mapping (OpenPrintHQ, capability `filament_matching`)

A waiting job whose filament doesn't match what is loaded: `GET /farm/jobs/{id}/filament`, `POST
/farm/jobs/{id}/filament`, `PUT /farm/jobs/{id}/match-level`, `GET /farm/filament-matching/unmatched`,
`/farm/filament-matching/settings` and `/farm/filament-matching/aliases`. Shapes and rules: `docs/filament-mapping.md`.

## Printer errors

`GET /printers`, `GET /printers/{name}` and `GET /overview` say what is wrong with a printer in words
(`docs/printer-errors.md`):

| Field | What it is |
|---|---|
| `error` | A short title ("AMS C slot 1 feed resistance is too high"), or null. Until December 2026 this was the raw code |
| `error_detail`, `error_action` | What it means and what to do, each may be null |
| `error_message` | All of it as sentences |
| `error_code` | The code for looking it up (`0702-2000-0002-0025`), null when the printer sent none |
| `error_severity`, `error_since` | `fatal`, `serious` or `warning`, and since when |
| `alerts` | Everything the printer reports now, the error first: `title`, `detail`, `action`, `message`, `choices`, `code`, `severity`, `since`, `alarm_id`, `seen` |
| `reported_code` | What `POST /printers/{name}/hide-error` takes to never show this error again |
| `error_hidden` | True when someone hid what it reports |

A paused printer has `state` `pause` and `busy` true, also when it has an error: offer resume and stop.

## Alarms (OpenPrintHQ, capability `alarms`)

What every printer is reporting right now, from the engine's alarm feed: Bambu HMS codes (fatal, serious,
common), Klipper shutdowns and print errors, PrusaLink ATTENTION and ERROR, and the error state of OctoPrint and
other printers. The capability appears once the engine has the feed (probed with `GET /alarms/summary`, cached ten
minutes).

| Endpoint | Permission | What it does |
|---|---|---|
| `GET /alarms?state=active\|cleared\|all&printer=<name>&unacknowledged=true` | view | `{"alarms": [...]}`, active ones worst first (fatal, serious, warning), then newest |
| `GET /alarms/summary` | view | `active`, `unacknowledged`, `by_severity`, `printers` (engine ids) and `printer_names` |
| `POST /alarms/{id}/ack` | farm_control | Acknowledge one |
| `POST /printers/{name}/alarms/ack` | farm_control | Acknowledge every unacknowledged alarm on that printer |
| `POST /alarms/{id}/dismiss` | farm_control | Take it off the active list now (and mark it seen) |
| `POST /alarms/{id}/suppress` | farm_control | No more alerts for this code on this printer, and dismiss it; `{"ok", "suppression"}` |
| `GET /alarm-suppressions?printer=<name>` | view | `{"suppressions": [...]}`, newest first |
| `DELETE /alarm-suppressions/{id}` | farm_control | Alert about that code again |

Each alarm: `id`, `printer_id`, `printer_name`, `source` (bambu, klipper, prusalink, octoprint, ...), `code`,
`severity`, `message`, `first_seen`, `last_seen`, `cleared_at`, `active`, `acknowledged_at`, `acknowledged_by`,
and from engines with suppressions `full_code`, `hms_code` (as Bambu writes it, `HMS_0C00-0100-0002-0017`),
`dismissed_at`, `dismissed_by`. Each suppression: `id`, `printer_id`, `printer_name`, `source`, `code`, `message`,
`created_at`, `created_by`.

Alarms and suppressions are in plain words for every kind of printer (`docs/printer-errors.md`): `message` is all of it,
and `title`, `detail`, `action` and `choices` its parts. `error_code` is the code for looking it up, null when the
printer sent none; show it small, never alone. `raw_message` is what the printer or the farm said, `known` is false when
the hub has no words for it.
An alarm clears by itself 30 seconds after the printer stops reporting it; acknowledging only marks it seen.
Dismissing hides it until the printer clears it and reports it again. Suppressing stops the engine recording that
code on that printer, and stops its notifications, until the suppression is removed. Only alarms and suppressions
on the caller's own printers can be acted on (404 otherwise). The
web Farm page has the same feed on its Alarms tab (`/api/farm/alarms`, same parameters).


## Phone app notifications (end to end encrypted)

The app's own notifications go through a push relay and are sealed for each phone by the hub; see
[push.md](push.md) for how, and for the full list of routes. In short, under `/api/mobile/v1/push`:
`GET /state` (the disclaimer to show before turning them on, your choice, your phones, `mapping_in_app`),
`POST /devices` (this phone's push token and X25519 public key; turns your notifications on), `PUT /choice`
(`on`, `off` for email instead, or null), `DELETE /devices/{id}` and `POST /devices/test`. When `mapping_in_app`
is false the person chose email, and the app opens filament mapping on the hub's web page instead of its own
screen.
