# Projects as work queues

A project collects what is sliced for one job (an order, an assembly, a production run) so it can be printed when
you are ready, as often as you need.

## From OrcaSlicer

The OpenPrintHQ add-on (0.16.0 and later) docks an **OpenPrintHQ** panel beside OrcaSlicer's 3D view:

- **Send goes to**: **Queue, held** (the job waits in the queue until someone releases it) or **Project only** (the
  plates are filed in the project and nothing is queued).
- **Project**: the project sends go into. With one picked, every send, held or Print, is kept as a version of it.

OrcaSlicer's buttons then do this:

- **Print** (and Print all): queued first in line on that printer, released. The farm starts it when the printer is
  ready.
- **Send** (and Send all): held in the queue, or filed in the project only, as the panel says.
- **Print all / Send all**: one job per plate. A Bambu printer gets the one sliced 3MF with a job per plate
  (`plate_id`); other printers get each plate's G-code as its own file.

Each send into a project uploads OrcaSlicer's project file (its models and settings, no G-code) beside the sliced
plates, in a version folder under the project's top folder (`v3 · 2026-12-20 15:30 UTC`). An unchanged project keeps
its version, so sending it twice does not make a second one; an edited one starts the next version. A version
deleted in the library is replaced by a new one on the next send. A plate already in the version is not uploaded
again, also after OrcaSlicer restarts (0.16.1); the add-on checks that the file is still in that version first.
Reopening a project in OrcaSlicer can rewrite its project file, which starts a new version.

## The Projects page

Each project lists its versions, newest first, with the project file and the sliced plates (the printer they were
sliced for, the print time). For a version:

- **Reslice for another printer**: the Slice dialog, slicing every plate into a new version for the printer you pick.
  Each model keeps its angle to the bed. The slice is tried as laid out (the slicer centres the layout on the new
  bed); if a model is then off the bed, it is tried again with the models moved on X and Y only; if that still does
  not fit, the models may also be turned flat on the bed, about the vertical axis. A model is never tipped, flipped or
  auto-oriented, so it needs the same supports. If it still does not fit, slicing stops and says so. The file's
  metadata records which step it took (`fit_to_bed`: `as_laid_out`, `moved`, `turned_flat`).
- **Open in OrcaSlicer**: sends the project file to the hub's OrcaSlicer desktop to work on.

A version made by a re-slice has no project file of its own; it uses the newest older one.

The Projects page has no queue buttons: queueing happens on the Queue page.

## The Queue page

- **Held**: held jobs, grouped by project, each with **Release** and **Remove** (and **Release all** for a project).
  Release first checks the printers (`GET /queue/{id}/preflight`). When none could take the job for a reason other
  than being busy or waiting for its plate to be cleared, it shows the reasons and offers **Release anyway**. A job
  whose filament falls short is offered the same way (`POST /queue/{id}/start?skip_filament_check=true`).
- **Queue a project**: pick the project, a version and its plates, then where they print: **a specific printer**
  (only printers of the model they were sliced for are listed), or **any compatible printer** (`target_model`: the
  farm starts each on the first printer of that model that is ready). Copies of each, and whether to hold them.
  Each plate is its own job in the project, so a project can be queued as many times as needed.

## API

- `POST /api/v1/projects/{id}/versions` `{ "label"? }` → `{ project_id, project_name, root_folder_id, folder_id,
  version, name, created_at }`. A `submit` key may call it.
- `GET /api/v1/projects/{id}/versions` → `{ project_id, root_folder_id, versions: [{ folder_id, name, version,
  is_version, created_at, files: [{ id, filename, sliced, is_project_file, sliced_for_model, print_time_seconds,
  fit_to_bed, ... }] }] }`. Folders linked to the project that are not versions come as entries with
  `is_version: false`.
- `POST /api/v1/library/files/{id}/slice` takes `fit_to_bed` (not with `auto_orient`) and `output_folder_id`.
- `POST /api/v1/queue/` takes `plate_id`, `project_id` and `manual_start` (held); queue items report `project_id`.
