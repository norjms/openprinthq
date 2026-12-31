# Slicing in the farm

The **Slice** dialog (`web/src/lib/components/SliceDialog.svelte`, choices in `web/src/lib/slice.js`)
slices a library file with the engine's OrcaSlicer for one of the farm's printers.

## What the dialog offers

- **Printer**: the farm's own printers only, from the control-plane's `GET /api/slicer/printers`. Each comes with the
  OrcaSlicer printer it is (`inherits`, for example `Bambu Lab H2D 0.4 nozzle`, from `orcaPrinterPreset` in
  `control-plane/src/orcaslicer.js`) and the name of the person's own printer for it in OrcaSlicer
  (`<printer name> - OpenPrintHQ Farm`, the printer the OrcaSlicer desktop gets for each farm printer). A farm printer
  the farm can't slice for is listed under the choice with the reason (`whyNoPreset`: no model set, a Voron without its
  bed size, a maker whose presets the slicing service doesn't have, or a model OrcaSlicer has no profile for, the P3C
  today). The printer's reported nozzle moves
  it to OrcaSlicer's printer for that nozzle when OrcaSlicer has one.
- **Printer profile** (shown when there is more than one): the person's own printer for that farm printer first,
  then their other printers saved from the same OrcaSlicer printer, then OrcaSlicer's own.
- **Process**: only the processes for that printer: OrcaSlicer's own that name it (`compatible_printers`, worked
  out by the slicing service, conditions included), and the person's own that do or were saved from one that does.
- **Build plate on the printer** (Bambu Lab only, whose presets set the bed temperature by plate): the plate the farm
  knows is on the printer, else the one in the project file, else textured PEI. Sent as `bed_type`. Without one the
  engine picks it (`_bed_type_for` in its `library.py`): a project keeps its own, a plain model gets textured PEI on a
  Bambu Lab printer, and any other maker's printer the default OrcaSlicer itself takes. The slicer's command line would
  take the cool plate: 35 °C for PLA on a Prusa.
- **Filaments**: one row per filament the chosen plate uses (`GET /library/files/{id}/filament-requirements`). Each
  row maps the plate's filament to a filament loaded in the printer (AMS, AMS HT, rack, external spool, from the
  engine's `/slicer/loaded-spools`), defaulting to the same material and the nearest color. The filament preset
  follows from the slot (the preset the slot is set to, else the closest fitting one) and can be changed. A printer
  that reports no loaded filament gets a filament preset per row instead.

Slice & queue adds the sliced file to the queue for the printer it was sliced for.

The dialog is a component of its own: other pages give it a library file (`file`) and hear the result through
`ondone({ libraryFileId, libraryFileIds, printerId, queued })`. The Projects page re-slices a whole project with it:
`allPlates` slices every plate into its own file, `beforeSlice(printer)` runs once first and returns fields for the
slice request (the project's new version as `output_folder_id`), and `extraBody` adds fields to every request
(`fit_to_bed`). See [projects.md](projects.md).

## The person's own presets: Orca Cloud

OrcaSlicer 2.4 and later keep a person's own printers, processes and filaments in their Orca Cloud account
(orcaslicer.com). The OrcaSlicer desktop syncs with it. The engine signs in to the same account from
**Settings, Orca Cloud account**: Orca Cloud pairs the farm by a short code the person approves on Orca Cloud's own
page (OAuth device sign-in), so the farm never sees the password. Once signed in, the Slice dialog lists the same
printers and presets as the desktop.

## The slicing service

`farm/slicer` builds `openprinthq-farm-slicer`: OrcaSlicer (the release in `slicer/orcaslicer.env`) behind
maziggy/orca-slicer-api, built from the `bambuddy/profile-resolver` branch the engine is written against
(`ORCA_SLICER_API_COMMIT`). That API lists OrcaSlicer's own presets (`GET /profiles/bundled`), flattens a preset's
`inherits:` chain before slicing, and takes one filament per plate filament.

The farm's own changes ride on top as patches (`slicer/patches/`, applied at build):

- `0001-multi-vendor-bundled-profiles.patch`: vendors beside Bambu Lab. `BUNDLED_PROFILES_PATH` is the primary
  vendor (Bambu Lab); `BUNDLED_PROFILES_VENDORS` (default `Prusa,Snapmaker,Voron`, or `*` for every vendor) names
  the others. Each is listed and resolved against its own presets, and presets that name their printers by
  `compatible_printers_condition` (most vendors besides Bambu Lab) get their printers worked out from the condition.
  Every vendor costs listing time and size (all of them come to some 16 MB), so the default keeps to the vendors of
  the printers the farm supports.

- `0002-arrange-flat-turns.patch`: `allowRotations` and `alignToYAxis` fields, passed to OrcaSlicer as
  `--allow-rotations` and `--align-to-y-axis=0|1`. Both turn objects only about the vertical axis; the engine's
  `fit_to_bed` uses them to fit a project onto a smaller bed without tipping a model (see projects.md).

## The hub's slicer service

The same image holds a second service, `farm/slicer/hub`, which the installer runs in a container of its own beside the
hub (`HUB_SLICER_URL`). The hub uses it for its Slicing page, a model's Slice button and instant quotes. It lists every
maker's printers and presets, slices with the hub's settings, and answers with grams, times and pictures of the plates.

    docker run -d --name hub-slicer -e SLICER_TOKEN=... ghcr.io/norjms/openprinthq-farm-slicer \
      /opt/venv/bin/uvicorn hub.main:app --app-dir /srv --host 0.0.0.0 --port 8090

| Variable | Default | Meaning |
|---|---|---|
| `SLICER_TOKEN` | empty | What the hub sends (`HUB_SLICER_TOKEN`). Without it the service refuses everything but `/health`. |
| `SLICER_CONCURRENCY` | by the machine's size, 1 to 3 | Slices at the same time. |
| `SLICER_TIMEOUT` | `1800` | Seconds one slice may take. |
| `SLICER_KEEP_HOURS` | `48` | How long results stay in `/work`. |
