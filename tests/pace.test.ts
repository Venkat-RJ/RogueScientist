/**
 * The pace of a best score (src/board/pace.ts): what it gained in the time worked, with every measure read from the
 * run's own record, and what follows from a slow stretch where the standstill is said (src/board/keep.ts).
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { writeFileSync } from "node:fs"
import { join } from "node:path"
import { paceNow, paceWords, rowTime, type Pace } from "../src/board/pace"
import { goalStands } from "../src/board/keep"
import { bestScore } from "../src/board/goal"
import { gainSaid, sameStand, standStep, stoodAgain, stoodSaid, type StoodTold } from "../src/board/stood"
import { goneOf, paceRound, paceWith } from "../src/board/plateau"
import { againMs } from "../src/collab/second"
import { PATH_MINUTES } from "../src/core/handoff"
import { record, seenTimes } from "../src/board/provenance"
import { SCORE_FILE } from "../src/core/name"
import { readScore } from "../src/board/score"
import { tempDir } from "./helpers"

const h = 3_600_000, m = 60_000, t0 = new Date(2026, 11, 12, 10, 0, 0).getTime()
type Row = [minutes: number, score: number, path?: string]
const rowsOf = (rows: Row[], time: (min: number, i: number) => unknown = min => t0 + min * m) => rows.map(([min, score, path], i) => ({ n: i + 1, row: { score, time: time(min, i), ...(i === 0 ? { goal: "min" } : {}), ...(path ? { path } : {}) } as Record<string, unknown> }))
const read = (rows: Row[]) => readScore(rowsOf(rows))
/** The best of others is 100. A first hour that goes from 1,000 to 210 in five steps, and then one point every ten minutes. */
const run: Row[] = [[0, 1000], [10, 400, "a"], [20, 300, "b"], [30, 250, "b"], [40, 220, "c"], [50, 210, "c"], ...Array.from({ length: 13 }, (_, i): Row => [60 + i * 10, 209 - i, "c"])]
const at = (rows: Row[], min: number, o: Partial<Parameters<typeof paceNow>[1]> = {}) => paceNow(read(rows.filter(r => r[0] <= min)), { since: t0, now: t0 + min * m, round: h, target: 100, others: true, ...o })

const was = process.env.ROGUESCIENTIST_HOME
beforeEach(() => { process.env.ROGUESCIENTIST_HOME = tempDir("roguescientist-pace-home-") })
afterEach(() => { if (was === undefined) delete process.env.ROGUESCIENTIST_HOME; else process.env.ROGUESCIENTIST_HOME = was })

describe("the pace of a best score", () => {
  test("the slow stretch is the longest one that ends now and stayed under the pace the way still to go needs", () => {
    // After 3 h 05 min the best is 197 and 97 are still to go: the pace that covers them in as long again is 31.5 an
    // hour. From 10:30 on the best gained 53 in 2 h 35 min, 20.5 an hour. From 10:20 on it gained 103: that is the pace.
    const p = at(run, 185)!
    expect(p).toMatchObject({ worked: 185 * m, way: 97, others: 100, from: t0 + 30 * m, for: 155 * m, was: 250, gained: 53, steps: 15, attempts: 15, wait: 10 * m, stands: true, round: h })
    expect(Math.round(p.takes! / m)).toBe(284)
    // the equal time before it reaches back to where the goal began, and is shorter for it
    expect(p.before).toEqual({ for: 30 * m, gained: 750, steps: 3 })
    // of the 18 steps of both, one made half of what they gained
    expect(p.big).toMatchObject({ of: 18, n: 1, least: 600, last: { n: 2, at: t0 + 10 * m, size: 600, to: 400, path: "a" }, by: [{ path: "a", n: 1 }] })
    expect(paceWords(p, 197, t0 + 185 * m)).toBe('The best score has been slow for 2h 35m of work: it was 250 at 10:30 and is 197 now, 53 in 15 steps, after 15 attempts. That is 20.5 an hour: at that pace the way to the best result known of others, 100, takes 4h 43m, and the goal has been worked on for 3h 05m. In the 30m 00s of work before that it gained 750 in 3 steps. 1 of the 18 steps of both stretches made half of what was gained in them: a step of 600, written at 10:10, 2h 55m ago, by path "a". roguescientist goal says how the goal stands.')
  })
  test("it says something once it is as long as a research path has, and not before", () => {
    expect(at(run, 80)).toMatchObject({ from: t0 + 30 * m, for: 50 * m, stands: false })
    expect(at(run, 95)).toMatchObject({ from: t0 + 30 * m, for: 65 * m, stands: true })
    // where a path has two hours, it is two hours
    expect(at(run, 95, { round: 2 * h })).toMatchObject({ for: 65 * m, stands: false })
    expect(at(run, 155, { round: 2 * h })).toMatchObject({ stands: true })
  })
  test("one small gain does not end it, and gains that bring the whole stretch back to the pace do", () => {
    expect(at([...run, [186, 190, "c"]], 187)).toMatchObject({ from: t0 + 30 * m, was: 250, gained: 60, steps: 16, stands: true })
    // a step of 47: from 10:30 on the best has now gained 100 in 2 h 37 min, and 50 are still to go
    expect(at([...run, [186, 150, "d"]], 187)).toMatchObject({ from: t0 + 186 * m, for: 1 * m, gained: 0, steps: 0, stands: false })
  })
  test("where a task brings a gain every three hours, a quiet time no longer than that is no news", () => {
    const slow: Row[] = [[0, 1000], [180, 800, "a"], [360, 600, "a"], [540, 400, "a"], [600, 410, "a"], [700, 405, "a"]]
    // an hour after the last gain: the time before it holds no other gain, only the wait for this one
    expect(at(slow, 600, { target: 0 })).toMatchObject({ from: t0 + 540 * m, for: 60 * m, wait: 60 * m, stands: false })
    expect(at(slow, 710, { target: 0 })).toMatchObject({ from: t0 + 540 * m, for: 170 * m, wait: 170 * m, stands: false })
    // longer than the task has waited for a gain before, and under the pace over the last two waits together
    expect(at(slow, 740, { target: 0 })).toMatchObject({ from: t0 + 360 * m, for: 380 * m, gained: 200, steps: 1, wait: 180 * m, attempts: 3, stands: true })
    // with no attempt written in it, a stretch says nothing: nothing was tried
    expect(at(slow.slice(0, 4), 760, { target: 0 })).toMatchObject({ attempts: 1, stands: true })
    expect(at([[0, 1000], [10, 300, "a"]], 80)).toMatchObject({ from: t0 + 10 * m, for: 70 * m, wait: 10 * m, attempts: 0, stands: false })
  })
  test("a run that never came near the pace is slow from where its goal began", () => {
    const flat: Row[] = [[0, 1000], [30, 990, "a"], [60, 985, "a"], [90, 980, "b"]]
    const p = at(flat, 120)!
    expect(p).toMatchObject({ from: t0, for: 120 * m, was: 1000, gained: 20, steps: 3, attempts: 3, wait: 0, stands: true })
    expect(p.before).toBeUndefined()
    expect(paceWords(p, 980, t0 + 120 * m)).toBe('The best score has been slow for 2h 00m of work: it was 1,000 at 10:00 and is 980 now, 20 in 3 steps, after 3 attempts. That is 10 an hour: at that pace the way to the best result known of others, 100, takes 88h 00m, and the goal has been worked on for 2h 00m. 1 of the 3 steps since the goal began made half of what was gained in them: a step of 10, written at 10:30, 1h 30m ago, by path "a". roguescientist goal says how the goal stands.')
  })
  test("no pace is read where no score is ahead, and none before anything was scored or worked", () => {
    expect(at(run, 185, { target: undefined })).toBeUndefined()
    expect(at(run, 185, { target: 500 })).toBeUndefined() // passed: against what was gained so far every stretch is slow
    expect(at([], 185)).toBeUndefined()
    expect(paceNow(read(run), { since: t0, now: t0, round: h, target: 100 })).toBeUndefined()
    // a best that was there before the goal began is where the goal starts from, and no gain of it
    expect(paceNow(read(run), { since: t0 + 55 * m, now: t0 + 185 * m, round: h, target: 100 })).toMatchObject({ from: t0 + 55 * m, for: 130 * m, was: 210, gained: 13, steps: 13, stands: true })
    // a score that got worse is no step, and a best inside the noise of the measure is none either
    expect(at([...run, [182, 500, "c"]], 185)).toMatchObject({ gained: 53, steps: 15, attempts: 16 })
    const noisy = readScore(rowsOf(run).map((r, i) => (i === 0 ? { ...r, row: { ...r.row, noise: 5 } } : r)))
    expect(paceNow(noisy, { since: t0, now: t0 + 185 * m, round: h, target: 100 })).toMatchObject({ from: t0 + 30 * m, was: 250, gained: 52, steps: 4, way: 98 }) // 220, 210, 204 and 198: the others lay within 5 of the one before
  })
  test("time is time worked: what the computer slept is in no stretch", () => {
    const gone = (from: number, to: number) => Math.max(0, Math.min(to, t0 + 180 * m) - Math.max(from, t0 + 100 * m))
    expect(at(run, 185, { gone })).toMatchObject({ worked: 105 * m, from: t0 + 30 * m, for: 75 * m, stands: true })
    expect(at(run, 185, { gone: () => 99 * h })).toBeUndefined()
  })
  test("a row is as old as Rogue Scientist's own record says, and not as it says itself", () => {
    // A live run (2026-12-12): one path wrote the time of its clock as the time of Greenwich, five and a half hours
    // ahead, and 170 of 945 rows said no time. Read by what the rows said, every row after such a one was as late.
    const wrong = rowsOf(run, (min, i) => (run[i]![2] === "b" ? new Date(t0 + min * m + 5.5 * h).toISOString() : i % 3 === 2 ? undefined : (t0 + min * m) / 1000))
    const seen = new Map(run.map(([min], i) => [i + 1, t0 + min * m]))
    const o = { since: t0, now: t0 + 185 * m, round: h, target: 100, others: true }
    expect(paceNow(readScore(wrong), { ...o, seen })).toEqual(at(run, 185)!)
    expect(paceNow(readScore(wrong), o)).not.toEqual(at(run, 185)!)
    expect([rowTime(1796767719.5), rowTime(1796767719500), rowTime("2026-12-12T10:00:00Z"), rowTime(undefined)]).toEqual([1796767719500, 1796767719500, Date.UTC(2026, 11, 12, 10), NaN])
    // the ledger is that record: when each row of the file was first seen
    const cwd = tempDir("roguescientist-pace-")
    writeFileSync(join(cwd, SCORE_FILE), '{"score":9,"goal":"min","time":"2031-01-01T00:00:00Z"}\n')
    expect(seenTimes(cwd).size).toBe(0)
    record(cwd, { now: t0, by: () => [] })
    writeFileSync(join(cwd, SCORE_FILE), '{"score":9,"goal":"min","time":"2031-01-01T00:00:00Z"}\n{"score":8}\n')
    record(cwd, { now: t0 + 7 * m, by: () => [] })
    expect([...seenTimes(cwd)]).toEqual([[1, t0], [2, t0 + 7 * m]])
    // where tries are placed in time, a row that was there at the first look has no time of Rogue Scientist's: it
    // was written before, and every such row at that moment stood all its steps to the best in one minute
    expect([...seenTimes(cwd, { watched: true })]).toEqual([[2, t0 + 7 * m]])
  })
  test("the big steps are the fewest that made half of the gain, and who wrote them", () => {
    const steps: Row[] = [[0, 1000], [5, 900, "a"], [10, 890, "b"], [15, 800, "a"], [20, 795], [25, 700, "c"], [30, 690, "b"], ...Array.from({ length: 12 }, (_, i): Row => [40 + i * 10, 689 - i, "b"])]
    const p = at(steps, 155)!
    // 322 gained in 18 steps, all of them under the pace: the steps of 100 and of 95 are more than half
    expect(p.big).toMatchObject({ of: 18, n: 2, least: 95, last: { n: 6, size: 95, path: "c" } })
    expect(p.big!.by).toEqual([{ path: "a", n: 1 }, { path: "c", n: 1 }])
    expect(paceWords(p, 678, t0 + 155 * m)).toContain('2 of the 18 steps since the goal began made half of what was gained in them (1 by path "a", 1 by path "c"): the last of those was a step of 95, written at 10:25, 2h 10m ago, by path "c".')
    // a row that names no path is the one that leads
    const own = at([[0, 1000], [30, 900], [60, 899, "a"], [90, 898, "a"]], 150)!
    expect(paceWords(own, 898, t0 + 150 * m)).toContain("1 of the 3 steps since the goal began made half of what was gained in them: a step of 100, written at 10:30, 2h 00m ago, by the one that leads.")
    // a best that stood with nothing gained says so, and has no pace to say
    const stood = at([[0, 1000], [10, 200, "a"], [20, 205, "a"], [80, 206, "a"]], 90)!
    expect(stood).toMatchObject({ from: t0 + 10 * m, gained: 0, steps: 0, attempts: 2, stands: true })
    expect(stood.takes).toBeUndefined()
    expect(paceWords(stood, 200, t0 + 90 * m)).toStartWith("The best score, 200, has stood for 1h 20m of work: it was written at 10:10, and 2 attempts were written since, none better. The goal has been worked on for 1h 30m. In the 10m 00s of work before that it gained 800 in 1 step.")
    // a score that is no whole number: the three digits that count
    const auc = paceNow(readScore([[0, 0.5], [10, 0.8], [20, 0.80123456], [90, 0.80234567]].map(([min, score], i) => ({ n: i + 1, row: { score, time: t0 + min! * m, ...(i === 0 ? { goal: "max" } : {}) } }))), { since: t0, now: t0 + 100 * m, round: h, target: 0.95 })!
    expect(paceWords(auc, 0.80234567, t0 + 100 * m)).toContain("it was 0.8 at 10:10 and is 0.80234567 now, 0.00235 in 2 steps, after 2 attempts. That is 0.00156 an hour: at that pace the way still to go takes")
  })
})

describe("what follows from a slow stretch", () => {
  const scoreAt = (rows: Row[], min: number): NonNullable<ReturnType<typeof bestScore>> => {
    const r = read(rows.filter(x => x[0] <= min)), p = at(rows, min)
    return { best: r.best!.score, goal: "min", tried: r.tried, since: r.rows.filter(x => x.n > r.best!.n).length, at: rowTime(r.best!.row.time), ...(p ? { pace: p } : {}) }
  }
  test("the standstill is said when the stretch says something, however long the best took to reach", () => {
    // by the measure of before it was due when the best had stood as long as it took to reach, and a gain of one began the count anew
    expect(stoodSaid({ ...scoreAt(run, 95), pace: undefined }, t0, {}, t0 + 95 * m)).toBeUndefined()
    expect(stoodSaid(scoreAt(run, 80), t0, {}, t0 + 80 * m)).toBeUndefined()
    const told: StoodTold = {}
    expect(stoodSaid(scoreAt(run, 95), t0, told, t0 + 95 * m)).toStartWith("The best score has been slow for 1h 05m of work: it was 250 at 10:30 and is 206 now, 44 in 6 steps, after 6 attempts. That is 40.6 an hour: at that pace the way to the best result known of others, 100, takes 2h 36m, and the goal has been worked on for 1h 35m.")
    expect(told).toEqual({ best: 206, slow: t0 + 95 * m, ms: 2 * 65 * m, at: t0 + 95 * m })
    // said again alone when the stretch is twice as long, and not before
    expect(stoodSaid(scoreAt(run, 125), t0, told, t0 + 125 * m)).toBeUndefined()
    expect(told.slow).toBe(t0 + 125 * m)
    expect(stoodSaid(scoreAt(run, 165), t0, told, t0 + 165 * m)).toStartWith("The best score has been slow for 2h 15m of work")
    expect(told.ms).toBe(2 * 135 * m)
    // time away is said where it was left out
    const gone = (from: number, to: number) => Math.max(0, Math.min(to, t0 + 180 * m) - Math.max(from, t0 + 170 * m))
    expect(stoodSaid({ ...scoreAt(run, 185), pace: at(run, 185, { gone })! }, t0, {}, t0 + 185 * m, gone)).toEndWith("by path \"a\". The 10m 00s in which this computer slept or Rogue Scientist was closed since the goal began are not counted. roguescientist goal says how the goal stands.")
  })
  test("one look: the long round of minds with the first sentence, a few lines of everyone each hour after, as one standstill", () => {
    const o = { asked: undefined as number | undefined, every: h, thinks: false, paths: true, hears: true }
    const told: StoodTold = {}
    expect(standStep(scoreAt(run, 80), t0, told, o, t0 + 80 * m)).toBeUndefined()
    const first = standStep(scoreAt(run, 95), t0, told, o, t0 + 95 * m)!
    expect(first).toMatchObject({ ask: "long", alone: true }); expect(first.fact).toStartWith("The best score has been slow for 1h 05m of work")
    // no second sentence and no second round within the hour
    expect(standStep(scoreAt(run, 125), t0, told, { ...o, asked: t0 + 96 * m }, t0 + 125 * m)).toBeUndefined()
    // an hour after the minds were heard: a few lines of everyone, with the sentence as it is now
    const again = standStep(scoreAt(run, 157), t0, told, { ...o, asked: t0 + 96 * m }, t0 + 157 * m)!
    expect(again).toMatchObject({ ask: "short", alone: false }); expect(again.fact).toStartWith("The best score has been slow for 2h 07m of work")
    expect(stoodAgain(scoreAt(run, 157), t0, {}, undefined, h, t0 + 157 * m)).toBeUndefined() // nothing was said yet: no round
    // The pace is back for a while and then falls again: within the time of a research path it is the same standstill,
    // with no long round a second time.
    const back: Row[] = [...run, [186, 150, "d"], ...Array.from({ length: 9 }, (_, i): Row => [196 + i * 10, 149 - i, "c"])]
    expect(scoreAt(back, 187).pace).toMatchObject({ stands: false })
    expect(standStep(scoreAt(back, 187), t0, told, { ...o, asked: t0 + 158 * m }, t0 + 187 * m)).toBeUndefined()
    expect(told.slow).toBe(t0 + 157 * m)
    // (the order of the work holds nothing back while the pace is back: sameStand reads the score as it is)
    expect(sameStand(scoreAt(back, 187), told)).toBe(false)
    expect(sameStand(scoreAt(run, 157), told)).toBe(true)
    // Longer than that, and it has ended: what was said is forgotten, and a slow stretch after it is a new standstill.
    expect(standStep(scoreAt(back, 230), t0, told, o, t0 + 230 * m)).toBeUndefined()
    expect(told.slow).toBeUndefined(); expect(told.ms).toBeUndefined()
    const next = standStep(scoreAt(back, 275), t0, told, o, t0 + 275 * m)!
    expect(next).toMatchObject({ ask: "long", alone: true }); expect(next.fact).toStartWith("The best score has been slow for 1h 29m of work: it was 150 at 13:06 and is 142 now")
    // a standstill said by the measure of before goes on as this one: no long round for the same standstill twice
    const old: StoodTold = { best: 206, ms: 10 * m, at: t0 + 70 * m }
    expect(standStep(scoreAt(run, 95), t0, old, { ...o, asked: t0 + 71 * m }, t0 + 95 * m)).toBeUndefined()
    expect(old).toMatchObject({ best: 206, slow: t0 + 95 * m, ms: 2 * 65 * m })
  })
  test("inside a slow stretch a gain begins a turn of the one that leads only when it is one of the big steps", () => {
    const score = scoreAt(run, 185)
    expect(score.pace!.big!.least).toBe(600)
    const small = { ...score, gained: { n: 19, score: 197, from: 205, at: t0 + 180 * m, path: "c" } }
    expect(gainSaid(small, { n: 12 })).toBeUndefined()
    // the same gain where no slow stretch stands is said, as before
    expect(gainSaid({ ...small, pace: { ...score.pace!, stands: false } }, { n: 12 })).toStartWith('A real gain: path "c" wrote a score of 197 (row 19, at 13:00), and the last real gain before it was 205.')
    expect(gainSaid({ ...small, pace: undefined }, { n: 12 })).toBeDefined()
    // and a step as big as the ones that made half of the gain is said inside one too
    expect(gainSaid({ ...score, gained: { n: 19, score: 197, from: 800, at: t0 + 180 * m, path: "c" } }, { n: 12 })).toStartWith('A real gain: path "c" wrote a score of 197')
    // said or not, it is not looked at again
    const seen = { n: 12 }
    gainSaid(small, seen); expect(seen.n).toBe(19)
  })
  test("a best that stands is timed by when Rogue Scientist saw its rows: a row that says a time ahead of the clock holds no plateau back", () => {
    // A live run (2026-12-16): the goal began at 12:43 and a path wrote the gain to 0.8618 at 12:57, in a row that said
    // 13:25. The two bests after it lay inside the noise. By the run's own measure the standstill was due at 13:12,
    // when the best had stood for the 14 minutes it took to reach. Read by what the row said, nothing was said until
    // 13:25 had passed, the goal's command said "for some time", and the sentence was due at 14:07.
    const cwd = tempDir("roguescientist-pace-"), g0 = new Date(2026, 11, 16, 12, 43, 0).getTime()
    // seen at, the minutes its own time is ahead, the score, the path
    const live: Array<[number, number, number, string?]> = [[2, 0, 0.7868], [4, 0, 0.8241], [6, 5, 0.8419, "s1"], [14, 28, 0.8618, "o1"], [18, 30, 0.8667, "o1"], [22, 60, 0.8705, "s2"], [25, 0, 0.83, "h2"]]
    const lines: string[] = []
    for (const [i, [at, ahead, score, path]] of live.entries()) {
      lines.push(JSON.stringify({ score, time: new Date(g0 + (at + ahead) * m).toISOString(), ...(i === 0 ? { goal: "max", noise: 0.01 } : {}), ...(path ? { path } : {}) }))
      writeFileSync(join(cwd, SCORE_FILE), lines.join("\n") + "\n"); record(cwd, { now: g0 + at * m, by: () => [] })
    }
    const k = { known: 0.8485, since: g0, until: g0 + 99 * h, asked: 0, objective: "Highest accuracy", first: 0.7868 }
    const at = (min: number) => bestScore(cwd, paceWith(k, h, undefined, g0 + min * m))!
    expect(at(26)).toMatchObject({ at: g0 + 22 * m, moved: { was: 0.8618, at: g0 + 14 * m, since: 3 }, gained: { n: 4, at: g0 + 14 * m, path: "o1" } })
    // not yet: it has stood for 12 minutes and took 14
    expect(stoodSaid(at(26), g0, {}, g0 + 26 * m)).toBeUndefined()
    expect(goalStands(k, g0 + 26 * m, at(26)).join("\n")).toContain("It has hardly moved since 12:57, 12m 00s ago: it was 0.8618 then and is 0.8705 now, after 3 attempts.")
    expect(stoodSaid(at(30), g0, {}, g0 + 30 * m)).toBe("The best score has hardly moved for 16m 00s: it was 0.8618 at 12:57 and is 0.8705 now, after 3 attempts. All the gains since then lie inside the noise, 0.01. 0.8618 was reached 14m 00s after the goal began. roguescientist goal says how the goal stands.")
    // a real gain is said with the time it was seen, and a row the record does not know keeps the time it says
    expect(gainSaid(at(16), { n: 3, name: at(16).name })).toContain('path "o1" wrote a score of 0.8618 (row 4, at 12:57)')
    const bare = tempDir("roguescientist-pace-")
    writeFileSync(join(bare, SCORE_FILE), lines.join("\n") + "\n")
    expect(bestScore(bare, paceWith(k, h, undefined, g0 + 26 * m))!.moved!.at).toBe(g0 + 42 * m)
  })
  test("read from the score file with the goal: the command, the order of the work and the look are one reading", () => {
    const cwd = tempDir("roguescientist-pace-")
    writeFileSync(join(cwd, SCORE_FILE), rowsOf(run).map(r => JSON.stringify(r.row)).join("\n") + "\n")
    const k = { known: 100, since: t0, until: t0 + 99 * h, asked: 0, objective: "Fewest instructions" }
    const now = t0 + 185 * m
    // read without the time of a research path, the score is what it was: no pace
    expect(bestScore(cwd, paceWith(k, h, undefined, now))!.pace).toEqual(at(run, 185)!)
    expect(bestScore(cwd, { target: 100, others: true })!.pace).toBeUndefined()
    expect(bestScore(cwd)!.pace).toBeUndefined()
    // where Rogue Scientist's own record has the rows, their time is that
    for (const [i, r] of rowsOf(run).entries()) { writeFileSync(join(cwd, SCORE_FILE), rowsOf(run, () => "2031-01-01T00:00:00Z").slice(0, i + 1).map(x => JSON.stringify(x.row)).join("\n") + "\n"); record(cwd, { now: rowTime(r.row.time), by: () => [] }) }
    expect(seenTimes(cwd).size).toBe(run.length)
    const score = bestScore(cwd, paceWith(k, h, undefined, now))!
    expect(score.pace).toEqual(at(run, 185)!)
    const lines = goalStands(k, now, score)
    expect(lines.at(-1)).toBe('The best score has been slow for 2h 35m of work: it was 250 at 10:30 and is 197 now, 53 in 15 steps, after 15 attempts. That is 20.5 an hour: at that pace the way to the best result known of others, 100, takes 4h 43m, and the goal has been worked on for 3h 05m. In the 30m 00s of work before that it gained 750 in 3 steps. 1 of the 18 steps of both stretches made half of what was gained in them: a step of 600, written at 10:10, 2h 55m ago, by path "a".')
    expect(lines.join("\n")).not.toContain("hundredth")
    // the time of a research path is one setting for the rounds of minds and for the pace, and time away is the home's
    expect(paceRound()).toBe(againMs(PATH_MINUTES))
    const gone = goneOf({ get: <T,>(_k: string, _f: T) => [{ from: t0, to: t0 + 20 * m }] as T })
    expect([gone(t0 - h, t0 + h), gone(t0 + 10 * m, t0 + 15 * m), goneOf({ get: () => { throw new Error("closed") } })(0, 9)]).toEqual([20 * m, 5 * m, 0])
  })
})

/** The shape a reading has, for whoever adds a field: every one is said in the header of src/board/pace.ts. */
const _shape: Array<keyof Pace> = ["worked", "way", "others", "round", "from", "for", "was", "gained", "steps", "attempts", "takes", "wait", "stands", "before", "big"]
void _shape
