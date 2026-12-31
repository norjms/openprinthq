# OpenPrintHQ farm

The print farm part of [OpenPrintHQ](https://github.com/norjms/openprinthq): run single-tenant, in OpenPrintHQ's
look, and served under the hub's own name at `/apps/farm`. The OpenPrintHQ installer sets it up when you choose "Install it for me" for the
print farm.

- Single-tenant only: one engine and one Spoolman, started by the installer, and no Docker socket
  ([docs/single-tenant.md](docs/single-tenant.md)).
- Sign-in is through forward-auth in the farm's router, against the sign-in the OpenPrintHQ installer runs.
- Images: `ghcr.io/norjms/openprinthq-farm-{web,control-plane,router,slicer}`, built for amd64 and arm64 from
  their folders (`web`, `control-plane`, `infra/router`, `slicer`) and published by the maintainer; the web image is built
  with `BASE_PATH=/apps/farm`, and the router serves that path (`OPHQ_BASE_PATH`), sending the API to the
  control-plane without it. The slicer is OrcaSlicer from the release named in `slicer/orcaslicer.env`, of the OpenPrintHQ fork, `norjms/OrcaSlicer`.
  Running the images by hand, open `http://<host>:8088/apps/farm/`.
- The farm is developed here, in `farm/` of `norjms/openprinthq`. It had its own repository,
  `norjms/openprinthq-farm` (archived in November 2026, its history kept here), which began as a fork of the
  earlier standalone OpenPrintHQ, now `norjms/openprinthq-classic` (retired and archived).

## Parts

| Part | What it is | Folder |
|---|---|---|
| Web app | SvelteKit (adapter-node), the farm's pages | `web/` |
| Control-plane | Fastify and PostgreSQL: accounts, rights, keys, cameras, the gateway to the engine | `control-plane/` |
| Router | nginx, in front of both | `infra/router/` |
| Slicing service | OrcaSlicer without its window, behind a small API | `slicer/` |
| Print engine | A fork of Bambuddy, in its own repository, `norjms/openprinthq-engine` | |

The engine drives Bambu Lab printers, printers that run Klipper (Voron, RatRig, Snapmaker U1, many Creality models), and
printers with PrusaLink. [Add your first printer](../docs/guide-add-printer.md) says what each kind needs.

## Running it

The OpenPrintHQ installer runs the farm for you ([Install OpenPrintHQ](../docs/guide-install.md)). To run it by hand, with your
own reverse proxy and sign-in service, see [Install by hand](../docs/install-by-hand.md) and
[docs/single-tenant.md](docs/single-tenant.md), which use `docker-compose.single.yml`.

## Developing it

```sh
cd farm/web && npm install && npm run dev                  # http://localhost:5173
cd farm/control-plane && npm install && npm run dev        # http://localhost:8080, reads ../.env
```

[CONTRIBUTING.md](CONTRIBUTING.md) has the rest. Report problems in the
[issue tracker](https://github.com/norjms/openprinthq/issues).

## License

GNU Affero General Public License, version 3 (`LICENSE`). Whoever offers a modified version over a network must offer its users
the source; the farm's Legal page says where it is. `NOTICE` names the projects the farm builds on, Bambuddy first.
