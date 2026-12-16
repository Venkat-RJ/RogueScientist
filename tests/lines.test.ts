import { describe, expect, test } from "bun:test"
import { alikeSaid, alikeBelow, distances, groupsOf, improvedBy, lineFacts, linesOf, linesText, lineState, lineTitle, placesOf, shareBar, wordsOf, type LinePath } from "../src/board/lines"
import { readScore } from "../src/board/score"

const T0 = new Date(2026, 11, 9, 9, 0).getTime(), MIN = 60_000
const path = (name: string, task: string, at: number, more: Partial<LinePath> = {}): LinePath => ({ name, task, started: T0 + at * MIN, atWork: false, rows: 0, improved: 0, ...more })
const ANNEAL = "Run simulated annealing with a slow cooling schedule on the incumbent layout and report the temperature that worked"
const TILE = "Build a periodic tiling from rigid bands and report where the seam between the bands leaves a void"
const eight = () => [
  path("anneal-a", ANNEAL + " for counts near a square number", 0, { rows: 400, improved: 2 }),
  path("anneal-b", ANNEAL + " for the counts whose gap is widest", 10, { rows: 300 }),
  path("anneal-c", ANNEAL + " from random starts and compare the cooling", 20, { rows: 200, improved: 1 }),
  path("tile-a", TILE + " for bands of two widths", 30, { rows: 60 }),
  path("tile-b", TILE + " when the bands are sheared", 40, { rows: 30 }),
  path("tile-c", TILE + " at the corner of the box", 50, { rows: 10, atWork: true }),
  path("proof", "Prove a lower bound for the side of the box by a counting argument on the perimeter", 60, { rows: 0 }),
  path("survey", "Read the published records and list which counts have a known optimal construction", 70, { rows: 5 }),
]

describe("the words of a task", () => {
  test("numbers, the names of jobs and the small words tell no two tasks apart", () => {
    expect(wordsOf("Continue from fixed-angle-followup/REPORT.md and job-7a848259705e42b3: the 46 crops of n642")).toEqual(["continue", "fixed-angle-followup", "report", "crops"])
  })
  test("two tasks that share rare words are nearer than two that share none", () => {
    const d = distances(eight().map(p => p.task))
    expect(d[0]![1]!).toBeLessThan(d[0]![3]!)
    expect(d[3]![4]!).toBeLessThan(d[3]![6]!)
    expect(d[0]![0]).toBe(0)
    expect(d[2]![5]).toBe(d[5]![2])
  })
  test("a task with no words is far from every other, and nothing fails", () => {
    const d = distances(["", "anneal the layout slowly", "anneal the layout quickly", "123 456"])
    expect(d[0]![1]).toBe(1)
    expect(d[1]![2]!).toBeLessThan(1)
  })
})

describe("groups", () => {
  test("those that are alike are joined and those that are not stay alone", () => {
    const d = distances(eight().map(p => p.task)), g = groupsOf(d, alikeBelow(d))
    expect(g.slice(0, 3)).toEqual([0, 0, 0])
    expect(new Set(g.slice(3, 6)).size).toBe(1)
    expect(g[3]).not.toBe(g[0])
    expect(new Set([g[0], g[3], g[6], g[7]]).size).toBe(4)
  })
  test("nothing is joined under a cut of nothing, and everything under a cut above all", () => {
    const d = distances(eight().map(p => p.task))
    expect(new Set(groupsOf(d, 0)).size).toBe(8)
    expect(new Set(groupsOf(d, 2)).size).toBe(1)
  })
})

describe("the map", () => {
  test("is the same each time, lies inside its square, and keeps what is alike together", () => {
    const d = distances(eight().map(p => p.task)), a = placesOf(d), b = placesOf(d)
    expect(a).toEqual(b)
    for (const [x, y] of a) { expect(x).toBeGreaterThanOrEqual(0); expect(x).toBeLessThanOrEqual(1); expect(y).toBeGreaterThanOrEqual(0); expect(y).toBeLessThanOrEqual(1) }
    const far = (i: number, j: number) => Math.hypot(a[i]![0] - a[j]![0], a[i]![1] - a[j]![1])
    expect(far(0, 1)).toBeLessThan(far(0, 4))
    expect(far(3, 5)).toBeLessThan(far(3, 0))
  })
  test("none, one and two paths have a place", () => {
    expect(placesOf([])).toEqual([])
    expect(placesOf([[0]])).toEqual([[0.5, 0.5]])
    const two = placesOf([[0, 1], [1, 0]])
    expect(Math.hypot(two[0]![0] - two[1]![0], two[0]![1] - two[1]![1])).toBeGreaterThan(0.5)
  })
})

describe("lines of work", () => {
  test("a line is known by its latest path, and those at work come first, then those that took most", () => {
    const x = linesOf(eight())
    expect(x.lines.map(l => l.name)).toEqual(["tile-c", "anneal-c", "survey", "proof"])
    expect(x.lines[0]!.atWork).toEqual(["tile-c"])
    expect(x.lines[1]!).toMatchObject({ rows: 900, improved: 2 })
    expect(x.lines[1]!.paths.map(i => x.paths[i]!.name)).toEqual(["anneal-c", "anneal-b", "anneal-a"])
    expect(x.rows).toBe(1005)
    expect(x.lineOf[0]).toBe(1)
  })
  test("each path knows the earlier path whose task is nearest to its own", () => {
    const x = linesOf(eight())
    expect(x.nearest[0]).toBeUndefined()
    expect(x.paths[x.nearest[2]!]!.name.startsWith("anneal")).toBe(true)
    expect(x.paths[x.nearest[5]!]!.name.startsWith("tile")).toBe(true)
  })
  test("a path started twice under one name is one path", () => {
    const x = linesOf([...eight(), path("tile-a", TILE + " for bands of two widths", 90, { rows: 60, atWork: true })])
    expect(x.paths.filter(p => p.name === "tile-a").length).toBe(1)
    expect(x.paths.find(p => p.name === "tile-a")!.atWork).toBe(true)
    expect(x.rows).toBe(1005)
  })
  test("no path, and one path", () => {
    expect(linesText(linesOf([]))).toEqual(["No research path has been started yet."])
    const one = linesOf([path("solo", ANNEAL, 0, { rows: 3 })])
    expect(one.lines.length).toBe(1)
    expect(lineTitle(one.lines[0]!)).toBe("solo, alone so far")
    expect(lineFacts(one.lines[0]!, one.rows)).toBe("3 attempts, 100% of all · it has not improved the best")
  })
})

describe("what a row says", () => {
  const now = T0 + 5 * 60 * MIN
  test("in plain words, the same for the page and the command", () => {
    const x = linesOf(eight()), [tile, anneal, survey] = x.lines
    expect(lineTitle(anneal!)).toBe("anneal-c and 2 before it")
    expect(lineState(anneal!, now)).toBe("started 09:00 to 09:20")
    expect(lineState(tile!, now)).toBe("at work: tile-c")
    expect(lineFacts(anneal!, x.rows)).toBe("900 attempts, 90% of all · 2 of its paths improved the best")
    expect(lineFacts(tile!, x.rows)).toBe("100 attempts, 10% of all · none of its paths improved the best")
    expect(lineFacts(survey!, x.rows)).toBe("5 attempts, under 1% of all · it has not improved the best")
    const text = linesText(x, undefined, now)
    expect(text[0]).toBe("8 research paths in 4 lines of work, grouped by what their tasks say. 1,005 attempts by paths. The attempts are spread as if over 1.4 of the 4 lines.")
    expect(text).toContain("anneal-c and 2 before it (started 09:00 to 09:20)")
    expect(text).toContain("  900 attempts, 90% of all. 2 of its paths improved the best.")
    expect(text.join("\n")).not.toContain("—")
  })
  test("a path of another day is said with its day", () => {
    const x = linesOf([path("old", ANNEAL, -24 * 60), path("new", TILE, 0)])
    expect(lineState(x.lines.find(l => l.name === "old")!, now)).toBe("started 8 Dec 09:00")
  })
  test("the paths of one line, each with its nearest before it", () => {
    const text = linesText(linesOf(eight()), "anneal-a", now)
    expect(text[0]).toBe("anneal-c and 2 before it (started 09:00 to 09:20)")
    expect(text[2]).toStartWith("- anneal-c: 200 attempts, 1 of them a new best, started 09:20, nearest before it: anneal-")
    expect(text.at(-1)).toBe("- anneal-a: 400 attempts, 2 of them a new best, started 09:00")
    expect(linesText(linesOf(eight()), "nobody", now)[0]).toStartWith('No path named "nobody" was started here.')
  })
  test("the bar gives every line that took an attempt a cell", () => {
    expect(shareBar(900, 1000, 10)).toBe("█████████░")
    expect(shareBar(1, 1000, 10)).toBe("█░░░░░░░░░")
    expect(shareBar(0, 1000, 10)).toBe("░░░░░░░░░░")
    expect(shareBar(5, 0, 4)).toBe("░░░░")
  })
})

describe("a name used twice is one path in the lines", () => {
  // the review of 2026-12-16: once a row is given to the path that wrote it, the two paths of a name carry different
  // rows, and the larger of the two counts would lose the attempts of the other
  test("each attempt of the two is counted once, whether they carry the same rows or each its own", () => {
    const same = [{ n: 1, score: 0.99 }, { n: 2, score: 0.61 }]
    const byName = linesOf([path("weights", ANNEAL, 0, { rows: 2, tries: same, goal: "max" }), path("weights", ANNEAL, 60, { rows: 2, tries: same, goal: "max" })])
    expect([byName.paths.length, byName.paths[0]!.rows, byName.rows]).toEqual([1, 2, 2])
    const byWriter = linesOf([
      path("weights", ANNEAL, 0, { rows: 1, tries: [{ n: 1, score: 0.5 }], goal: "max" }),
      path("weights", ANNEAL, 60, { rows: 2, improved: 1, tries: [{ n: 2, score: 0.61, up: true }, { n: 4 }], goal: "max", atWork: true }),
    ])
    expect([byWriter.paths.length, byWriter.paths[0]!.rows, byWriter.paths[0]!.improved, byWriter.rows]).toEqual([1, 3, 1, 3])
    expect(byWriter.paths[0]!.tries!.map(t => t.n)).toEqual([1, 2, 4])
    // the line read against itself has the attempts of both, in the order they were written
    expect(byWriter.lines[0]!.own).toEqual({ first: 0.5, best: 0.61, gains: 1, since: 1 })
    expect(byWriter.lines[0]!.atWork).toEqual(["weights"])
  })
  test("counts given with no attempts stay as they were: the larger of the two", () => {
    const x = linesOf([path("weights", ANNEAL, 0, { rows: 5, improved: 2 }), path("weights", ANNEAL, 60, { rows: 3 })])
    expect([x.paths[0]!.rows, x.paths[0]!.improved]).toEqual([5, 2])
  })
})

describe("which paths improved the best", () => {
  const rows = (list: Array<Record<string, unknown>>) => readScore(list.map((row, i) => ({ n: i + 1, row })))
  test("a row counts when it was the best of the run as it was written", () => {
    const by = improvedBy(rows([
      { score: 30, goal: "min" }, { score: 29, path: "a" }, { score: 29.5, path: "b" }, { score: 28, path: "b" }, { score: 28, path: "a" }, { score: 27, path: "a" }, { score: NaN, path: "c" },
    ]))
    expect([...by]).toEqual([["a", 2], ["b", 1]])
  })
  test("a result from outside and a row taken back improve nothing", () => {
    const by = improvedBy(rows([
      { score: 30, goal: "min" }, { score: 20, path: "a", origin: "reference", source: "a leaderboard" }, { score: 25, path: "b" }, { retracts: 3, note: "wrong file" }, { score: 29, path: "c" },
    ]))
    expect([...by]).toEqual([["c", 1]])
  })
  test("a result from outside that is held moves the best and is no gain of the line that wrote its row: what is made from it is", () => {
    const by = improvedBy(rows([
      { score: 30, goal: "min" }, { score: 20, path: "a", origin: "outside", source: "a public file" }, { score: 25, path: "b" }, { score: 19, path: "c", note: "made from the public file" },
    ]))
    expect([...by]).toEqual([["c", 1]])
  })
  test("no score file, no gains", () => { expect(improvedBy(undefined).size).toBe(0) })
})

import { linesRows, mapDots, pathAt } from "../src/ui/kit/lines-view"
import { dotsPlace, rasterDots } from "../src/ui/kit/raster"

describe("the Analytics page", () => {
  const now = T0 + 5 * 60 * MIN
  const wide = (rows: ReturnType<typeof linesRows>) => Math.max(...rows.map(r => Bun.stringWidth(r.parts.map(p => p.t).join(""))))
  const said = (rows: ReturnType<typeof linesRows>) => rows.map(r => r.parts.map(p => p.t).join("").trimEnd())
  test("two rows for a line, and under the chosen one a row for each of its paths", () => {
    const x = linesOf(eight()), rows = linesRows(x, 1, 100, now)
    expect(rows.length).toBe(4 * 2 + 3)
    expect(rows.filter(r => r.chosen).map(r => r.path)).toEqual([undefined, undefined, "anneal-c", "anneal-b", "anneal-a"])
    const text = said(rows)
    expect(text[0]).toStartWith("  ● tile-c and 2 before it")
    expect(text[0]).toEndWith("at work: tile-c")
    expect(text[2]).toStartWith("▌ · anneal-c and 2 before it")
    expect(text[3]).toBe("▌   " + "█".repeat(11) + "░ 900 attempts, 90% of all · 2 of its paths improved the best")
    expect(text[4]).toContain("★ anneal-c")
    expect(text[4]).toContain("200 attempts · 1 a new best · nearest before it: anneal-")
    expect(text[5]).not.toContain("★")
  })
  test("no row is wider than its place, at any width", () => {
    const x = linesOf(eight())
    for (const w of [24, 30, 40, 44, 52, 60, 78, 100, 140]) for (const chosen of [0, 1, 3]) expect(wide(linesRows(x, chosen, w, now))).toBeLessThanOrEqual(w)
  })
  test("in a narrow place the facts are said in fewer words and not cut", () => {
    const x = linesOf(eight()), text = said(linesRows(x, 3, 58, now))
    expect(text[3]).toEndWith("900 attempts, 90% · 2 improved the best")
    expect(text.join("\n")).not.toContain("improved the b…")
  })
  test("the dots: the chosen line in its colour and on top, a line around a path that improved the best", () => {
    const x = linesOf(eight()), dots = mapDots(x, 1, { radius: 4, plain: [90, 90, 90], chosen: [0, 200, 200], ring: [255, 255, 255] })
    expect(dots.length).toBe(8)
    expect(dots.slice(-3).every(d => d.fill[1] === 200)).toBe(true)
    expect(dots.slice(0, 5).every(d => d.fill[0] === 90)).toBe(true)
    expect(dots.filter(d => d.ring).length).toBe(2)
    expect(dots.filter(d => d.ring).every(d => d.r > 4)).toBe(true)
  })
  test("a click on the map finds the path whose dot is there, and none where there is no dot", () => {
    const x = linesOf(eight()), W = 400, H = 300, at = dotsPlace(W, H, 6)
    // two tasks that say nearly the same lie nearly on one spot: the click finds the dot that is nearest to it
    const far = (i: number, px: number, py: number) => Math.hypot(at.left + x.at[i]![0] * at.size - px, at.top + (1 - x.at[i]![1]) * at.size - py)
    x.at.forEach(([ax, ay], i) => {
      const px = at.left + ax * at.size + 1, py = at.top + (1 - ay) * at.size - 1, found = pathAt(x, px, py, W, H, 10, 6)
      expect(found).toBeDefined()
      expect(far(found!, px, py)).toBeLessThanOrEqual(far(i, px, py))
    })
    expect(pathAt(x, -500, -500, W, H, 10, 6)).toBeUndefined()
  })
  test("a dot is drawn where it lies, round, and never stretched", () => {
    const W = 60, H = 40, px = rasterDots({ width: W, height: H, background: [0, 0, 0], pad: 4, dots: [{ x: 0, y: 0, r: 3, fill: [255, 0, 0] }, { x: 1, y: 1, r: 3, fill: [0, 255, 0] }] })
    const at = dotsPlace(W, H, 4), red = (x: number, y: number) => px[(Math.round(y) * W + Math.round(x)) * 4]!, green = (x: number, y: number) => px[(Math.round(y) * W + Math.round(x)) * 4 + 1]!
    // up is up: the first lies at the lower left of the square in the middle, the second at its upper right
    expect(red(at.left, at.top + at.size - 1)).toBeGreaterThan(200)
    expect(green(at.left + at.size - 1, at.top)).toBeGreaterThan(200)
    expect(red(W / 2, H / 2)).toBe(0)
    expect(at.size).toBe(32)
  })
})

describe("what a request for paths added, by what the tasks say", () => {
  test("a path that joins a line is said with what the line took and brought, and one like none before it begins a line", () => {
    const x = linesOf([...eight(), path("anneal-d", ANNEAL + " with reheating between the cooling runs", 200, { atWork: true }), path("net-a", "Gather photographs of honeycomb cells and measure how bees close a gap between two combs", 200, { atWork: true })])
    const said = alikeSaid(x, ["anneal-d", "net-a"])
    expect(said).toStartWith("By what their tasks say (roguescientist lines): ")
    expect(said).toContain("anneal-d joins the line of work of anneal-c and 2 before it: 900 attempts, 90% of all by paths so far, and 2 of its paths improved the best.")
    expect(said).toContain("net-a begins a line of work of its own.")
    expect(said).not.toContain("—")
  })
  test("the first paths of a run are said by the lines they fall into, and a name that is no path says nothing", () => {
    const x = linesOf([path("a", ANNEAL + " for small counts", 0), path("b", ANNEAL + " for large counts", 0), path("c", TILE, 0)])
    const said = alikeSaid(x, ["a", "b", "c"])
    expect(said).toContain("a and b begin a line of work together.")
    expect(said).toContain("c begins a line of work of its own.")
    expect(alikeSaid(x, ["nobody"])).toBe("")
  })
  test("a line of one earlier path is named by that path", () => {
    const x = linesOf([...eight(), path("proof-b", "Prove a lower bound for the side of the box by a counting argument on the area", 200)])
    expect(alikeSaid(x, ["proof-b"])).toBe("By what their tasks say (roguescientist lines): proof-b joins the line of work of proof: 0 attempts so far, and it has not improved the best.")
  })
})
