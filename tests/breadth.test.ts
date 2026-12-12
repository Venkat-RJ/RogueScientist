import { describe, expect, test } from "bun:test"
import { breadthOf, breadthRows, freshScores } from "../src/ui/kit/breadth"
import { linesOf, type LinePath } from "../src/board/lines"
import { readScore } from "../src/ui/kit/board"
import type { Direction } from "../src/board/directions"

const read = (rows: object[]) => readScore(rows.map((row, i) => ({ n: i + 1, row: row as Record<string, unknown> })))
const path = (name: string, task: string, rows: number, started: number): LinePath => ({ name, task, started, atWork: false, rows, improved: 0 })
const direction = (name: string, o: Partial<Direction> = {}): Direction => ({ name, field: "physics", said: "try it", by: ["think-1"], first: 1, taken: [], ...o })

describe("how many attempts gave a score the record did not hold", () => {
  test("a score written again is not new, a result from outside is known and is no attempt, a row with no score is not counted", () => {
    const got = freshScores(read([
      { goal: "min", score: 23.7, note: "grid" },
      { score: 23.7, note: "grid again" },
      { score: 22.9, note: "tilted" },
      { score: 21.5, note: "published", origin: "reference", source: "an atlas" },
      { score: 21.5, note: "the published one, loaded" },
      { note: "a kick that changed nothing" },
      { score: NaN, note: "crashed" },
      { score: 22.1, note: "squeezed" },
    ]))
    expect(got).toEqual({ n: 3, scored: 5 })
    // one that is held here is known too, and is no attempt: the score it brought is not new when it is written again
    expect(freshScores(read([
      { goal: "min", score: 23.7, note: "grid" },
      { score: 21.5, note: "published, replayed here", origin: "outside", source: "an atlas" },
      { score: 21.5, note: "the published one, loaded" },
      { score: 21.4, note: "made from the published one" },
    ]))).toEqual({ n: 2, scored: 3 })
  })
  test("nothing before an attempt has a score", () => {
    expect(freshScores(undefined)).toBeUndefined()
    expect(freshScores(read([{ note: "looked at the task" }]))).toBeUndefined()
  })
})

describe("the row at the head of the attempts", () => {
  const lines = linesOf([
    path("kick-a", "kick the packing and squeeze it with random restarts", 30, 1),
    path("kick-b", "kick the packing harder and squeeze it again with restarts", 30, 2),
    path("lattice", "enumerate lattice tilings by integer programming", 30, 3),
    path("jam", "simulate jamming of hard squares under slow compression", 10, 4),
  ])
  const scores = read([{ goal: "min", score: 3 }, { score: 3 }, { score: 2 }, { score: 2 }])
  test("says the spread, the directions with no answer and the new scores, as counts", () => {
    const b = breadthOf(lines, [direction("jamming physics"), direction("lattice codes", { taken: ["lattice"] }), direction("annealing", { aside: { why: "tried in June", at: 2 } })], scores)
    expect(b.spread!.lines).toBe(lines.lines.length)
    expect(b.directions).toEqual({ open: 1, all: 3 })
    expect(b.fresh).toEqual({ n: 2, scored: 4 })
    const rows = breadthRows(b, 120)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatch(/^Spread \d(\.\d)? of \d lines · 1 of 3 directions with no answer · 2 of 4 attempts gave a score not seen before$/)
  })
  test("on two rows where one is too narrow, then in fewer words, and the spread stays to the last", () => {
    const b = breadthOf(lines, [direction("jamming physics")], scores)
    // a Board of 60 columns: every figure in full, the third on a row of its own
    const two = breadthRows(b, 58)
    expect(two).toHaveLength(2)
    expect(two[0]).toMatch(/^Spread [\d.]+ of \d lines · 1 of 1 direction with no answer$/)
    expect(two[1]).toBe("2 of 4 attempts gave a score not seen before")
    for (const row of two) expect(row.length).toBeLessThanOrEqual(58)
    // narrower: the short words, on two rows
    expect(breadthRows(b, 44)).toEqual([expect.stringMatching(/^Spread [\d.]+ of \d lines$/), "1 of 1 direction open · 2 of 4 scores new"])
    expect(breadthRows(b, 24)).toEqual([expect.stringMatching(/^Spread [\d.]+ of \d lines$/)])
    expect(breadthRows(b, 10)).toEqual([])
  })
  test("one agent alone has no lines: the row says what there is, and nothing before a score", () => {
    expect(breadthRows(breadthOf(undefined, [], scores), 80)).toEqual(["2 of 4 attempts gave a score not seen before"])
    expect(breadthRows(breadthOf(linesOf([path("only", "one task", 5, 1)]), [], scores), 80)).toEqual(["2 of 4 attempts gave a score not seen before"])
    expect(breadthRows(breadthOf(undefined, [], undefined), 80)).toEqual([])
  })
  test("one line holding every attempt reads 1", () => {
    const one = linesOf([path("a", "kick the packing and squeeze", 40, 1), path("b", "enumerate lattice tilings by integer programming", 0, 2), path("c", "simulate jamming of hard squares", 0, 3)])
    expect(breadthRows(breadthOf(one, [], undefined), 80)).toEqual([`Spread 1 of ${one.lines.length} lines`])
  })
})
