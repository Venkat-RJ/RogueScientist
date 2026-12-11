#!/usr/bin/env python3
"""Put the picture of tools/chart-preview.tsx where its mark is in a capture of that preview.

    python3 tools/chart-preview-compose.py CAPTURE.png CAPTURE.txt PIXELS.rgba OUT.png

The capture is of a terminal that shows characters only, so the panel that needs real pixels was drawn as a field
of marks. This pastes the pixels over that field: what a terminal that shows pictures would have in that place.
The result is put together by this script. It is not a capture of such a terminal.
"""
import json, sys
from PIL import Image

CW, CH, MARK = 16, 32, "░"   # the size of a character in tools/render_png.py
png, txt, rgba, out = sys.argv[1:5]
meta = json.load(open(rgba + ".json"))
rows = open(txt, encoding="utf-8").read().split("\n")
hits = [(y, line.index(MARK)) for y, line in enumerate(rows) if MARK in line]
if not hits: sys.exit("no mark in the capture")
top, left = hits[0]
picture = Image.frombytes("RGBA", (meta["width"], meta["height"]), open(rgba, "rb").read()).convert("RGB")
if (meta["cols"] * CW, meta["rows"] * CH) != picture.size: picture = picture.resize((meta["cols"] * CW, meta["rows"] * CH), Image.LANCZOS)
screen = Image.open(png).convert("RGB")
screen.paste(picture, (left * CW, top * CH))
screen.save(out)
print(out, screen.size)
