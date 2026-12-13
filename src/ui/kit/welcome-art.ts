/**
 * What the welcome screen draws by code: the name.
 *
 * It is drawn in the pixels a terminal has everywhere: one to a column and two to a row (the halves of a
 * character), so it looks the same in every terminal and needs no picture protocol. The letters are nine units
 * tall, at any size in steps of a half. The character beside it is a picture (src/ui/mascot-picture.tsx).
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
  rect(x: number, y: number, w: number, h: number, c: RGB, a = 1) { for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) this.set(x + i, y + j, c, a) }
}

const mix = (a: RGB, b: RGB, t: number): RGB => [Math.round(a[0] + (b[0] - a[0]) * t), Math.round(a[1] + (b[1] - a[1]) * t), Math.round(a[2] + (b[2] - a[2]) * t)]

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
 * `after`: the ink of the words after the first space, where they are in a second colour ("SCIENTIST" in the
 * colour of the text after an amber "ROGUE").
 */
export function drawName(text: string, width: number, paper: RGB, ink: RGB, size = 1, after?: RGB): Uint8Array {
  const rows = nameRows(size) * 2, c = new Canvas(width, rows)
  c.rect(0, 0, width, rows, paper)
  const at = (v: number) => Math.round(v * size), drop = Math.max(1, Math.round(size))
  const warm = { top: mix(ink, [255, 236, 150], 0.35), foot: mix(ink, [200, 80, 10], 0.45), shade: mix(mix(ink, [90, 30, 0], 0.7), paper, 0.15) }
  const cool = !after ? warm : { top: mix(after, [255, 255, 255], 0.3), foot: mix(after, mix(after, paper, 0.5), 0.3), shade: mix(after, paper, 0.72) }
  let { top, foot, shade } = warm
  // a letter's place is counted in units from the start of the line and rounded once, so that the line is as wide as its units say
  const x0 = Math.max(0, Math.floor((width - at(nameWidth(text))) / 2))
  let xu = 0
  const cell = (g: string[], col: RGB | undefined, dy: number) => {
    for (let j = 0; j < g.length; j++) for (let i = 0; i < g[j]!.length; i++) if (g[j]![i] === "#")
      for (let y = at(j); y < at(j + 1); y++) c.rect(x0 + at(xu + i), y + dy, at(xu + i + 1) - at(xu + i), 1, col ?? mix(top, foot, y / Math.max(1, at(9) - 1)))
  }
  for (const ch of text) {
    if (ch === " ") ({ top, foot, shade } = cool)
    const g = GLYPHS[ch]
    if (!g) continue
    cell(g, shade, drop); cell(g, undefined, 0)
    xu += g[0]!.length + 1
  }
  return c.px
}
