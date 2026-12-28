# OpenSCAD for adjustable models

A `.scad` file on a model's Files tab in the hub can be adjusted: change its sizes, texts and choices, see it in 3D, and
save the result as an STL. The hub reads what a script offers (`backend/app/services/scad.py`); this image makes the model.

`server.py` is one HTTP route around [OpenSCAD](https://openscad.org) (GPL-2.0-or-later, Debian's package), which runs as
a program of its own for each request: as nobody, with an empty environment, in its own folder, for at most
`OPENSCAD_SECONDS` (180) with at most 3 GB of memory, two at a time (`OPENSCAD_AT_ONCE`). The
[BOSL2](https://github.com/BelfrySCAD/BOSL2) (BSD-2-Clause) and [MCAD](https://github.com/openscad/MCAD) (LGPL-2.1)
libraries are there for scripts that use them.

It has no sign-in and keeps nothing: only the hub talks to it, on the installation's own network (`HUB_OPENSCAD_URL`).
Never publish its port.

```sh
docker build -t ophq-openscad openscad
docker run -d --name ophq-openscad -p 127.0.0.1:8000:8000 -e OPENSCAD_SECONDS=8 ophq-openscad
python3 openscad/tests/check.py http://127.0.0.1:8000
```
