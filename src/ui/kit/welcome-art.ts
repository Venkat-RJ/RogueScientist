/**
 * What the welcome screen draws by code: the scientist and the name.
 *
 * Both are drawn in the pixels a terminal has everywhere: one to a column and two to a row (the halves of a
 * character), so they look the same in every terminal and need no picture protocol. Nothing here is a picture
 * file. The scientist is made of shapes with a size in units and is drawn at any number of pixels to a unit, so a
 * larger pane has a larger scientist and not a blurred one. The name is in letters of nine units, at any size in
 * steps of a half.
 */
import type { RGB } from "./raster"

// ---- a small canvas ----

class Canvas {
  readonly px: Uint8Array
  constructor(readonly w: number, readonly h: number) { this.px = new Uint8Array(w * h * 4) }
  set(x: number, y: number, c: RGB, a = 1) {
    x = Math.round(x); y = Math.round(y)
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return
    const i = (y * this.w + x) * 4
    if (a >= 1 || this.px[i + 3] === 0) { this.px[i] = c[0]; this.px[i + 1] = c[1]; this.px[i + 2] = c[2]; this.px[i + 3] = a >= 1 ? 255 : Math.round(a * 255); return }
    this.px[i] = Math.round(this.px[i]! + (c[0] - this.px[i]!) * a); this.px[i + 1] = Math.round(this.px[i + 1]! + (c[1] - this.px[i + 1]!) * a); this.px[i + 2] = Math.round(this.px[i + 2]! + (c[2] - this.px[i + 2]!) * a)
  }
  get(x: number, y: number): RGB | undefined {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return undefined
    const i = (y * this.w + x) * 4
    return this.px[i + 3] ? [this.px[i]!, this.px[i + 1]!, this.px[i + 2]!] : undefined
  }
  rect(x: number, y: number, w: number, h: number, c: RGB, a = 1) { for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) this.set(x + i, y + j, c, a) }
  ellipse(cx: number, cy: number, rx: number, ry: number, c: RGB, keep?: (x: number, y: number) => boolean) {
    for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++) for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
      const u = (x - cx) / rx, v = (y - cy) / ry
      if (u * u + v * v <= 1 && (!keep || keep(x, y))) this.set(x, y, c)
    }
  }
  tri(a: readonly [number, number], b: readonly [number, number], d: readonly [number, number], c: RGB) {
    const lo = Math.floor(Math.min(a[1], b[1], d[1])), hi = Math.ceil(Math.max(a[1], b[1], d[1]))
    const l = Math.floor(Math.min(a[0], b[0], d[0])), r = Math.ceil(Math.max(a[0], b[0], d[0]))
    const side = (p: readonly [number, number], q: readonly [number, number], x: number, y: number) => (q[0] - p[0]) * (y - p[1]) - (q[1] - p[1]) * (x - p[0])
    for (let y = lo; y <= hi; y++) for (let x = l; x <= r; x++) {
      const s1 = side(a, b, x, y), s2 = side(b, d, x, y), s3 = side(d, a, x, y)
      if ((s1 >= 0 && s2 >= 0 && s3 >= 0) || (s1 <= 0 && s2 <= 0 && s3 <= 0)) this.set(x, y, c)
    }
  }
  /** A dark line around everything drawn so far, where it meets nothing. */
  outline(c: RGB) {
    const edge: Array<[number, number]> = []
    for (let y = 0; y < this.h; y++) for (let x = 0; x < this.w; x++) {
      if (this.get(x, y)) continue
      if (this.get(x - 1, y) || this.get(x + 1, y) || this.get(x, y - 1) || this.get(x, y + 1)) edge.push([x, y])
    }
    for (const [x, y] of edge) this.set(x, y, c)
  }
}

const hex = (h: string): RGB => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)]
const INK = hex("#17131a")

// ---- the scientist ----

/** Draws shapes given in units on a canvas, `u` pixels to a unit, from an origin in pixels. */
class Pen {
  constructor(readonly c: Canvas, readonly u: number, readonly ox = 0, readonly oy = 0) {}
  x(v: number) { return this.ox + Math.round(v * this.u) }
  y(v: number) { return this.oy + Math.round(v * this.u) }
  rect(x: number, y: number, w: number, h: number, col: RGB, a = 1) {
    const x0 = this.x(x), y0 = this.y(y)
    this.c.rect(x0, y0, Math.max(1, this.x(x + w) - x0), Math.max(1, this.y(y + h) - y0), col, a)
  }
  oval(cx: number, cy: number, rx: number, ry: number, col: RGB, keep?: (x: number, y: number) => boolean) {
    const u = this.u
    this.c.ellipse(this.ox + cx * u - 0.5, this.oy + cy * u - 0.5, Math.max(0.6, rx * u), Math.max(0.6, ry * u), col,
      keep ? (px, py) => keep((px + 0.5 - this.ox) / u, (py + 0.5 - this.oy) / u) : undefined)
  }
  tri(a: readonly [number, number], b: readonly [number, number], d: readonly [number, number], col: RGB) {
    const at = (q: readonly [number, number]) => [this.ox + q[0] * this.u - 0.5, this.oy + q[1] * this.u - 0.5] as const
    this.c.tri(at(a), at(b), at(d), col)
  }
}
/** A canvas for a piece `w` by `h` units, with a pixel around it for its dark line, and the pen to draw on it. */
function piece(w: number, h: number, u: number): [Canvas, Pen] {
  const c = new Canvas(Math.ceil(w * u) + 2, Math.ceil(h * u) + 2)
  return [c, new Pen(c, u, 1, 1)]
}
const mix = (a: RGB, b: RGB, t: number): RGB => [Math.round(a[0] + (b[0] - a[0]) * t), Math.round(a[1] + (b[1] - a[1]) * t), Math.round(a[2] + (b[2] - a[2]) * t)]

/** A piece that was drawn: its pixels as RGBA, with nothing where it is not. */
export interface Sprite { readonly w: number; readonly h: number; readonly px: Uint8Array }
/** The columns and rows of cells the scientist takes at `u` pixels to a unit. */
export const scientistSize = (u: number) => ({ cols: Math.ceil(32 * u) + 2, rows: Math.ceil((Math.ceil(44 * u) + 2) / 2) })

/**
 * A piece on `paper`, as the RGBA a picture of `cols` by `rows` cells is drawn from: two pixels to a row. The piece
 * stands on the last row of pixels.
 */
export function onPaper(made: Sprite, cols: number, rows: number, paper: RGB): Uint8Array {
  const out = new Uint8Array(cols * rows * 2 * 4), down = rows * 2 - made.h
  for (let y = 0; y < rows * 2; y++) for (let x = 0; x < cols; x++) {
    const at = (y * cols + x) * 4, sy = y - down, from = (sy * made.w + x) * 4, a = sy >= 0 && sy < made.h && x < made.w ? made.px[from + 3]! / 255 : 0
    for (let k = 0; k < 3; k++) out[at + k] = Math.round(paper[k]! + ((a ? made.px[from + k]! : 0) - paper[k]!) * a)
    out[at + 3] = 255
  }
  return out
}

/** The scientist: white hair in spikes, green goggles in gold rims, a grin, a white coat over a teal shirt. 32 by 44 units. */
export function scientist(u = 1): Sprite {
  const [c, p] = piece(32, 44, u)
  const hair = hex("#f3f5fa"), hairShade = hex("#c5ccd9"), skin = hex("#f0bd92"), skinShade = hex("#cf956b")
  const rim = hex("#8a6420"), gold = hex("#e0a93f"), lens = hex("#58e486"), lensDark = hex("#1a9b52"), glint = hex("#d6ffe2")
  const coat = hex("#f4f3ee"), coatShade = hex("#c9c7bd"), teal = hex("#1e8c8c"), pants = hex("#3b4054"), shoe = hex("#6a3f25")
  const cx = 16, cy = 15
  // the hair: spikes all around, then the cap they grow from. The three at the top end where the piece does, so that
  // their points are whole and the dark line goes over them
  const spikes: Array<[number, number]> = [[-90, 6.4], [-63, 7.6], [-117, 7.6], [-36, 9], [-144, 9], [-10, 8], [-170, 8], [16, 7], [164, 7], [40, 5], [140, 5]]
  for (const [deg, len] of spikes) {
    const a = (deg * Math.PI) / 180, r = 8
    p.tri([cx + Math.cos(a) * (r + len), cy + Math.sin(a) * (r + len)], [cx + Math.cos(a - 0.4) * r, cy + Math.sin(a - 0.4) * r], [cx + Math.cos(a + 0.4) * r, cy + Math.sin(a + 0.4) * r], hair)
  }
  p.oval(cx, cy, 10, 9.6, hair)
  p.oval(cx, cy, 10, 9.6, hairShade, (x, y) => y >= cy + 5 && Math.abs(x - cx) > 6.5)
  // the face under the hair, with ears
  p.rect(6.4, 17, 1.8, 3.6, skin); p.rect(23.8, 17, 1.8, 3.6, skin)
  p.oval(cx, 18.2, 8.2, 8.2, skin, (_, y) => y >= 11.4)
  p.oval(cx, 18.2, 8.2, 8.2, skinShade, (_, y) => y >= 24.8)
  // the goggles
  // where a unit is less than a pixel the rims are one ring of gold around the glass, and nothing finer
  const fine = u >= 0.85
  p.rect(7.6, 16.6, 16.8, 1.6, fine ? rim : gold)
  for (const gx of [11.7, 20.3]) {
    if (fine) p.oval(gx, 17.4, 4.6, 4.6, rim)
    p.oval(gx, 17.4, fine ? 3.9 : 4.4, fine ? 3.9 : 4.4, gold)
    p.oval(gx, 17.4, 2.9, 2.9, fine ? lensDark : lens)
    if (fine) { p.oval(gx, 17, 2.5, 2.3, lens); p.rect(gx - 1.9, 15.6, 1.3, 1.3, glint) }
  }
  p.rect(15, 16.6, 2, 1.5, gold)
  // the grin: an open mouth with a row of teeth
  p.oval(cx, 22.4, 3.8, 2.7, hex("#5a1f24"), (_, y) => y >= 22.2)
  p.rect(13, 22.2, 6, 1.1, hex("#fbfbf6"))
  // neck, coat, arms and hands
  p.rect(13.4, 26, 5.2, 2.2, skinShade)
  p.rect(8.4, 27.6, 15.2, 12, coat)
  p.rect(5.4, 28.4, 3.2, 8.4, coat); p.rect(23.4, 28.4, 3.2, 8.4, coat)
  p.rect(5.6, 36.6, 2.8, 2.2, skin); p.rect(23.6, 36.6, 2.8, 2.2, skin)
  p.tri([12.6, 27.6], [19.4, 27.6], [16, 32.4], teal)
  p.rect(15.6, 32.2, 0.9, 7.4, coatShade); p.rect(8.4, 38.7, 15.2, 0.9, coatShade); p.rect(18.4, 33.4, 3.2, 0.9, coatShade)
  p.rect(8.4, 29, 0.8, 8, coatShade); p.rect(22.8, 29, 0.8, 8, coatShade)
  // legs and shoes
  p.rect(10.8, 39.6, 4.2, 2.6, pants); p.rect(17, 39.6, 4.2, 2.6, pants)
  p.rect(9.6, 42, 5.6, 1.8, shoe); p.rect(16.8, 42, 5.6, 1.8, shoe)
  c.outline(INK)
  return c
}

// ---- the name, in letters of pixels ----

const GLYPHS: Record<string, string[]> = {
  R: ["#####.", "######", "##..##", "##..##", "######", "#####.", "##.##.", "##..##", "##..##"],
  O: [".####.", "######", "##..##", "##..##", "##..##", "##..##", "##..##", "######", ".####."],
  G: [".#####", "######", "##....", "##....", "##.###", "##.###", "##..##", "######", ".#####"],
  U: ["##..##", "##..##", "##..##", "##..##", "##..##", "##..##", "##..##", "######", ".####."],
  M: ["##...##", "###.###", "#######", "##.#.##", "##...##", "##...##", "##...##", "##...##", "##...##"],
  A: [".####.", "######", "##..##", "##..##", "######", "######", "##..##", "##..##", "##..##"],
  D: ["#####.", "######", "##..##", "##..##", "##..##", "##..##", "##..##", "######", "#####."],
  S: [".#####", "######", "##....", "#####.", ".#####", "....##", "....##", "######", "#####."],
  C: [".#####", "######", "##....", "##....", "##....", "##....", "##....", "######", ".#####"],
  I: ["####", "####", ".##.", ".##.", ".##.", ".##.", ".##.", "####", "####"],
  E: ["######", "######", "##....", "#####.", "#####.", "##....", "##....", "######", "######"],
  N: ["##..##", "###.##", "###.##", "######", "######", "##.###", "##.###", "##..##", "##..##"],
  T: ["######", "######", "..##..", "..##..", "..##..", "..##..", "..##..", "..##..", "..##.."],
  " ": ["...", "...", "...", "...", "...", "...", "...", "...", "..."],
}
/** The colour of the name: amber, and a deeper one on light paper, where amber would be faint. */
export const nameInk = (paper: RGB): RGB => (0.2126 * paper[0] + 0.7152 * paper[1] + 0.0722 * paper[2] > 140 ? [176, 92, 20] : [240, 166, 58])
/** How many units a word takes in these letters: each letter and a unit between two. */
export const nameWidth = (text: string) => [...text].reduce((n, ch, i) => n + (GLYPHS[ch]?.[0]?.length ?? 0) + (i ? 1 : 0), 0)
/** The rows of cells a line of these letters takes at a size: nine units and the shade under them. */
export const nameRows = (size: number) => Math.ceil((9 * size + Math.max(1, Math.round(size))) / 2)

/**
 * A line of text in letters of pixels, in the middle of a strip `width` pixels wide and `nameRows(size)` rows of
 * cells tall, on `paper`. The letters go from `ink` at the top to a deeper tone at the foot, and under each lies a
 * dark row of the same colour, as letters cut from something thick. Only the letters of the name are there.
 */
export function drawName(text: string, width: number, paper: RGB, ink: RGB, size = 1): Uint8Array {
  const rows = nameRows(size) * 2, c = new Canvas(width, rows)
  c.rect(0, 0, width, rows, paper)
  const at = (v: number) => Math.round(v * size), drop = Math.max(1, Math.round(size))
  const top = mix(ink, [255, 236, 150], 0.35), foot = mix(ink, [200, 80, 10], 0.45), shade = mix(mix(ink, [90, 30, 0], 0.7), paper, 0.15)
  // a letter's place is counted in units from the start of the line and rounded once, so that the line is as wide as its units say
  const x0 = Math.max(0, Math.floor((width - at(nameWidth(text))) / 2))
  let xu = 0
  const cell = (g: string[], col: RGB | undefined, dy: number) => {
    for (let j = 0; j < g.length; j++) for (let i = 0; i < g[j]!.length; i++) if (g[j]![i] === "#")
      for (let y = at(j); y < at(j + 1); y++) c.rect(x0 + at(xu + i), y + dy, at(xu + i + 1) - at(xu + i), 1, col ?? mix(top, foot, y / Math.max(1, at(9) - 1)))
  }
  for (const ch of text) {
    const g = GLYPHS[ch]
    if (!g) continue
    cell(g, shade, drop); cell(g, undefined, 0)
    xu += g[0]!.length + 1
  }
  return c.px
}
