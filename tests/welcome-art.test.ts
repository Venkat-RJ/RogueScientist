import { describe, expect, test } from "bun:test"
import { drawName, nameInk, nameRows, nameWidth } from "../src/ui/kit/welcome-art"
import { drawMascot } from "../src/ui/mascot-picture"
import { openPicture, type Opened } from "../src/ui/kit/pictures"
import { drawMark, drawShape, drawTile, markAlone, onWhite } from "../src/ui/kit/tiles"

const PAPER = [26, 26, 26] as const, AMBER = [240, 166, 58] as const
const at = (px: Uint8Array, w: number, x: number, y: number) => [...px.subarray((y * w + x) * 4, (y * w + x) * 4 + 4)]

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

describe("the name in two colours", () => {
  test("the words after the space are in the second ink, the first word as before", () => {
    const w = 97, h = nameRows(1) * 2, one = drawName("ROGUE SCIENTIST", w, PAPER, AMBER, 1), two = drawName("ROGUE SCIENTIST", w, PAPER, AMBER, 1, [232, 227, 217])
    const split = nameWidth("ROGUE ") // the first column of SCIENTIST
    let before = 0, after = 0
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const same = at(one, w, x, y).join() === at(two, w, x, y).join()
      if (x < split) expect(same).toBe(true); else if (!same) after++
      if (x < split && !same) before++
    }
    expect(before).toBe(0); expect(after).toBeGreaterThan(100)
    // the second word is light: brighter than the amber in its green and blue
    const lit = [...Array(w * h).keys()].map(i => [i % w, Math.floor(i / w)] as const).filter(([x, y]) => x >= split && at(two, w, x, y).slice(0, 3).join() !== PAPER.join())
    expect(lit.some(([x, y]) => at(two, w, x, y)[2]! > 180)).toBe(true)
  })
})

/** A picture made of a function of its pixels. */
const made = (w: number, h: number, f: (x: number, y: number) => [number, number, number, number]): Opened => {
  const rgba = new Uint8Array(w * h * 4)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) rgba.set(f(x, y), (y * w + x) * 4)
  return { rgba, width: w, height: h, source: { width: w, height: h } }
}
// a black bar on a white square, as the marks of OpenAI and Anthropic come; and a blue bar on nothing, as Kaggle's
const onSquare = made(32, 32, (x, y) => (x >= 12 && x < 20 && y >= 6 && y < 26 ? [0, 0, 0, 255] : [255, 255, 255, 255]))
const bare = made(32, 32, (x, y) => (x >= 12 && x < 20 && y >= 6 && y < 26 ? [32, 190, 255, 255] : [0, 0, 0, 0]))

describe("the marks on the cards", () => {
  test("a dark mark on white is told from a mark on nothing", () => {
    expect(onWhite(onSquare)).toBe(true); expect(onWhite(bare)).toBe(false)
  })
  test("taken out of its white ground, the dark mark is drawn in the ink given, and the ground is gone", () => {
    const m = markAlone(onSquare, [236, 236, 236])
    expect([m.width, m.height]).toEqual([8, 20]) // the empty edges are cut away
    expect([...m.rgba.subarray(0, 4)]).toEqual([236, 236, 236, 255])
    const b = markAlone(bare, [236, 236, 236])
    expect([b.width, b.height]).toEqual([8, 20]); expect([...b.rgba.subarray(0, 4)]).toEqual([32, 190, 255, 255]) // its own colours kept
  })
  test("on its tile a mark stands in the middle, on the tile's fill, inside an edge, on the paper", () => {
    const w = 44, h = 48, paper = [25, 25, 25] as const, fill = [35, 35, 35] as const, edge = [68, 68, 64] as const
    const px = drawTile(markAlone(bare, [0, 0, 0]), w, h, paper, fill, edge)
    expect(px.length).toBe(w * h * 4)
    expect(at(px, w, 0, 0).slice(0, 3)).toEqual([...paper]) // a corner is paper
    expect(at(px, w, w / 2, h / 2).slice(0, 3)).toEqual([32, 190, 255]) // the middle is the mark
    expect(at(px, w, 12, h / 2).slice(0, 3)).toEqual([...fill]) // beside it the tile
    const rim = [...Array(w).keys()].map(x => at(px, w, x, h / 2).slice(0, 3).join())
    expect(rim).toContain(edge.join())
  })
  test("an icon drawn white is given the colour asked, and a bare mark keeps its own", () => {
    const shape = made(16, 16, (x, y) => (x > 4 && x < 12 && y > 4 && y < 12 ? [255, 255, 255, 255] : [0, 0, 0, 0]))
    const px = drawShape(shape, 20, 20, [233, 180, 123], [25, 25, 25])
    expect(at(px, 20, 10, 10).slice(0, 3)).toEqual([233, 180, 123]); expect(at(px, 20, 0, 0).slice(0, 3)).toEqual([25, 25, 25])
    const m = drawMark(markAlone(bare, [0, 0, 0]), 24, 12, [25, 25, 25])
    expect(at(m, 24, 12, 6).slice(0, 3)).toEqual([32, 190, 255]); expect(at(m, 24, 0, 0).slice(0, 3)).toEqual([25, 25, 25])
  })
  test("every icon of the cards and every mark the cards show opens as a picture", () => {
    for (const kind of ["gear", "sparkles", "chip", "folder", "clock", "key", "bulb", "chevron"]) {
      const f = Bun.file(new URL(`../assets/icons/${kind}.png`, import.meta.url))
      expect("error" in openPicture(f.name!, 0, f.size)).toBe(false)
    }
  })
})

describe("the character, a picture", () => {
  const file = Bun.file(new URL("../assets/roguescientist-mascot.png", import.meta.url))
  test("outside its frame it is the paper, and a glint lights only the visor", () => {
    const art = openPicture(file.name!, 0, file.size)
    if ("error" in art) throw new Error(art.error)
    const w = 300, h = 324, still = drawMascot(art, w, h, PAPER, undefined), lit = drawMascot(art, w, h, PAPER, 0.5)
    expect(at(still, w, 0, 0).slice(0, 3)).toEqual([...PAPER]); expect(at(still, w, w - 1, h - 1).slice(0, 3)).toEqual([...PAPER])
    let changed = 0
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (at(still, w, x, y).join() === at(lit, w, x, y).join()) continue
      changed++
      expect(x / w).toBeGreaterThan(0.28); expect(x / w).toBeLessThan(0.68); expect(y / h).toBeGreaterThan(0.48); expect(y / h).toBeLessThan(0.66)
    }
    expect(changed).toBeGreaterThan(20)
  })
})
