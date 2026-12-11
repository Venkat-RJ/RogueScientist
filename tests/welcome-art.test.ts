import { describe, expect, test } from "bun:test"
import { drawName, nameInk, nameRows, nameWidth, onPaper, scientist, scientistSize } from "../src/ui/kit/welcome-art"

const INK = [23, 19, 26], PAPER = [26, 26, 26] as const, AMBER = [240, 166, 58] as const
const at = (px: Uint8Array, w: number, x: number, y: number) => [...px.subarray((y * w + x) * 4, (y * w + x) * 4 + 4)]

describe("the scientist drawn by code", () => {
  test("at every size it takes the cells it says it takes, and has a dark line all around", () => {
    for (const u of [0.5, 0.55, 0.62, 0.8, 1, 1.5, 2]) {
      const s = scientist(u), size = scientistSize(u)
      expect(s.w).toBe(size.cols); expect(Math.ceil(s.h / 2)).toBe(size.rows)
      expect(s.px.length).toBe(s.w * s.h * 4)
      let drawn = 0
      for (let y = 0; y < s.h; y++) for (let x = 0; x < s.w; x++) {
        if (!at(s.px, s.w, x, y)[3]) continue
        drawn++
        const open = [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]].some(([i, j]) => i! < 0 || j! < 0 || i! >= s.w || j! >= s.h || !at(s.px, s.w, i!, j!)[3])
        if (open) expect(at(s.px, s.w, x, y).slice(0, 3)).toEqual(INK) // nothing of the figure touches the paper but its line
      }
      expect(drawn).toBeGreaterThan(s.w * s.h * 0.3)
    }
  })
  test("the small one still has its green goggles, white hair and white coat", () => {
    for (const u of [0.5, 0.62, 1]) {
      const s = scientist(u), seen = new Set<string>()
      for (let i = 0; i < s.px.length; i += 4) if (s.px[i + 3]) seen.add(`${s.px[i]},${s.px[i + 1]},${s.px[i + 2]}`)
      expect(seen.has("88,228,134")).toBe(true) // the glass
      expect(seen.has("243,245,250")).toBe(true) // the hair
      expect(seen.has("244,243,238")).toBe(true) // the coat
      expect(seen.has("224,169,63")).toBe(true) // the rims
    }
  })
  test("on paper it stands at the foot of its place, and everything around it is paper", () => {
    for (const u of [0.5, 0.55, 0.62]) {
      const s = scientist(u), { cols, rows } = scientistSize(u), px = onPaper(s, cols, rows, PAPER)
      expect(px.length).toBe(cols * rows * 2 * 4)
      for (let i = 3; i < px.length; i += 4) expect(px[i]).toBe(255)
      expect(at(px, cols, 0, 0).slice(0, 3)).toEqual([...PAPER]); expect(at(px, cols, cols - 1, 0).slice(0, 3)).toEqual([...PAPER])
      // the line under the shoes, in the last row of pixels or the one above it: a unit is not a whole number of pixels
      const foot = [1, 2].flatMap(up => Array.from({ length: cols }, (_, x) => at(px, cols, x, rows * 2 - up).slice(0, 3).join()))
      expect(foot.some(c => c === INK.join())).toBe(true)
    }
    // a place wider and taller than the figure: it keeps to the left and to the foot
    const s = scientist(0.5), px = onPaper(s, s.w + 4, Math.ceil(s.h / 2) + 3, PAPER)
    for (let y = 0; y < 6; y++) for (let x = 0; x < s.w + 4; x++) expect(at(px, s.w + 4, x, y).slice(0, 3)).toEqual([...PAPER])
  })
})

describe("the name in letters of pixels", () => {
  test("its width and its rows are what the layout counts with", () => {
    expect(nameWidth("ROGUE SCIENTIST")).toBe(97); expect(nameWidth("SCIENTIST")).toBe(58); expect(nameWidth("")).toBe(0)
    expect(nameRows(1)).toBe(5); expect(nameRows(1.5)).toBe(8); expect(nameRows(2)).toBe(10)
  })
  test("at every size the line is as wide as its units say, in the middle of its strip", () => {
    for (const size of [1, 1.5, 2]) for (const width of [Math.round(97 * size), 140, 200]) {
      if (width < Math.round(97 * size)) continue
      const px = drawName("ROGUE SCIENTIST", width, PAPER, AMBER, size), h = nameRows(size) * 2
      expect(px.length).toBe(width * h * 4)
      let lo = width, hi = -1
      for (let y = 0; y < h; y++) for (let x = 0; x < width; x++) if (at(px, width, x, y).slice(0, 3).join() !== PAPER.join()) { lo = Math.min(lo, x); hi = Math.max(hi, x) }
      expect(hi - lo + 1).toBe(Math.round(97 * size))
      expect(lo).toBe(Math.floor((width - Math.round(97 * size)) / 2))
    }
  })
  test("the letters go from a light tone at the top to a deeper one at the foot, over a dark row", () => {
    const px = drawName("M", 7, PAPER, AMBER, 1)
    const top = at(px, 7, 0, 0), foot = at(px, 7, 0, 8), shade = at(px, 7, 0, 9)
    expect(top[1]!).toBeGreaterThan(foot[1]!); expect(foot[1]!).toBeGreaterThan(shade[1]!)
    expect(shade.slice(0, 3).join()).not.toBe(PAPER.join())
    // a sign that is not one of the name's letters is left out
    expect([...drawName("M?", 7, PAPER, AMBER, 1)]).toEqual([...px])
  })
  test("the name is amber on a dark ground and deeper on a light one", () => {
    expect(nameInk([26, 26, 26])).toEqual([240, 166, 58]); expect(nameInk([250, 246, 238])).toEqual([176, 92, 20])
  })
})
