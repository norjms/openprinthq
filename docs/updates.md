# Updates

Settings, Updates and backups chooses which versions of OpenPrintHQ this hub is offered and whether they are installed without
asking. The hub keeps the answers. It never updates itself and works the same without anyone to do it: the
OpenPrintHQ installer reads the answers with its key, does the work (norjms/openprinthq-installer,
`docs/release-trains.md`), and says how it stands. On a hub installed another way, the page says to update it where it
was installed.

## Trains

| Train | What it has |
|---|---|
| Stable | Versions that ran on Beta for a while first. Changes least often. A new hub is on it. |
| Beta | Each new version as soon as it is out. |
| Nightly | The newest work, made every night, and published only when every build and test passes. Nobody has used it yet. |

While nothing has been published on Stable at all, a hub whose owner has not chosen a train is offered Beta, so that it
gets updates and security fixes from the first day. Once Stable has a version, such a hub is on Stable. A train the
owner chose is never changed.

Changing the train installs nothing by itself. A version older than the hub's own is never installed, because the
database only migrates forward: on a train that is older, or that has no version yet, the hub stays as it is until
that train has something newer.

## Automatic updates

Off unless turned on. While off, a new version is one alert in the inbox (`update_ready`, `docs/alerts.md`) and an
Update now button. While on, it is installed in the early morning on the hub's clock (the time zone of the alert
rules), once no printer is printing and nobody has a desktop app open; otherwise it waits for the next morning and the
page says for what. Every update starts with a full backup and ends with a check of every part, and one that fails is
undone. Turning the switch off stops an update that has not replaced anything yet; one that has finishes, or goes
back, first.

Changing either, and pressing Check now or Update now, needs the hub owner, or the settings permission in the
installation's first team.

## `/api/updates/v1`

- `GET`: anyone signed in. `train`, `automatic`, `trains` (each with `id`, `label` and `summary`), `can_change`,
  `installer` (one that can update this hub has answered in the last 5 minutes), `requested` (`check` or `install`,
  pressed and not taken yet), `status` and `status_at`.
- `PUT` with `train` and/or `automatic`: saves them. A new train is checked at once.
- `POST /api/updates/v1/check` and `/install` (202): asks the installer to look for a new version, or to install the
  one that is ready. 409 when no installer answers. A press nobody takes within 15 minutes is dropped.

`status` is the installer's own words, shown as they are: the `running` release, each train's in `trains`, the one
`available`, when it last checked and will next, what an automatic update is `waiting` for, the `update` going on with
its six steps, and the `last` one's result.

## The installer's side

`GET /api/setup/v1/release` answers `{"train", "automatic", "timezone", "request": {"id", "kind"} | null}`.
`PUT /api/setup/v1/release` takes `{"status": {...}, "request_done": "<id>"}`, sent whenever something changes and at
least once a minute; `request_done` is the press it has acted on. Only the key made at setup may use them.
