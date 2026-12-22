"""Makes the small copies of the openly licensed models the demo shows (seed/open-models/*.stl) from the originals.
Sources, authors and licences: seed/open-models/ATTRIBUTION.md. Run with the originals' folder as the argument.
SPDX-License-Identifier: AGPL-3.0-or-later"""
import sys
from pathlib import Path

import fast_simplification
import trimesh

OUT = Path(__file__).resolve().parent.parent / "seed" / "open-models"
WANT = {"benchy": 24000, "benchy-1": 20000, "benchy-2": 16000, "voron-handle-a": 4400, "voron-handle-b": 4400, "voron-spool": 6000,
        "prusa-einsy-base": 9000, "prusa-einsy-doors": 5000, "prusa-einsy-hinges": 2500, "prusa-lcd-cover": 7000,
        "prusa-lcd-knob": 3000, "prusa-lcd-supports": 3000}
for name, faces in WANT.items():
    m = trimesh.load_mesh(Path(sys.argv[1]) / f"{name}.stl")
    if len(m.faces) > faces:
        v, f = fast_simplification.simplify(m.vertices, m.faces, 1 - faces / len(m.faces))
        m = trimesh.Trimesh(v, f)
    m.export(OUT / f"{name}.stl")
    print(name, len(m.faces), m.extents.round(1), "closed" if m.is_watertight else "open")
