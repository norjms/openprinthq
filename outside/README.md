# Other people's images, brought up to date

The database, the store's database, Spoolman, the directory of people and the program that copies the model files come as finished
images from their makers. Those are
built once for each release, so flaws found later in the system's packages, or in the Go that a helper program was compiled
with, stay in them until the next one. The images here are those same images at the same versions, with these things changed:

- **The system's updates**, from the same Alpine, Debian or Ubuntu release that the image has already.
- **gosu**, the small program that three of them use at start to stop being root, compiled from its own source
  (`gosu/go.mod` names the commit) with the current Go.
- **Python**, in Spoolman's: the newest 3.14, from Python's own image.
- **restic**, one Go program, compiled from the source of the same version (`restic/go.mod`) with the current Go and network
  libraries.

The program itself (PostgreSQL, MariaDB, Spoolman, LLDAP) is the file its makers published. Data, settings and start
scripts are the same, so either image can take the other's place on the same volume.

| Folder | Built on | Their license |
|---|---|---|
| `postgres/` | [postgres](https://hub.docker.com/_/postgres), Alpine | PostgreSQL License |
| `mariadb/` | [mariadb](https://hub.docker.com/_/mariadb) | GPL-2.0 |
| `spoolman/` | [Spoolman](https://github.com/Donkie/Spoolman) | MIT |
| `lldap/` | [LLDAP](https://github.com/lldap/lldap), Alpine, rootless | GPL-3.0 |
| `restic/` | [restic](https://github.com/restic/restic), Alpine | BSD-2-Clause |

None is made or endorsed by those projects. gosu is under the Apache License 2.0.

## Raise something

- **The system's updates:** the date in the folder's `OS_UPDATES`.
- **Go:** the `golang` image in the four Dockerfiles and `go` in `gosu/go.mod` and `restic/go.mod`.
- **Python:** the `python` image and `PYTHON_VERSION` in `spoolman/Dockerfile`, within the same 3.x as Spoolman's own.
- **A release:** its image in the Dockerfile, and its version in `upstream.env`, which is the image's tag. A PostgreSQL of another major
  version needs its data converted first, so it is never only a change here.

The release pipeline builds an image when anything in its folder changes, scans it, and pins it in the installer like every
other part. When the makers' own image has every fix again, the installer can go back to it.

## Try it

```
docker build -t ophq-postgres -f outside/postgres/Dockerfile outside && outside/test/smoke.sh postgres ophq-postgres
```

The test of the two databases and of Spoolman starts the makers' own image first and writes something, then starts this one on the same
volume and reads it back. restic's also reads with the makers' image what this one wrote, so going back is possible.
