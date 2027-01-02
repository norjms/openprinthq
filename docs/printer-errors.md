# Printer errors in plain words

Every printer says what is wrong in its own way: Bambu Lab sends codes such as `0702200000020025`, Klipper a sentence
from its source, the Snapmaker U1 and Creality a code and a message in JSON, Elegoo and Anycubic numbers. OpenPrintHQ
turns all of them into a title, what it means and what to do:

> **AMS C slot 1 feed resistance is too high**
> Please reduce the feed resistance, decrease the rotation resistance of the spool, and avoid having the filament tube
> too long and excessively bent.
> Code 0702-2000-0002-0025

The same words show on the Farm page, the farm's printer pages, the alerts, the maintenance tasks and the phone app.
The code is small, for looking it up. A code nobody has described yet uses the printer's own words when it sent any,
and otherwise reads "Unknown error (code 0C00-0100-0002-0099)".

## What a printer shows

`backend/app/services/printer_status.py` goes by the farm's alarm feed: what each printer is reporting at this moment.
A printer can keep its last code for weeks; once it stops reporting it, the hub stops showing it.

- A paused print goes on with the step its printer has for the error (`services/paused.py`, `GET .../paused` and `POST .../go-on`
  under `/api/farm/printers/{name}`). A Bambu Lab printer names the buttons its own window would show, and each has its own
  command, as in OrcaSlicer's error window; without such an error it is a plain resume. The error that was tried again keeps its
  alert, so it shows at once if it comes back.
- A paused printer shows whatever it reports, a failed or idle one what is serious, and a printing one only what is
  fatal. When there are several, the newest one that is not only a warning comes first. The others are listed under it.
- Codes that Bambu lists without any text are internal. Bambu Studio does not show them, and neither does the hub, with one
  exception: when a print fails and the printer shows nothing else, the farm raises an alert that says so and names the code
  (`unexplained`). It does not call the code the reason: a printer can show one for weeks, through prints that go well.
- A print that the queue sent and the printer has not started after 90 seconds is an alert (`print_not_started`) until the
  printer starts one.
- "The printer refused a command" (Bambu's `0500-0500-0001-0007`) counts once the printer has reported it for 30 seconds, or again
  within five minutes: it is about one command, and the printer takes it back with the next one that passes. Every other error
  counts at once.
- An error someone hid, and a maintenance reminder, is not an error.

## The tables

In the hub's own database, shared by every team:

| Table | What it holds |
|---|---|
| `printer_error_text` | One row per error: `source` (which list), `model` (when a model has its own wording), `match` (`code`, or `text` for a message, with `*` for what varies), `code`, `title`, `detail`, `action`, `choices` (what the printer's own window offers), `severity`, `internal`, `origin` (`seed`, `bambu` or `team`) |
| `printer_error_unknown` | Codes that have no row yet: source, code, model, what came with it, how often and when it was seen |
| `printer_error_seed` | Which version of each list is loaded |

They are filled from `backend/app/data/printer_errors/*.tsv` when the hub starts. A list is loaded again only when its
file changed, which replaces the shipped rows and keeps the ones with origin `team`: that is where wording of your own
goes. There is no page for it yet. For example, in the hub's database:

```sql
INSERT INTO printer_error_text (source, model, lang, "match", code, title, action, internal, origin, updated_at)
VALUES ('klipper', '', 'en', 'text', 'filament cutter jammed', 'The filament cutter is stuck', 'Open the toolhead and free the blade.', false, 'team', now());
```

It shows within five minutes. Once a day the hub also reads Bambu's published list (`e.bambulab.com`, by the language
and the first three characters of a serial number, which name the model), so a new model's codes have words before the
next version. Those rows have origin `bambu`.

## Where the words come from

| List | Printers | What it covers |
|---|---|---|
| `bambu` | Bambu Lab | Bambu's own public list, the one OrcaSlicer's `resources/hms` is filled from, and the choices the printer's window offers. OrcaSlicer has no error list for any other brand |
| `openprinthq` | Bambu Lab | Looked in before `bambu`, in our own words: codes whose own text only sends people to Bambu's apps. A row the team wrote for `bambu` still comes first |
| `prusa` | Prusa (PrusaLink), MMU | The numbers Prusa printers show, in our own words |
| `klipper` | Voron, Qidi, Sovol, Elegoo Neptune, Snapmaker U1, Creality and everything else on Klipper | The messages in Klipper's source |
| `creality` | Creality K1, K2, Hi, Ender-3 V3 | The `key` codes of Creality's Klipper |
| `snapmaker_u1` | Snapmaker U1 | The exception codes of its firmware and wiki.snapmaker.com |
| `flashforge` | FlashForge | wiki.flashforge.com |
| `anycubic` | Anycubic | wiki.anycubic.com |
| `elegoo`, `elegoo_cc2` | Elegoo resin and Centauri Carbon (SDCP), Centauri Carbon 2 | The SDCP protocol documents and wiki.elegoo.com |
| `duet` | RepRapFirmware (Duet) | Its messages |
| `marlin` | OctoPrint, MKS and other Marlin boards | Marlin's messages |
| `common` | Any | What the farm can tell when a printer gives no reason |

Prusa's MK4, MK4S, XL, MINI and CORE One say over the network only that they need attention or stopped with an error,
not why. The hub says that, and to look at the printer's screen. FlashForge printers on the older protocol, and
OctoPrint without a message, are the same.

## Changing the lists

`bambu.tsv` is generated. Run this again when Bambu adds printers or codes:

```sh
python3 tools/build_printer_errors.py
```

The other files are written by hand, in our own words: don't copy text from another project's list into them. Columns are `match`, `code`, `severity`, `title`, `detail` and `action`, separated
by tabs. In a `text` row, `*` in `code` stands for what varies and `{1}`, `{2}` in the words repeat it, so
`heater * not heating at expected rate` can say which heater. `backend/tests/test_error_texts.py` checks every row.

To see what your printers sent that has no words yet:

```sql
SELECT source, model, code, text, seen, last_seen FROM printer_error_unknown ORDER BY seen DESC;
```
