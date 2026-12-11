#!/usr/bin/env python3
"""The character in square pixels for terminals that show no pictures, drawn by hand.

Shrinking assets/roguescientist-portrait.png to 12 by 16 pixels gives mud: its outlines and thin spikes are narrower than a
pixel. So the small character is drawn here, pixel by pixel, in the picture's colours. Each pixel is written as two
text cells side by side, which is what the welcome screen draws (src/ui/primitives.tsx).

Usage: python3 tools/mascot_pixels.py assets/roguescientist.cells.json
"""
import json, sys

COLOURS = {"W": "#f4f6fa", "w": "#c6cfde", "K": "#16141a", "B": "#dea83e", "G": "#58e484", "g": "#1ea456", "L": "#d6ffe2",
           "S": "#ecb88e", "s": "#ce946c", "M": "#782830", "T": "#fcfcfa", "E": "#1c8c8e"}
MEDIUM = [
    ".W..W..W..W.",
    "WW.WWWWWW.WW",
    "WWWWWWWWWWWW",
    ".WWWWWWWWWW.",
    ".WSWWSSWWSW.",
    "KBBBBKKBBBBK",
    "KBLGBBBBLGBK",
    ".BGgBSSBGgB.",
    ".SBBSSSSBBS.",
    ".SSSSssSSSS.",
    ".SMTTTTTTMS.",
    "..SSMMMMSS..",
    "....ssss....",
    ".WWWsEEsWWW.",
    "WWWWwEEwWWWW",
    "WWWWWwwWWWWW",
]
SMALL = [
    ".W.W.W.W.",
    "WWWWWWWWW",
    "WWWWWWWWW",
    "KBBBKBBBK",
    "KBLGBLGBK",
    "SBBBSBBBS",
    "SSSSsSSSS",
    "SMTTTTTMS",
    ".SSMMMSS.",
    "...sss...",
    "WWWsEsWWW",
    "WWWwEwWWW",
]

if __name__ == "__main__":
    out = {}
    for name, rows in (("medium", MEDIUM), ("small", SMALL)):
        assert len({len(r) for r in rows}) == 1, name
        out[name] = [[COLOURS.get(ch) for ch in row for _ in (0, 1)] for row in rows]
    json.dump(out, open(sys.argv[1], "w")); print({k: (len(v[0]), len(v)) for k, v in out.items()})
