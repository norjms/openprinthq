# Desktop apps

The OpenPrintHQ installer can run slicers and design apps as desktops in a browser tab: OrcaSlicer, Bambu Studio
and more, each at `/apps/<id>` of the hub's name, behind the hub's sign-in. The installer tells the hub which it
runs, and the hub needs no code of its own for a new app.

## What the hub is told

`PUT /api/apps/v1`, with the installer's key (the hub owner, or the settings permission in the installation's first
team, as for the crafts):

```json
{"apps": [{"id": "bambustudio", "title": "Bambu Studio", "craft": "3d_printing", "path": "/apps/bambustudio",
           "experimental": false, "shared": true}]}
```

Each `id` is lower-case letters and digits, named once; `craft` is one of the crafts (`docs/crafts.md`); `path` is
`/apps/<id>`. `shared` says that everyone uses one desktop of the app; false, that each person has their own; left out, not known.
A list that does not check out is refused whole (422). The list replaces the one before.
`GET /api/apps/v1` returns the apps, each with `craft_on`, to anyone signed in.

## Where they show

Each app is an item in its craft's sidebar group (`GET /api/nav/v1`, `docs/nav-api.md`), after the group's own
items: a 3D printing app in the Print group, another craft's in that craft's group, so only while the craft is on.
The item opens the hub's page for the app, `/open/<id>`: the hub's sidebar and header stay, and the app's desktop
(`/apps/<id>/`, the item's `frame`) is shown below a bar with its name and Pop out (a window of its own, moved there
until it closes), Open in a new tab, and Full screen (Escape leaves it). Its height can be dragged and is kept for
each app in that browser. `"experimental": true` marks an app the installer still calls experimental, and with `"shared": true` the page says that whoever opens it sees
the same screen and moves the same mouse as the others in it. A file the
farm sends to OrcaSlicer opens this page with `?sent=<file name>`, which it names while the desktop opens it.
A tab left in the background lets go of the desktop after 30 seconds and connects again when it is in front,
so the installer can park the desktop while nobody looks at it (its app paused as it is, its memory free for
the rest of the machine) and wake it when someone does.

## Who may open them

The hub's owners always may. Anyone else may when they are in the app's group in the hub's user directory,
`<id>-users`, which the owner turns on or off per person on People (`GET /api/platform/apps`,
`PUT /api/platform/users/{id}/apps/{app}`, each change logged). OrcaSlicer keeps its own switch and endpoints.

## Files

Each desktop has a file panel (the sidebar of the desktop's page, or files dropped onto it) that moves files
between the computer someone is using and the desktop's `Files` folder. What it may do is the owner's choice, kept
by the hub: Settings, This installation, "Files in the desktop apps".

`GET /api/apps/v1/files` returns it to anyone signed in, and `PUT /api/apps/v1/files` changes it, with the same
permission as the apps:

```json
{"files": "both"}
```

`files` is `both` (upload and download), `download`, `upload` or `off`, or `null` until someone chooses, when the
desktops keep what they were started with. The answer also carries `env`, the desktop image's settings that choice
means, for whoever runs the desktops:

| Choice | `SELKIES_FILE_TRANSFERS` | `SELKIES_UI_SIDEBAR_SHOW_FILES` |
|---|---|---|
| `both` | `upload,download` | `true` |
| `download` | `download` | `true` |
| `upload` | `upload` | `true` |
| `off` | (empty) | `false` |

Set both whatever the choice: with `HARDEN_DESKTOP=true`, the image turns file transfers off unless
`SELKIES_FILE_TRANSFERS` is set. The OpenPrintHQ installer asks this when it installs the desktops, tells the hub
its answer, and from then on reads the hub's choice every minute and sets the desktops to match. A change takes a
few minutes to apply, and Settings says so: the shared desktops are started again with it (anyone working in one
should save first), and each person's desktop takes it at its next start. Running the desktops by hand, set the
two values yourself.
