# The desktop app

OpenPrintHQ for the desktop is a slicer of its own, made from OrcaSlicer (AGPL-3.0), that works with one hub. It slices on
the person's computer and sends the plates to the hub's queue. It never talks to a printer itself. Its source is in its
own repository; this page is the hub's side of it (`backend/app/routers/desktop.py`).

## Connecting a computer

1. The app needs the hub's address. Somebody types it, or uses a **setup code** from Devices > Desktop app. The code
   holds the address and a one-time secret in one word. It signs nobody in, works for one computer and for 1 hour, 1 day
   or 7 days, and is shown once.
2. The app opens `/connect` in the person's own browser. They sign in to the hub as they always do and see which computer
   asks, as whom it will be signed in and what it will be able to do. **Allow** needs a password typed in the last 10 minutes,
   like adding a phone.
3. The app collects its key once. The key works only in that installation of the app, never for more than the person may
   do, and until the computer is disconnected. Signing in again on the same installation replaces it.

Devices lists the computers, with Disconnect. Signing out in the app does the same.

### The hub's pages in the app

The app's Hub tab shows the hub itself, and connecting the computer covers that too. The key made then stands for the person
who allowed it, and it is all the app ever needs: nobody signs in there again, nothing runs out, and updates of the app or
the hub change nothing. When its window needs a sign-in, the app asks for a one-time address with its key (`POST /web`) and
opens it in the window. The hub asks the sign-in service for a session for that person, as itself, ends the one that computer
had before, and goes on to the page.

- **A lost computer:** Disconnect under Devices ends its key and its open session at once.
- A new password leaves connected computers connected, as it leaves phones. Every window opened before it ends, and the app
  opens the next one by itself.
- Somebody who leaves the team, or is removed, is not signed in any more.
- Steps that ask for the password again (`docs/sign-in.md`) ask for it in the app too, however short ago it was connected.

The app's own updates are in [the user guide](guide-slicers.md#keep-the-app-up-to-date).

## Calls

Under `/api/mobile/v1/desktop`, with the key as `Authorization: Bearer` and the installation's id as `X-Hub-Instance`.
Everything else the app uses (printers, what they have loaded, the library) is the phone's API (`docs/mobile-api.md`).

| Call | What it does |
|---|---|
| `GET /hello` | No sign-in: `{hub, api}`. A hub from before the desktop app answers 404. |
| `POST /signin/start` | No sign-in: `{computer, system, version, challenge, code?}` gives `{request, page, expires_in, interval}`. `challenge` is the SHA-256 (hex) of a secret the app keeps; `code` is a setup code's secret. |
| `POST /signin/poll` | `{request, verifier}` gives `{state: "pending"}`, or once `{state: "ready", key, person, team, expires_at}`. |
| `GET`, `POST /signin/{request}` | For the `/connect` page: what asks, and the answer `{allow}`. Only for someone signed in in a browser. |
| `POST /signout` | The key that calls stops working, and the hub's pages in that app close. |
| `POST /web` | `{path}`: opens the hub's pages in the app's own window, signed in. Works once, within a minute; add `&next=` and a page. 409 for a key that is not a computer's. |
| `GET /codes`, `POST /codes`, `DELETE /codes/{id}` | Setup codes, for those who may make keys. |
| `GET /computers`, `DELETE /computers/{id}` | Everyone's for those who may make keys, else one's own. |
| `GET` (no path) | The hub, the person, whether they may save and queue, and whether this computer may show the hub's pages (`pages`). `spools: true`: `/jobs` takes `spools`. `settings: true`: it takes `settings`, `hotends` and `settled` too, and one spool for several filaments. `any_spool: true`: a spool in `spools` may be of another material than the file asks for; a hub without it answers 409 to one. |
| `GET /projects`, `GET /projects/{id}` | Projects, and one project's versions with their files (`project`, `plate` or `model`). |
| `GET /files/{id}/download` | A project or model file. |
| `GET /filaments` | The filaments of the Filament page as a vendor the slicer loads like its own: `{vendor, version, index, files: [{sub_path, profile}]}`. `?have=VERSION` answers only `{version, current: true}` when nothing changed. |
| `POST /files` | Save a file: into a new version of `project_id`, into the version this sitting made (`into_version_id`), into a new project (`project_name`), or in the library. With `base_version_id` older than the newest, both are kept and `conflict` names the other. |
| `POST /jobs` | Queue a sliced file: `{file_id, plate?, printer_id?, project_id?, copies, hold, now, spools?, settled?, hotends?, settings?}`. With no printer it goes to the first free one of its model. A file sliced for another model is refused. `spools`, `[{slot, ams_id, tray_id}]`, says which loaded slot each filament prints from, and several may name the same one; without it the farm matches material and color itself. The spool may be of any material, or an external one the printer has no name for; 409 when the slot is empty or doesn't feed the nozzle the filament was sliced for. On a printer with several toolheads a slot is a toolhead (`ams_id` 255). With `settled: false` the spools are only what fits now, and are matched again when the job's turn comes. `hotends`, `{group: place}`, picks the place in an H2C's rack for a filament group. `settings` is `{timelapse, bed_leveling, flow_cali, nozzle_offset_cali}`, each `on` or `off`, and all but the first also `auto`; what is left out is the farm's default. With `now`, 409 when the printer holds no nozzle of the size and flow type a filament was sliced for (`GET /printers/{name}/nozzles` in `docs/mobile-api.md`): it would take the plate and never start. |

## The setup code

`OPHQ1`, then Crockford base 32 (no I, L, O or U) of: a byte of flags (1: a port follows, 2: a certificate fingerprint
follows, 4: http instead of https), the 10-byte secret, the port (2 bytes, big endian), the first 16 bytes of the
certificate's SHA-256, the host name, and CRC-16/CCITT-FALSE of all that (big endian). The app reads it from a whole email too.
The hub keeps only the secret's hash.
