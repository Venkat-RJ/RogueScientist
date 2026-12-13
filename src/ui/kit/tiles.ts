/**
 * The small pictures of the welcome screen's cards: an icon drawn as a white shape, given a colour of the theme,
 * and a company's mark on a rounded tile.
 *
 * The marks come in two kinds. Some are a coloured or white shape on nothing (Gemini, Kaggle, Grok); they go on the
 * tile as they are. Others are a dark shape on a white square or disc (OpenAI, Anthropic, Apple); on a dark tile a
 * white square reads as a hole, so the dark shape is taken out and given a light colour. Every mark then stands on
 * the same tile at the same size, as one set.
 */
import { fitPicture, type Opened } from "./pictures"
import type { RGB } from "./raster"

const lum = (r: number, g: number, b: number) => (0.3 * r + 0.59 * g + 0.11 * b) / 255

/** The same picture with only what stands above `cut` of alpha, the empty edges taken away. */
function cropped(p: Opened, cut = 60): Opened {
  let x0 = p.width, y0 = p.height, x1 = -1, y1 = -1
  for (let y = 0; y < p.height; y++) for (let x = 0; x < p.width; x++) if (p.rgba[(y * p.width + x) * 4 + 3]! > cut) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y) }
  if (x1 < 0) return p
  const w = x1 - x0 + 1, h = y1 - y0 + 1, rgba = new Uint8Array(w * h * 4)
  for (let y = 0; y < h; y++) rgba.set(p.rgba.subarray(((y0 + y) * p.width + x0) * 4, ((y0 + y) * p.width + x1 + 1) * 4), y * w * 4)
  return { rgba, width: w, height: h, source: p.source }
}

/** Whether a mark is a dark shape on a white ground of its own: mostly opaque, mostly white, and some of it dark. */
export function onWhite(p: Opened): boolean {
  let seen = 0, white = 0, dark = 0
  for (let i = 0; i < p.rgba.length; i += 4) {
    if (p.rgba[i + 3]! < 128) continue
    seen++
    const l = lum(p.rgba[i]!, p.rgba[i + 1]!, p.rgba[i + 2]!)
    if (l > 0.92) white++; else if (l < 0.35) dark++
  }
  return seen > 0.6 * (p.rgba.length / 4) && white > 0.4 * seen && dark > 0.06 * seen
}

/**
 * A company's mark alone, in the form that stands on a dark tile: a dark shape on white is taken out of its ground
 * and drawn in `ink`; any other mark keeps its colours. The empty edges are cut off, so every mark fills its place.
 */
export function markAlone(p: Opened, ink: RGB): Opened {
  if (!onWhite(p)) return cropped(p)
  const rgba = new Uint8Array(p.rgba.length)
  for (let i = 0; i < p.rgba.length; i += 4) {
    if (p.rgba[i + 3]! <= 200) continue
    const a = Math.round(255 * Math.min(1, Math.max(0, (0.6 - lum(p.rgba[i]!, p.rgba[i + 1]!, p.rgba[i + 2]!)) / 0.25)))
    if (!a) continue
    rgba[i] = ink[0]; rgba[i + 1] = ink[1]; rgba[i + 2] = ink[2]; rgba[i + 3] = a
  }
  return cropped({ rgba, width: p.width, height: p.height, source: p.source })
}

/** A shape drawn white on nothing, in `ink` on `paper`, as large as fits in the middle of `width` by `height` pixels. */
export function drawShape(shape: Opened, width: number, height: number, ink: RGB, paper: RGB): Uint8Array {
  const rgba = new Uint8Array(shape.rgba.length)
  for (let i = 0; i < rgba.length; i += 4) { rgba[i] = ink[0]; rgba[i + 1] = ink[1]; rgba[i + 2] = ink[2]; rgba[i + 3] = shape.rgba[i + 3]! }
  return fitPicture({ ...shape, rgba }, width, height, paper, paper)
}

/** A mark in its own colours on `paper`, as large as fits in a square of four fifths of the place, in its middle. */
export function drawMark(mark: Opened, width: number, height: number, paper: RGB): Uint8Array {
  const out = new Uint8Array(width * height * 4)
  for (let i = 0; i < width * height; i++) { out[i * 4] = paper[0]; out[i * 4 + 1] = paper[1]; out[i * 4 + 2] = paper[2]; out[i * 4 + 3] = 255 }
  const s = Math.max(1, Math.round(Math.min(width, height) * 0.8)), x0 = Math.round((width - s) / 2), y0 = Math.round((height - s) / 2)
  const sq = fitPicture(mark, s, s, paper, paper)
  for (let y = 0; y < s; y++) out.set(sq.subarray(y * s * 4, (y + 1) * s * 4), ((y0 + y) * width + x0) * 4)
  return out
}

/** How much of the pixel at (x, y) lies inside a rounded square from `l` to `l + s`, sampled four by four. */
function cover(x: number, y: number, l: number, t: number, s: number, r: number): number {
  let n = 0
  for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) {
    const px = x + (i + 0.5) / 4, py = y + (j + 0.5) / 4
    const dx = Math.max(l + r - px, 0, px - (l + s - r)), dy = Math.max(t + r - py, 0, py - (t + s - r))
    if (px >= l && px <= l + s && py >= t && py <= t + s && dx * dx + dy * dy <= r * r) n++
  }
  return n / 16
}

/**
 * A mark on a rounded tile in the middle of `width` by `height` pixels on `paper`: the tile `fill` with an edge
 * of `edge`, the mark at a little under two thirds of the tile, in its middle.
 */
export function drawTile(mark: Opened, width: number, height: number, paper: RGB, fill: RGB, edge: RGB): Uint8Array {
  const out = new Uint8Array(width * height * 4)
  const s = Math.max(4, Math.min(width, height) - 2), l = (width - s) / 2, t = (height - s) / 2, r = s * 0.24, rim = Math.max(1, s / 22)
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const outer = cover(x, y, l, t, s, r), inner = cover(x, y, l + rim, t + rim, s - 2 * rim, Math.max(0, r - rim))
    const o = (y * width + x) * 4
    for (let k = 0; k < 3; k++) out[o + k] = Math.round(paper[k]! * (1 - outer) + edge[k]! * (outer - inner) + fill[k]! * inner)
    out[o + 3] = 255
  }
  const m = Math.max(1, Math.round(s * 0.6)), mh = m
  const drawn = fitPicture(mark, m, mh, fill, fill), mx = Math.round((width - m) / 2), my = Math.round((height - mh) / 2)
  for (let y = 0; y < mh; y++) for (let x = 0; x < m; x++) {
    const i = (y * m + x) * 4, o = ((my + y) * width + mx + x) * 4
    if (mx + x < 0 || my + y < 0 || mx + x >= width || my + y >= height) continue
    out[o] = drawn[i]!; out[o + 1] = drawn[i + 1]!; out[o + 2] = drawn[i + 2]!
  }
  return out
}
