import { expect, test } from "bun:test"
import { mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Feed } from "../src/board/feed"
import { SCORE_FILE } from "../src/core/name"
import { attemptTurns, attemptsLine, attemptsOf, foldRepeats, gainText, plainWords, scoreDigits, scoreText, splitNote, standing, tellApart, writerOf, type Attempts } from "../src/ui/kit/attempts"
import type { Item } from "../src/core/types"

async function read(lines: string[]) {
  const dir = mkdtempSync(join(tmpdir(), "roguescientist-attempts-"))
  writeFileSync(join(dir, SCORE_FILE), lines.join("\n") + "\n")
  const feed = new Feed(dir)
  await feed.refresh([SCORE_FILE])
  return attemptsOf(feed.data(SCORE_FILE))
}
const row = (time: number, score: number | string, note: string) => `{"time": ${time}, "score": ${score}, "goal": "min", "baseline": 30, "name": "Squares", "note": ${JSON.stringify(note)}}`

test("a score file is read as attempts: a new best, a tie, a worse one, one that failed, one taken back", async () => {
  const a = (await read([
    row(1_800_000_000, 28.9, "Axis-aligned grid: the reproducible start"),
    row(1_800_000_060, 28.0, "Exact-decimal motif (job-1)"),
    row(1_800_000_120, 25.0, "Original diagonal belt"),
    `{"retracts": 3, "note": "the checker rejected 161 puzzles"}`,
    row(1_800_000_180, 28.0, "Corner search; 192 starts"),
    row(1_800_000_240, 28.5, "Strip sweep"),
    row(1_800_000_300, "NaN", "Lattice matching: timed out"),
    row(1_800_000_360, 27.25, "Dyadic belt"),
  ]))!
  expect(a.list.map(x => [x.n, x.kind])).toEqual([[1, "best"], [2, "best"], [3, "out"], [5, "tie"], [6, "worse"], [7, "failed"], [8, "best"]])
  // the row that was taken back is not the best, and the steps are counted without it
  expect(a.list.find(x => x.top)?.n).toBe(8)
  expect(a.list[1]!.gain).toBeCloseTo(0.9)
  expect(a.list[6]!.gain).toBeCloseTo(0.75)
  expect(a.list[2]!.why).toContain("taken back: the checker rejected 161 puzzles")
  expect(a.list[0]).toMatchObject({ name: "Axis-aligned grid", detail: "the reproducible start", at: 1_800_000_000_000 })
  expect(a.list[1]).toMatchObject({ name: "Exact-decimal motif", detail: "(job-1)" })
  expect(a).toMatchObject({ title: "Squares", goal: "min", best: 27.25, improved: 2, failed: 1, cut: false, digits: 2 })
  expect(attemptsLine(a)).toBe("best 27.25 · 7 tried · 2 improved · 1 failed")
})

test("a best within the noise of the measure is listed with its score and is no new best", async () => {
  const noisy = (time: number, score: number, note: string, more = "") => `{"time": ${time}, "score": ${score}, "goal": "max", "name": "AUC"${more}, "note": ${JSON.stringify(note)}}`
  const a = (await read([
    noisy(1_800_000_000, 0.8419, "Baseline: the first model", ', "noise": 0.0004'),
    noisy(1_800_000_060, 0.8425, "Wider model"),
    noisy(1_800_000_120, 0.8426, "Seed 7 of the wider model"),
    noisy(1_800_000_180, 0.8420, "Fewer trees"),
    noisy(1_800_000_240, 0.8428, "Seed 11 of the wider model"),
    noisy(1_800_000_300, 0.84295, "Target encoding"),
  ]))!
  expect(a.list.map(x => [x.n, x.kind, !!x.within])).toEqual([[1, "best", false], [2, "best", false], [3, "worse", true], [4, "worse", false], [5, "worse", true], [6, "best", false]])
  // the gain of a real best is over the last real one, with the small steps before it; those within the noise are not counted as improved
  expect(a.list[5]!.gain).toBeCloseTo(0.00045); expect(a.improved).toBe(2)
  expect(a.list.find(x => x.top)?.n).toBe(6)
  // the best that stands may itself lie within the noise: it is the top row, and says so
  const top = (await read([noisy(1_800_000_000, 0.8419, "Baseline", ', "noise": 0.0004'), noisy(1_800_000_060, 0.8425, "Wider model"), noisy(1_800_000_120, 0.8426, "Seed 7")]))!
  expect(top.list[2]).toMatchObject({ top: true, kind: "worse", within: true, score: 0.8426 }); expect(top.best).toBe(0.8426); expect(top.improved).toBe(1)
})

test("the same total added up in another order is a tie, and the best stays the row that reached it", async () => {
  const rows = [
    row(1_800_000_000, 28.9, "Grid"),
    row(1_800_000_060, 22.08151351088039, "Merge of the public register"),
    row(1_800_000_120, 22.08151351088036, "The same merge, added in another order"),
  ]
  const same = (await read(rows))!
  expect(same.list.map(x => x.kind)).toEqual(["best", "best", "tie"])
  expect(same.list.find(x => x.top)?.n).toBe(2)
  expect(same).toMatchObject({ best: 22.08151351088039, improved: 1 })
  // a gain in the ninth digit is a gain
  const gained = (await read([...rows, row(1_800_000_180, 22.0815135, "One layout shorter")]))!
  expect(gained.list.map(x => x.kind)).toEqual(["best", "best", "tie", "best"])
  expect(gained.list.find(x => x.top)?.n).toBe(4)
})

test("a file with no goal, or no file at all, has no attempts", async () => {
  expect(await read([`{"time": 1800000000, "score": 3}`])).toBeUndefined()
  expect(attemptsOf({ runs: [], more: 0 })).toBeUndefined()
})

test("scores are written with the decimals that tell them apart, and a step too small for them is said to be smaller", () => {
  expect(tellApart([25.6164, 25.6310, 24.4])).toBe(2)
  expect(tellApart([1, 2, 3])).toBe(0)
  expect(tellApart([0.12345678, 0.12345679])).toBe(6)
  expect(scoreDigits([28.9, 28, 27.25])).toBe(2)
  expect(scoreDigits([0.8123, 0.79])).toBe(4)
  expect(scoreDigits([120, 98, 77])).toBe(0)
  expect(scoreDigits([1234.5, 1200.25])).toBe(0)
  expect(scoreDigits([6369.756519, 923.2081908, 816.8560392])).toBe(1)
  expect(scoreText(24.4333335, 4)).toBe("24.4333")
  expect(gainText(0.029, 4, "min")).toBe("▼0.0290")
  expect(gainText(0.00001, 4, "min")).toBe("▼<0.0001")
  expect(gainText(1.5, 1, "max")).toBe("▲1.5")
})

test("a note is a name and the rest", () => {
  expect(splitNote("Two-wall grid frame: 13981 tests, 10 improved")).toEqual({ name: "Two-wall grid frame", detail: "13981 tests, 10 improved" })
  expect(splitNote("baseline")).toEqual({ name: "baseline", detail: "" })
  expect(splitNote("")).toEqual({ name: "", detail: "" })
})

test("an attempt belongs to the turn that was running when its row was written", () => {
  const at = 1_800_000_000_000
  const items = [
    { id: "u1", kind: "user", ts: at - 60_000, text: "Start", source: "user" },
    { id: "a1", kind: "assistant", ts: at + 5_000, text: "**Done.** See [the file](best.csv).\n\n```roguescientist\n{\"type\":\"board\"}\n```" },
    { id: "u2", kind: "user", ts: at + 30_000, text: "Again", source: "user" },
    { id: "a2", kind: "assistant", ts: at + 90_000, text: "Second answer with `code`." },
  ] as unknown as Item[]
  const list = [{ n: 1, at, kind: "best", top: false, name: "a", detail: "" }, { n: 2, at: at + 60_000, kind: "best", top: true, name: "b", detail: "" }, { n: 3, kind: "tie", top: false, name: "no time", detail: "" }, { n: 4, at: at - 600_000, kind: "tie", top: false, name: "before", detail: "" }] as any
  const turns = attemptTurns(items, list)
  expect(turns.get(1)).toEqual({ startId: "u1", answerId: "a1", said: "Done. See the file." })
  expect(turns.get(2)).toEqual({ startId: "u2", answerId: "a2", said: "Second answer with code." })
  expect(turns.has(3)).toBe(false)
  expect(turns.has(4)).toBe(false)
  expect(plainWords("# Title\n\ntext")).toBe("Title\n\ntext")
})

test("how an experiment stands is one line: the best, how far from the start, how much was tried", () => {
  const row = (n: number, score: number | undefined, kind: "best" | "failed", gain?: number) => ({ n, kind, score, gain, top: false, name: "x", detail: "" })
  const base = { title: "Tour length", goal: "min" as const, tried: 4, improved: 2, failed: 1, unscored: 0, cut: false, digits: 1 }
  const a: Attempts = { ...base, best: 816.856, list: [row(1, 6369.7565, "best"), row(2, 923.208, "best", 5446.5), row(3, undefined, "failed"), row(4, 816.856, "best", 106.4)] }
  expect(standing(a)).toEqual({ best: "816.9", rest: "down 87.2% from 6,369.8 · 4 tried · 1 failed" })
  // attempts that came with no score did not fail, and are said apart
  expect(standing({ ...a, tried: 9, unscored: 5 }).rest).toBe("down 87.2% from 6,369.8 · 9 tried · 1 failed · 5 with no score")
  expect(attemptsLine({ ...a, tried: 9, failed: 0, unscored: 5 })).toContain("9 tried · 2 improved · 5 with no score")
  // a small step keeps the figures that say it, and a higher-is-better score went up
  expect(standing({ ...a, goal: "max", best: 6400, failed: 0, digits: 0 }).rest).toBe("up 0.47% from 6,370 · 4 tried")
  // of a long file the first attempts are not held: nothing is said about where it began
  expect(standing({ ...a, cut: true }).rest).toBe("4 tried · 1 failed")
  // one attempt has moved nowhere, and none that counts has no best
  expect(standing({ ...a, best: 6369.7565, list: a.list.slice(0, 1), tried: 1, failed: 0 })).toEqual({ best: "6,369.8", rest: "1 tried" })
  expect(standing({ ...a, best: undefined, list: [row(1, undefined, "failed")], tried: 1 })).toEqual({ best: "", rest: "no score that counts yet · 1 tried · 1 failed" })
})

test("the repeats of one attempt are one row of the list, and a new best is never folded", () => {
  const row = (n: number, name: string, kind: "best" | "tie" | "worse" | "failed", score?: number, top = false) => ({ n, kind, score, top, name, detail: "" })
  // newest first, as the list is shown
  const order = [row(9, "Ruin and rebuild", "tie", 812.1), row(8, "Ruin and rebuild", "worse", 815), row(7, "Ruin and rebuild", "failed"), row(6, "Ruin and rebuild", "best", 812.1, true), row(5, "Ruin and rebuild", "worse", 820), row(4, "Insertion", "worse", 819.6), row(3, "Two-edge swaps", "best", 816.9)]
  const folded = foldRepeats(order, "min")
  expect(folded.map(a => [a.n, a.name, a.times ?? 1, a.since])).toEqual([[9, "Ruin and rebuild", 3, 7], [6, "Ruin and rebuild", 1, undefined], [5, "Ruin and rebuild", 1, undefined], [4, "Insertion", 1, undefined], [3, "Two-edge swaps", 1, undefined]])
  expect(folded[0]).toMatchObject({ kind: "tie", score: 812.1 }) // the best of the three
  // two searches that write their rows in turns are two rows, not one for every row
  const turns = foldRepeats([row(6, "A", "tie", 5), row(5, "B", "worse", 6), row(4, "A", "tie", 5), row(3, "B", "worse", 7), row(2, "X", "best", 5), row(1, "A", "worse", 9)], "min")
  expect(turns.map(a => [a.n, a.name, a.times ?? 1])).toEqual([[6, "A", 2], [5, "B", 2], [2, "X", 1], [1, "A", 1]])
  // when higher is better, the higher of them is shown
  expect(foldRepeats([row(2, "a", "worse", 0.5), row(1, "a", "worse", 0.7)], "max")[0]).toMatchObject({ n: 2, score: 0.7, times: 2, since: 1 })
})

test("a row is marked by who wrote it: the path it names, or the lead for a row that names none, never the first of those at work", () => {
  const lead = { title: "solve squares in squares", agent: "GPT via Codex" }
  const haiku = { title: "↳ haiku · Choose and test ideas", agent: "Claude subscription", lead: { id: "s1" } }
  const construction = { title: "↳ construction · Develop and test", agent: "GPT via Codex", lead: { id: "s1" } }
  expect(writerOf([lead])).toBe("GPT via Codex")
  expect(writerOf([haiku, construction, lead], "construction")).toBe("GPT via Codex")
  expect(writerOf([haiku, construction, lead], "haiku")).toBe("Claude subscription")
  expect(writerOf([haiku, construction, lead])).toBe("GPT via Codex")
  // several paths at work and nothing that says whose row it is: no mark, not a wrong one
  expect(writerOf([haiku, construction])).toBeUndefined()
  expect(writerOf([haiku, construction, lead], "a path that is gone")).toBeUndefined()
  expect(writerOf([])).toBeUndefined()
})

test("a number reported outside keeps its number and is not one taken back, and a row carries the path it names", async () => {
  const a = (await read([
    row(1_800_000_000, 28.9, "Grid: the start"),
    `{"time": 1800000060, "score": 22.07, "goal": "min", "origin": "reference", "source": "a public notebook", "note": "Published bank: reported by its author"}`,
    `{"time": 1800000120, "score": 28.5, "goal": "min", "path": "construction", "note": "Contact insertion: no change"}`,
  ]))!
  expect(a.list[1]).toMatchObject({ kind: "out", reported: true, score: 22.07 })
  expect(a.list.find(x => x.top)?.n).toBe(3)
  expect(a.list[2]).toMatchObject({ kind: "best", path: "construction" })
  expect(a.list[0]!.reported).toBeUndefined(); expect(a.list[0]!.path).toBeUndefined()
})

test("a result from outside that is held here counts like any attempt, and the row and the headline say where it is from", async () => {
  const a = (await read([
    row(1_800_000_000, 28.9, "Grid: the start"),
    `{"time": 1800000060, "score": 22.07, "goal": "min", "origin": "outside", "source": "a public notebook", "note": "Published bank: replayed here"}`,
    `{"time": 1800000120, "score": 28.5, "goal": "min", "path": "construction", "note": "Contact insertion: no change"}`,
  ]))!
  expect(a.list[1]).toMatchObject({ kind: "best", outside: true, top: true, score: 22.07 }); expect(a.list[1]!.reported).toBeUndefined()
  expect(a.best).toBe(22.07)
  expect(a.list[2]).toMatchObject({ kind: "worse", path: "construction" }); expect(a.list[2]!.outside).toBeUndefined()
  expect(standing(a).rest.startsWith("from outside · ")).toBe(true)
  expect(attemptsLine(a).startsWith("best 22.07 from outside · ")).toBe(true)
  // what was made from it is the best like any other, and nothing then says "from outside" of the best
  const b = (await read([
    row(1_800_000_000, 28.9, "Grid: the start"),
    `{"time": 1800000060, "score": 22.07, "goal": "min", "origin": "outside", "source": "a public notebook", "note": "Published bank: replayed here"}`,
    `{"time": 1800000120, "score": 22.01, "goal": "min", "note": "Made from the published bank: three squares moved"}`,
  ]))!
  expect(b.list.find(x => x.top)).toMatchObject({ n: 3, kind: "best" }); expect(standing(b).rest.includes("from outside")).toBe(false)
})

test("many rows of one path that have no score are one row of the list, and a few stay as they are", () => {
  const none = (n: number, name: string, path?: string) => ({ n, kind: "failed" as const, top: false, name, detail: "", ...(path ? { path } : {}) })
  const best = { n: 2, kind: "best" as const, score: 22.07, top: true, name: "Clearance removed", detail: "" }
  // newest first: six trial rows of one path under six names, two failed attempts of another, one of the lead, then the best
  const order = [none(11, "base 813->756", "family"), none(10, "swap 817->760", "family"), none(9, "Tilted shelves", "shelves"), none(8, "base 378->339", "family"), none(7, "check failed"), none(6, "swap 931->870", "family"), none(5, "MILP", "shelves"), none(4, "base 756->701", "family"), none(3, "swap 872->933", "family"), best, none(1, "first try", "family")]
  const folded = foldRepeats(order, "min")
  expect(folded.map(a => [a.n, a.name, a.times ?? 1, a.since])).toEqual([[11, "family: rows with no score", 6, 3], [9, "Tilted shelves", 1, undefined], [7, "check failed", 1, undefined], [5, "MILP", 1, undefined], [2, "Clearance removed", 1, undefined], [1, "first try", 1, undefined]])
  expect(folded[0]!.detail).toBe("base 813->756")
})
