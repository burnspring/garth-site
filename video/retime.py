"""Make room in a take for narration lines that grew, without filming again.

    python3 -I retime.py 02=8.28 03=9.58     # scene id = the line's old length, s

Each listed scene is lengthened by how much longer audio/<id>.pcm is now
than the old length given: its last frame holds for the extra time, and
every later frame and scene moves back by it. A line that got shorter
leaves its scene alone, so nothing filmed is cut. Then `build.sh record`.

Run from video/. Writes web/manifest.json in place (keep a copy).
"""

import json
import os
import sys

m = json.load(open("web/manifest.json"))
old = dict((a.split("=")[0], float(a.split("=")[1])) for a in sys.argv[1:])
for sid, was in old.items():
    now = os.path.getsize(f"audio/{sid}.pcm") / 32000
    grow = now - was
    if grow <= 0:
        print(f"{sid}: {was:.2f}s -> {now:.2f}s, scene kept as it was")
        continue
    i = next(k for k, s in enumerate(m["scenes"]) if s["id"] == sid)
    end = m["scenes"][i + 1]["start"] if i + 1 < len(m["scenes"]) else m["total"]
    for f in m["frames"]:
        if f["t"] >= end:
            f["t"] += grow
    for s in m["scenes"][i + 1:]:
        s["start"] += grow
    m["total"] += grow
    print(f"{sid}: {was:.2f}s -> {now:.2f}s, scene {grow:+.2f}s")
json.dump(m, open("web/manifest.json", "w"))
print(f"total {m['total']:.1f}s")
