#!/usr/bin/env python3
"""Rasterize a terminal cell-grid JSON dump (from tools/shot.ts) to PNG.

This draws exactly what the terminal emulator's screen buffer held: one cell per
grid square, Menlo for text, and block/box-drawing glyphs drawn geometrically so
pixel art and borders are seamless.
"""
import json, sys
from PIL import Image, ImageDraw, ImageFont

CW, CH, SIZE = 16, 32, 26
MENLO = "/System/Library/Fonts/Menlo.ttc"
FALLBACKS = ["/System/Library/Fonts/Apple Symbols.ttf", "/System/Library/Fonts/Supplemental/Arial Unicode.ttf"]

def load_fonts():
    fonts = {}
    for key, idx in (("r", 0), ("b", 1), ("i", 2), ("bi", 3)):
        fonts[key] = ImageFont.truetype(MENLO, SIZE, index=idx)
    fb = []
    for p in FALLBACKS:
        try: fb.append(ImageFont.truetype(p, SIZE))
        except Exception: pass
    cmap = None
    try:
        from fontTools.ttLib import TTCollection
        cmap = set(TTCollection(MENLO).fonts[0].getBestCmap().keys())
    except Exception:
        pass
    return fonts, fb, cmap

def hexc(v, default):
    if v is None: return default
    return tuple(int(v[i:i+2], 16) for i in (1, 3, 5))

def mix(a, b, t): return tuple(int(a[i] * (1 - t) + b[i] * t) for i in range(3))

# box drawing: char -> (left, right, up, down) weights; 1 light, 2 heavy, 3 double
BOX = {
    "─": (1,1,0,0), "│": (0,0,1,1), "┌": (0,1,0,1), "┐": (1,0,0,1), "└": (0,1,1,0), "┘": (1,0,1,0),
    "├": (0,1,1,1), "┤": (1,0,1,1), "┬": (1,1,0,1), "┴": (1,1,1,0), "┼": (1,1,1,1),
    "━": (2,2,0,0), "┃": (0,0,2,2), "┏": (0,2,0,2), "┓": (2,0,0,2), "┗": (0,2,2,0), "┛": (2,0,2,0),
    "╴": (1,0,0,0), "╶": (0,1,0,0), "╵": (0,0,1,0), "╷": (0,0,0,1), "╸": (2,0,0,0), "╺": (0,2,0,0), "╹": (0,0,2,0), "╻": (0,0,0,2),
}
ROUND = {"╭": (0,1,0,1), "╮": (1,0,0,1), "╰": (0,1,1,0), "╯": (1,0,1,0)}

def draw_special(d, ch, x, y, fg):
    x1, y1 = x + CW, y + CH
    mx, my = x + CW // 2, y + CH // 2
    if ch == "█": d.rectangle([x, y, x1 - 1, y1 - 1], fill=fg); return True
    if ch == "▀": d.rectangle([x, y, x1 - 1, my - 1], fill=fg); return True
    if ch == "▄": d.rectangle([x, my, x1 - 1, y1 - 1], fill=fg); return True
    if ch == "▌": d.rectangle([x, y, mx - 1, y1 - 1], fill=fg); return True
    if ch == "▐": d.rectangle([mx, y, x1 - 1, y1 - 1], fill=fg); return True
    if ch in "▁▂▃▄▅▆▇":
        n = "▁▂▃▄▅▆▇".index(ch) + 1
        d.rectangle([x, y1 - CH * n // 8, x1 - 1, y1 - 1], fill=fg); return True
    if ch in "▏▎▍▋▊▉":
        n = {"▏":1,"▎":2,"▍":3,"▋":5,"▊":6,"▉":7}[ch]
        d.rectangle([x, y, x + CW * n // 8 - 1, y1 - 1], fill=fg); return True
    if ch == "▔": d.rectangle([x, y, x1 - 1, y + CH // 8 - 1], fill=fg); return True
    if ch == "▕": d.rectangle([x1 - CW // 8, y, x1 - 1, y1 - 1], fill=fg); return True
    spec = BOX.get(ch) or ROUND.get(ch)
    if spec:
        l, r, u, dn = spec
        def w(k): return 2 if k == 1 else 4
        if ch in ROUND:
            rad = CW // 2
            t = 2
            cx = x1 if r else x
            cy = y1 if dn else y
            # arc centred on the cell corner the curve bends toward
            bx0, by0 = (mx, my) if (r and dn) else (mx - 2 * rad, my) if (l and dn) else (mx, my - 2 * rad) if (r and u) else (mx - 2 * rad, my - 2 * rad)
            start = {(0,1,0,1): 180, (1,0,0,1): 270, (0,1,1,0): 90, (1,0,1,0): 0}[spec]
            d.arc([bx0, by0, bx0 + 2 * rad, by0 + 2 * rad], start, start + 90, fill=fg, width=t)
            if dn: d.rectangle([mx - 1, my + rad, mx, y1 - 1], fill=fg)
            if u: d.rectangle([mx - 1, y, mx, my - rad], fill=fg)
            return True
        if l: d.rectangle([x, my - w(l) // 2, mx + (w(u or dn or l) // 2 - 1), my + w(l) // 2 - 1], fill=fg)
        if r: d.rectangle([mx - w(u or dn or r) // 2, my - w(r) // 2, x1 - 1, my + w(r) // 2 - 1], fill=fg)
        if u: d.rectangle([mx - w(u) // 2, y, mx + w(u) // 2 - 1, my + w(l or r or u) // 2 - 1], fill=fg)
        if dn: d.rectangle([mx - w(dn) // 2, my - w(l or r or dn) // 2, mx + w(dn) // 2 - 1, y1 - 1], fill=fg)
        return True
    return False

def main(src, dst):
    data = json.load(open(src))
    cols, rows = data["cols"], data["rows"]
    dbg, dfg = hexc(data.get("bg"), (25, 25, 25)), hexc(data.get("fg"), (232, 227, 217))
    fonts, fallbacks, cmap = load_fonts()
    img = Image.new("RGB", (cols * CW, rows * CH), dbg)
    d = ImageDraw.Draw(img)
    asc = fonts["r"].getmetrics()[0]
    base = (CH - sum(fonts["r"].getmetrics())) // 2
    for y, row in enumerate(data["cells"]):
        for cell in row:
            x, ch, w = cell["x"], cell.get("c", " "), cell.get("w", 1)
            fg, bg = hexc(cell.get("fg"), dfg), hexc(cell.get("bg"), dbg)
            a = cell.get("a", "")
            if "v" in a: fg, bg = bg, fg
            if "d" in a: fg = mix(fg, bg, 0.45)
            px, py = x * CW, y * CH
            if bg != dbg: d.rectangle([px, py, px + CW * w - 1, py + CH - 1], fill=bg)
            if ch.strip() == "":
                pass
            elif not draw_special(d, ch, px, py, fg):
                key = ("b" if "b" in a else "") + ("i" if "i" in a else "") or "r"
                font = fonts[key]
                if cmap is not None and ord(ch[0]) not in cmap and fallbacks:
                    font = fallbacks[0]
                    bb = font.getbbox(ch)
                    gw = bb[2] - bb[0]
                    d.text((px + (CW * w - gw) // 2 - bb[0], py + base), ch, font=font, fill=fg)
                else:
                    d.text((px, py + base), ch, font=font, fill=fg)
            if "u" in a: d.rectangle([px, py + CH - 5, px + CW * w - 1, py + CH - 4], fill=fg)
            if "s" in a: d.rectangle([px, py + CH // 2, px + CW * w - 1, py + CH // 2 + 1], fill=fg)
    cur = data.get("cursor")
    if cur and cur.get("visible") and 0 <= cur["x"] < cols and 0 <= cur["y"] < rows:
        px, py = cur["x"] * CW, cur["y"] * CH
        d.rectangle([px, py, px + 2, py + CH - 1], fill=hexc(data.get("cursorColor"), dfg))
    img.save(dst)

if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
