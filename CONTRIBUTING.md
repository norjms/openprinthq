# Contributing to OpenPrintHQ

Thank you for helping. Bug reports, fixes and new integrations are all welcome.

## Before you start

- For anything larger than a small fix, open an issue first so we can agree on the approach.
- Security problems: do not open a public issue. See [SECURITY.md](SECURITY.md).
- Pull requests need the contributor license agreement in [CLA.md](CLA.md). The CLA bot asks you to sign it
  with a comment on your first pull request. You sign once.

## Run the hub locally

With Docker:

```sh
cp compose.example.yml compose.yml      # then make .env beside it, as docs/install-by-hand.md shows
docker compose up -d --build
docker compose logs web worker | grep -i "setup token"
```

Then open `http://localhost:8080/setup`.

For work on the web UI, run the backend as above and the frontend dev server, which proxies `/api` to port 8080:

```sh
cd frontend
npm install
npm run dev
```

## Run the tests

The backend tests use SQLite and need no other service. Python 3.12:

```sh
python -m venv .venv && . .venv/bin/activate
pip install -r backend/requirements.txt
cd backend && python -m pytest -q tests
```

The farm, Laser and the shared look have their own tests, run from the repository root with Node 22:

```sh
(cd ui && npm ci && npm test)                        # the shared look
(cd farm/web && npm ci && npm test)                  # the farm's web app
(cd farm/control-plane && npm install && npm test)   # the farm's control plane
(cd laser && npm ci && npm test)                     # OpenPrintHQ Laser
(cd farm/control-plane/orcaslicer-addon && python3 -I -m unittest discover -s tests)
```

The control plane's signing tests also want `OPHQ_AGENT_SRC` set to a copy of the connector agent, as CI fetches it
(see the `farm-control-plane` job).

CI (`.github/workflows/ci.yml`) runs on every pull request and every push to `main`:

| Job | What it checks |
|---|---|
| `backend` | The backend tests in the `python:3.12-slim` image (with `libxml2` and `libxslt1.1`) |
| `frontend` | `npm run build` in `frontend/` |
| `screens` | Every page of a throwaway hub at 1920 x 1080 and 1280 x 860, with Playwright (`frontend/tests`) |
| `ui` | `npm test` in `ui/` |
| `farm-web` | The farm web app's tests, and its build at the site root and under `/apps/farm` |
| `farm-control-plane` | A syntax check and the control plane's tests |
| `farm-orcaslicer-addon` | The OrcaSlicer add-on's tests |
| `farm-images` | Builds the farm's web, control-plane and router images (not pushed) |
| `laser` | Laser's tests, its build, and its image served under `/apps/laser` |
| `hub-image` | Builds the hub image from the repository root (not pushed) |
| `secrets` | A gitleaks scan of the tree and of the new commits |
| `provenance` | `python tools/check_provenance.py` on the new commits, and its tests in `tools/tests` |

`name-check` (`.github/workflows/name-check.yml`) fails where the product's old name is still written; run
`python3 tools/name_check.py` before you push.

Install the pre-commit hooks so secrets are caught before they reach a commit:

```sh
pip install pre-commit && pre-commit install
```

## Conventions

- **Layout.** HTTP routes in `backend/app/routers/`, logic in `backend/app/services/`, clients for other
  services in `backend/app/clients/`, model-site importers in `backend/app/sources/`, background jobs in
  `backend/app/tasks.py` (run by `app.worker`).
- **Settings** come only from `app.config.settings()`, never from `os.environ` in feature code. A new setting
  gets a neutral default (empty or off), a line in `docs/configuration.md`, and the feature says "not
  configured" rather than failing when it is empty.
- **Database changes** are forward-only. New tables come from the models; changes to existing tables are a new
  `(version, sql)` entry at the end of `MIGRATIONS` in `backend/app/db.py`. Never edit an old entry.
- **Style.** Python 3.12 with type hints (`str | None`), lines up to about 120 characters, docstrings that say
  what a function is for and why. A broad `except` is marked `# noqa: BLE001` and logs or explains itself.
- **Outbound requests** to addresses that come from users or other sites go through
  `services/safe_fetch.py`, which blocks private addresses and DNS rebinding.
- **Tests** for every change in behavior, in `backend/tests/`. Fake the other services; tests never reach the
  network.
- **Words.** Plain, short sentences in docs, UI text and messages.
- **US English in the UI.** Everything a person reads in the hub, the farm, Laser and the OrcaSlicer add-on is
  US English: color, gray, center, canceled, license, catalog, behavior, organize. Spell only the text that way:
  API fields, enum and status values, database values, CSS class names and keys keep their existing names (many
  stay `colour` or `cancelled`), so renaming them would break stored data and clients. A stored status shown as
  text goes through `statusText()` in `frontend/src/lib/statusText.js` or `farm/web/src/lib/statusText.js`.

## The user guide and the website

The chapters are `docs/guide.md` and `docs/guide-*.md`, with their pictures in `docs/guide/`. They are the only copy:
the hub shows them under Help, and [openprinthq.com/guide](https://openprinthq.com/guide/) is built from them. A change is
on the website a few minutes after it is merged, and in a hub with its next version. "Edit this page" on the website opens
the file on GitHub. The website itself is in `website/`; a new chapter gets its place in the menu in
`website/guide/astro.config.mjs`.

**Every change works out what the guide needs, in the same work.** If people can see it (a page, a button, a word on
screen, a setting, a step in installing or updating), the pull request also updates the chapter that tells about it, and
its picture when the screen looks different. When the guide needs nothing, the pull request says why. Pictures come from
the demo's example shop alone: `demo/tools/guide-pictures.mjs` takes them, and each CI run keeps them as `guide-pictures`. A new feature that
no chapter covers gets a chapter or a part of one, and its line in `docs/guide.md`. The same goes for what people see of
the installer, the engine, the phone app, the desktop apps and Link: their chapters are here too, so that change is a pull
request here, linked from the other one.

## Commits and pull requests

- One topic per pull request, with a clear description of what changes and why.
- Say what the change means for the user guide: the chapter it updates, or why it needs none (see above).
- Commit messages, pull request text, issues and comments are public. Never include internal host names or
  addresses, file share paths, credentials, tokens, keys, customer data or anything from a real deployment.
  Use `example.com`, `192.0.2.x` or similar placeholders.
- Never commit an env file or a filled-in `compose.yml`.

## License

OpenPrintHQ is licensed under the GNU AGPL-3.0. By contributing you agree to the terms in [CLA.md](CLA.md).
