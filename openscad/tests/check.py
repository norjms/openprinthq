"""What the built image does, against a running container: python3 openscad/tests/check.py http://localhost:8000
Run the container with OPENSCAD_SECONDS=8, so that a script that never ends doesn't take three minutes."""
import json
import struct
import sys
import urllib.error
import urllib.request

URL = sys.argv[1]
PLATE = 'include <BOSL2/std.scad>\nuse <part.scad>\nw = 10;\nname = "x";\ncuboid([w, 20, 10], rounding=2, $fn=16);\npart(name);\n'
PART = 'module part(t) { translate([0, 0, 5]) linear_extrude(3) text(t, size = 6); }\n'


def ask(main, values=None, *others):
    files = [{"name": "main.scad", "text": main}, *({"name": n, "text": t} for n, t in others)]
    r = urllib.request.Request(URL, json.dumps({"files": files, "values": values or {}}).encode(), {"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(r, timeout=60) as a:
            return a.status, a.read()
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read())


def size(stl, axis):
    at = [struct.unpack_from("<f", stl, 84 + 50 * i + 12 + 12 * v + 4 * axis)[0] for i in range((len(stl) - 84) // 50) for v in range(3)]
    return round(max(at) - min(at), 1)


with urllib.request.urlopen(URL, timeout=10) as a:
    print("OpenSCAD", json.load(a)["version"])
status, stl = ask(PLATE, {"w": 45, "name": 'Zo\u00eb'}, ("part.scad", PART))
assert status == 200 and size(stl, 0) == 45 and size(stl, 2) > 10, (status, stl[:300])
assert ask("cube([1, 2, 3]")[0] == 422 and "line" in ask("cube([1, 2, 3]")[1]["details"]
assert "flat" in ask("square(5);")[1]["message"]
status, said = ask("module m(n) { if (n > 0) minkowski() { sphere(5, $fn = 90); m(n - 1); } else cube(3); } m(9);")
assert status == 422 and "took longer" in said["message"], said
# A value can't add to the script, and a name can't leave the folder.
status, stl = ask('t = "a"; cube([len(t), 1, 1]);', {"t": 'a"; cube(50); x="'})
assert status == 200 and size(stl, 0) == 17, status
assert ask("cube(w);", {"w=1;cube(9);w": 1})[0] == 400 and ask("cube(1);", {"w": {"a": 1}})[0] == 400
assert ask("cube(1);", None, ("../part.scad", PART))[0] == 400
# The letters a font lacks. OpenSCAD draws a box for them.
r = urllib.request.Request(URL.rstrip("/") + "/letters", json.dumps({"text": "Zo\u00eb \u6f22 \U0001f600", "fonts": ["", "DejaVu Sans"]}).encode())
with urllib.request.urlopen(r, timeout=60) as a:
    said = json.load(a)["fonts"]
assert said[0] == {"font": "Liberation Sans", "missing": "\u6f22\U0001f600"} and said[1]["font"] == "DejaVu Sans" and "\u6f22" in said[1]["missing"], said
print("all good")
