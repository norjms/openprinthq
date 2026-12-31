# The print farm

OpenPrintHQ runs its printers through its farm: the print engine and its control plane. It is the only print
farm the hub supports. The hub keeps the catalog, orders, slicing, filament use and maintenance plans; the farm keeps
the printers, the print queue, the print files it was sent and the filament library (its Spoolman).

## Connecting it

1. Finish first-run setup at `/setup` (or through the setup API, `docs/setup-api.md`). It records the farm as
   the installation's farm.
2. In the farm, create an API key with the `control` scope.
3. In the hub, open Admin, Connections, the farm, and enter the farm's address and that key. Test
   the connection, then save.

Within ten minutes the hub registers its signed webhook with the farm by itself, and keeps it registered, so that printers
going offline and errors become alerts at once. "Set up connected apps" on Sync health does the same at once, and adds the
starter categories to the other connected apps.

The connection lives in the hub's database, per team.

## What the hub sends and reads

- Print files: a model's print-ready files are uploaded to the farm's library when they are first needed (an order,
  Print now, or the setting "Store 3MF and G-code files in the farm").
- Jobs: orders are sent to the farm when order routing is `hub` (Farm page); with `off` nothing is sent on its own.
  Print now pins a job to one printer.
- Queue page: sorting is kept per person in the hub (`PUT /api/me/prefs`, `tables`). A file moved to a printer of another model is
  swapped for the one made for it; the farm remembers which files belong together (the engine's variant groups).
- Events: the farm's webhooks keep the hub's view of the queue current; a periodic sync covers anything missed.
- Maintenance: each farm maintenance item is a hub plan; marking a task done in the hub completes it in the farm.
- Filament: when the farm is connected its Spoolman is the filament library. `POST /api/actions/spools-migrate-to-farm`
  copies the hub's own Spoolman into it (`docs/mobile-api.md`, One spool library).

A feature the connected engine does not have yet is hidden rather than failing; `GET /api/mobile/v1/me` lists the
farm's capabilities.

## Spools

Filament > Spools is the farm's own table of the filament library, whichever one is in use (Spoolman or the engine's own).

- **Weigh** takes the weight with the reel on: what is left is that weight less the empty reel's, which is kept on the spool.
- **Refill** puts new filament on the reel you have. The spool keeps its number, so its label stays good.
- **Export** writes a CSV file and **Import** reads one, from here or from another program that names its columns alike. The rows
  are shown before anything is added, and a row that can't be read says why.
- **What a print used** is taken off the spool in the printer's slot, however the print was started: from the queue, from a slicer,
  through Bambu's cloud, or again on the printer's own screen. The printer says which slots it feeds from, and the spool set there when
  the print ends is the one that counts. For a print started on a Prusa itself the farm reads the file on its USB stick when the print
  is over. A print from a slot without a spool makes an alert (`docs/alerts.md`). While Spoolman is away, what prints used is kept and taken off once it is back.
- **Say where it is loaded** links a spool to a printer's slot, and takes it out of the slot it was in: a spool is in one place only. Its
  storage location stays, so it says where the spool goes back to.
- **Archive** takes a spool out of the lists; it can be put back from the Archive view. **Delete** can't be undone.
- **Prices** sets one price for each maker and material. Prints that are already counted keep the cost they had.
- **Same material** holds the material names that count as another when a job looks for its filament. It is the engine's
  `material_groups` setting, so the queue and the hub use it as well.

## Filaments: printer screens and the slicer

Filament > Filaments keeps each filament once: its maker, name, material and the print settings that differ from
OrcaSlicer's own for that material, with a tab per kind of printer for what is different there. When one is added or changed:

- **Bambu Lab printer screens.** The farm puts one profile per kind of Bambu printer in the Bambu account it is signed in to
  (Settings, Accounts and model sites). Printers fetch their owner's filaments from there; nothing can put one on a printer over the network.
  Pressing **Refresh** in the filament list on the printer's screen fetches them at once. What Bambu Lab refuses is said on
  the page and tried again every ten minutes. Profiles somebody made in Bambu Studio are never changed or removed; one of the
  same name stays, and the hub's filament takes over its id.
- **OpenPrintHQ for the desktop** gets them as system filaments of a vendor of their own (`docs/desktop-app.md`). A filament can
  build on a maker's profile the slicer already has (`base`, such as `SUNLU PLA+`) to be put on printer screens: the slicer's list
  then still shows it once, under the slicer's own name.

Both use the same filament id, so a slot set to the filament on a printer's screen is that filament in the slicer. A printer
OrcaSlicer has no profiles for (the P3C) still gets the filament on its screen.

Import reads what makers publish, in the browser: profiles of Bambu Studio, OrcaSlicer and the slicers made from it (`.json`,
`.bbsflmt`, `.orca_filament`, `.zip`), projects (`.3mf`), PrusaSlicer (`.ini`, a preset or a bundle), Cura (`.xml.fdm_material`),
OpenPrintTag (`.yaml`) and the numbers in a data sheet's text (`.pdf`). Find online searches three collections that anyone may
use (MIT): Polymaker's and colorFabb's own profiles and the OpenPrintTag database. The farm asks GitHub for them only when
someone searches.

Everyone on the farm sees the page; adding, changing and deleting needs the permission Print farm: Control.

## Moving from another farm

Earlier versions could also run on another farm app. This version starts only on the farm. An installation
set up with another farm stops at startup with "no longer supports" and changes nothing, so the previous version
keeps working until you are ready to move.

To move:

1. Keep the hub on its current version. Install the farm and add your printers to it, using the same printer
   names the hub's printer profiles use (Slicing, Printer profiles, "Printer name on the farm").
2. Let the old farm finish what is printing and empty its queue. Jobs still waiting there when you move are closed in
   the hub ("The print farm was changed: send it again") and have to be sent again.
3. Back up the hub's database.
4. Set `HUB_FARM_MOVE=openprinthq` for the hub (web and worker), upgrade it, and start it. At that start the hub:
   - records the farm as the installation's farm;
   - keeps the old farm's job and print history, with its ids prefixed `old:` so they never match the new farm's;
   - clears the links to the old farm's files and maintenance items, and its stored connection.
5. Connect the farm and run "Set up connected apps" (Connecting it, above). Print files are uploaded to it
   again when they are next needed.
6. Maintenance: the hub's plans stay, now hub-only. Recreate the maintenance items in the farm; each one shows
   up in the hub as a linked plan at the next sync, and you can remove the hub-only copy it replaces.
7. Remove `HUB_FARM_MOVE` when the hub has started once. Leaving it set does nothing further.

To undo before step 5, restore the backup from step 3 and go back to the previous version.

## Sensors

A door, a temperature or a dry box's humidity belongs to a printer or a place, under Settings, Sensors. An alert colors it, can
send a notification, and can hold a printer's jobs until it is over. A sensor reads one of three things, set up under Connections:

- **Home Assistant**, with its address and a long-lived access token.
- **An ESPHome device**, asked directly without Home Assistant. Add it with its address and, when its ESPHome configuration has
  one under `api:`, its encryption key. The farm keeps the device only once it answered. It reads the device's numbers and on/off
  sensors and never switches anything. A name such as `drybox.local` works only where the farm's machine can find it; an IP
  address always does.
- **A topic on your MQTT broker**.

A sensor that can't be read says so and never alerts or holds a job.

## Discord

A bot answers on Discord what prints, what waits, what failed and which printers have alarms, and sends a picture from a printer's
camera: `picture`, `snapshot of X1C-1` or `show me X1C-1`. An owner sets it up under Settings, Alerts, Discord bot, where the steps for
making the bot on Discord are. It answers only in the channels named there and only people an owner gave a code. Each may look, or
look and control: pause, resume, cancel (after confirming) and queue a file. Whoever controls the farm this way isn't limited to
some printers. What the bot understands: the engine's `docs/chat-agent.md`.

Pictures come from the printer's own camera. A printer without one uses the first camera added on its page.
A picture in a channel can be seen by everyone in it.

## What each person may do on the farm

Three steps, on the People page under Print farm:

| Permission | What it allows |
|---|---|
| Watch (`view`, everyone on the team) | Printers, cameras, the queue, files, spools, projects and history. Nothing changes. |
| Queue (`farm_queue`) | Send work: upload files, slice, add jobs, order the queue, release and cancel jobs that haven't started, map a job's filament, projects. |
| Control (`farm_control`) | The printers: pause, resume, stop, temperatures, moves, G-code, light and power, Set ready and plate checks, filament slots, maintenance, alarms, deleting files, and the farm's own settings. |

A Viewer watches. Members and Admins have all three. Someone can have Queue without Control, to send jobs without
touching a printer. Spools can also be changed with "Adjust stock" (`inventory`). Adding, changing and removing
printers, the farm engine's accounts, sign-ins, keys, backups and updates are for owners only.

People, invites and API keys from before December 2026 have one permission, `farm`; it means Queue and Control, and
they keep what they had.

A control someone has no right to isn't shown. One that can't work right now, because the printer is offline, nothing
prints or a print runs, stays in its place, gray, and says why.

Which printers someone uses is chosen beside it, in the Printers column on People: all of them, or a chosen list.
**Someone new has none until an owner picks some.** Until then the column says None yet, every farm page tells them
why it is empty, and Queue and Control wait, whatever their role says. Owners always have every printer. Someone
limited to some printers sees and changes only those printers' jobs, plate checks, alarms and maintenance.

The hub sends the farm what each person may do together with their printers (`services/printer_access.py`), right after
a change and again every 15 minutes, and the farm checks it on every request, whatever it came through
(`farm/docs/single-tenant.md`). Until a farm says it has taken the permissions the hub sends them again every 5 minutes.
The shared OrcaSlicer desktop sends with one key whoever is at it, so only people with Queue can open it.

## One print queue

The queue is the farm's page (`/app/queue`). The hub's own `/farm?view=queue` opens it, and only shows its short list on an
install without the farm's pages.

- **The plate.** After a print the next job on that printer waits until the plate is marked as cleared. Queue settings has the
  switch, "Wait for a cleared plate". It is on for a new installation; one that had printers before keeps what it had, which is off
  unless someone turned it on.
- **The right printer.** A job starts only on a printer its file was sliced for. The farm says so when a job is queued, moved or
  about to start.
- **The order.** What prints is on top, then what waits, higher priorities first. A job moved among jobs of another priority takes
  theirs. Print puts a waiting job first. The jobs that ended are at the bottom until someone presses Clear finished.
- **Several plates.** The hub sends a file with several plates as one job for each plate: Print on a model, orders, stock and quotes.

## Used-up spools

On the Filament page, "Archive a spool by itself when this much or less is left" puts used-up spools in the archive. It is off
until someone turns it on, and starts at 5 g. The hub looks when it reads the spools. These stay: a spool loaded in a printer, a
sealed one, one without a full weight (what is left isn't known then), and one that someone took back out of the archive, until
it was filled. Settings `spool_archive` and `spool_archive_g` of `/api/farm/settings`; code: `services/filament_stock.py`.
