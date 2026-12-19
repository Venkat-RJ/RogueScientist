/** Keeping an agent at work while nobody is there (src/board/keep.ts): what a person may type, what the agent is told, and what ends it. */
import { afterEach, describe, expect, test } from "bun:test"
import { appendFileSync, truncateSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { boot } from "../src/boot"
import { KEEP_OPENING, KEEP_TOGETHER, Keeper, accountOf, goalCommand, broughtIn, cutBy, goalStands, jobsToTell, keepText, kept, keptLine, restartNote, type Kept } from "../src/board/keep"
import { machineLines } from "../src/commands/research"
import { clockAt } from "../src/core/format"
import { scoreMark } from "../src/board/judge"
import { bestScore, deadlineOf, goalArg, goalOfBrief, goalOver, madeHere, parseGoal, parseKeep, reached, scoreRows, targetText, untilOf } from "../src/board/goal"
import { atWord, gainSaid, hearsNow, standStep, stoodAgain, stoodSaid, toldFor, toldIs, type StoodTold } from "../src/board/stood"
import { KEEP_IDLE, KEEP_LIMITS, KEEP_STALL, NO_END, STOOD_LEAST, paceOf, realGain } from "../src/board/plateau"
import { chooseMachine } from "../src/compute/choose"
import { agentMark } from "../src/core/marks"
import { computeMap, jobUsed, jobsUsed, lookups, nowLine, ranWhere, runningHere, standsIdle, usedSince } from "../src/compute/now"
import { NOISE_MISSING, missingBeforePaths } from "../src/board/order"
import { FEED_LIMITS } from "../src/board/feed"
import { SCORE_FILE, MANAGER_TITLE } from "../src/core/name"
import { BROUGHT_IN, SAID_CANNOT, SAID_FINISHED } from "../src/core/handoff"
import { secondTask } from "../src/collab/second"
import { tempDir, until } from "./helpers"
import { Store } from "../src/store/db"
import type { Item } from "../src/core/types"

const NAMES = ["ROGUESCIENTIST_HOME", "ROGUESCIENTIST_PROVIDERS", "ROGUESCIENTIST_DISCOVERY", "ROGUESCIENTIST_SIM_SPEED", "ROGUESCIENTIST_BOARD_FEEDBACK", "ROGUESCIENTIST_KEEP_WAIT_MS"]
const before = Object.fromEntries(NAMES.map(n => [n, process.env[n]]))
const cores: Array<{ shutdown(): Promise<number> }> = []
afterEach(async () => { for (const c of cores.splice(0)) await c.shutdown(); for (const n of NAMES) { if (before[n] === undefined) delete process.env[n]; else process.env[n] = before[n] } })

describe("keeping an agent working", () => {
  test("how long, as a person types it", () => {
    expect(parseKeep("2h")).toEqual({ minutes: 120, turns: KEEP_LIMITS.turns }); expect(parseKeep("45m")).toEqual({ minutes: 45, turns: KEEP_LIMITS.turns })
    expect(parseKeep("1h 30m")).toMatchObject({ minutes: 90 }); expect(parseKeep("1.5 hours")).toMatchObject({ minutes: 90 }); expect(parseKeep("90")).toMatchObject({ minutes: 90 }); expect(parseKeep(" 20 Minutes ")).toMatchObject({ minutes: 20 })
    expect(parseKeep("2h 20 turns")).toEqual({ minutes: 120, turns: 20 }); expect(parseKeep("for 2h and 1 turn")).toEqual({ minutes: 120, turns: 1 })
    // nothing is guessed from what cannot be read, and nothing runs for longer than a day
    for (const bad of ["", "soon", "2h tomorrow", "0m", "20 turns", "2h 0 turns", "-5m"]) expect(parseKeep(bad)).toBeUndefined()
    // however long the person says: no time and no number of turns is too much to ask for
    expect(parseKeep("25h")).toEqual({ minutes: 1500, turns: KEEP_LIMITS.turns })
    expect(parseKeep("2h 9999 turns")).toEqual({ minutes: 120, turns: 9999 })
  })
  test("a result from outside that is held is the best, and a score to stop at is reached by one that was made here", () => {
    const dir = tempDir("roguescientist-keep-")
    writeFileSync(join(dir, SCORE_FILE), '{"score":30,"goal":"min"}\n{"score":20,"origin":"outside","source":"a public file","note":"replayed here"}\n')
    const s = bestScore(dir)!
    expect(s).toMatchObject({ best: 20, outside: true, own: 30 }); expect(madeHere(s)).toBe(30)
    // a goal of "below 25" is not reached by the file that was brought in
    expect(reached({ value: 25, way: "min", strict: true }, madeHere(s)!, s.goal)).toBe(false)
    // a number that was only reported is no result here at all
    appendFileSync(join(dir, SCORE_FILE), '{"score":15,"origin":"reference","source":"a leaderboard"}\n')
    expect(bestScore(dir)).toMatchObject({ best: 20, outside: true })
    // what was made from the file is the best like any other, and reaches the goal
    appendFileSync(join(dir, SCORE_FILE), '{"score":19,"note":"made from the public file"}\n')
    const t = bestScore(dir)!
    expect(t.best).toBe(19); expect(t.outside).toBeUndefined(); expect(madeHere(t)).toBe(19)
    expect(reached({ value: 25, way: "min", strict: true }, madeHere(t)!, t.goal)).toBe(true)
    // only a result from outside in the file: nothing was made here yet
    const only = tempDir("roguescientist-keep-")
    writeFileSync(join(only, SCORE_FILE), '{"score":20,"goal":"min","origin":"outside","source":"a public file"}\n')
    expect(madeHere(bestScore(only)!)).toBeUndefined()
  })
  test("the best score of a directory, from its score file", () => {
    const dir = tempDir("roguescientist-keep-")
    expect(bestScore(dir)).toBeUndefined()
    writeFileSync(join(dir, SCORE_FILE), '{"score":5}\n'); expect(bestScore(dir)).toBeUndefined() // which way is better is not said
    appendFileSync(join(dir, SCORE_FILE), '{"score":3,"goal":"min"}\n{"score":4,"goal":"min"}\n{"sco'); expect(bestScore(dir)).toEqual({ best: 3, goal: "min", tried: 3, since: 1 })
    writeFileSync(join(dir, SCORE_FILE), '{"score":0.5,"goal":"max"}\n{"score":0.7}\n'); expect(bestScore(dir)).toEqual({ best: 0.7, goal: "max", tried: 2, since: 0 })
    // when the best was written, where its row says: seconds, milliseconds or a date
    writeFileSync(join(dir, SCORE_FILE), '{"score":0.9,"goal":"max","time":1796767719.5}\n{"note":"no gain"}\n{"score":0.2}\n'); expect(bestScore(dir)).toMatchObject({ best: 0.9, since: 2, at: 1796767719500 })
    // a goal taken up before anything was measured, and a known result already passed: a gain is held against what was gained since the first score
    writeFileSync(join(dir, SCORE_FILE), '{"score":0.8419,"goal":"max","time":1796767000}\n{"score":0.8425,"time":1796767100}\n{"score":0.842501,"time":1796767200}\n{"score":0.8425011,"time":1796767300}\n')
    expect(bestScore(dir, { target: 0.83747, others: true })).toMatchObject({ best: 0.8425011, gained: { n: 2, score: 0.8425, from: 0.8419 }, moved: { was: 0.8425, since: 2, toGo: false } })
    // The noise of the measure, written with the baseline: a best inside it is no gain, whatever else it is measured
    // against. Row 2 is 0.0006 above the start and is one; rows 3 and 4 add 0.0002 to it and are none, and it is said
    // that they lie inside the noise. Row 5 stands 0.0005 above row 2 and is a gain again.
    const noisy = '{"score":0.8419,"goal":"max","name":"AUC","noise":0.0004,"time":1796767000}\n{"score":0.8425,"time":1796767100}\n{"score":0.8426,"time":1796767200}\n{"score":0.8427,"time":1796767300}\n'
    writeFileSync(join(dir, SCORE_FILE), noisy)
    expect(bestScore(dir, {})).toMatchObject({ best: 0.8427, noise: 0.0004, gained: { n: 2, score: 0.8425 }, moved: { was: 0.8425, since: 2, within: 0.0004 } })
    appendFileSync(join(dir, SCORE_FILE), '{"score":0.843,"time":1796767400}\n')
    const beyond = bestScore(dir, {})!
    expect(beyond).toMatchObject({ best: 0.843, noise: 0.0004, gained: { n: 5, score: 0.843, from: 0.8425 } }); expect(beyond.moved).toBeUndefined()
    // the best is read against the noise its own row says: the standard error of one score beside the baseline, and
    // a paired noise beside a later row, which a gain of 0.0008 is beyond (a live run of ShareChat, 2026-12-11)
    writeFileSync(join(dir, SCORE_FILE), '{"score":0.8376,"goal":"max","name":"AUC","noise":0.0013,"time":1796767000}\n{"score":0.8394,"noise":0.0002,"time":1796767100}\n{"score":0.8402,"noise":0.0002,"time":1796767200}\n{"score":0.83,"noise":0.0013,"time":1796767300}\n')
    const paired = bestScore(dir, {})!
    expect(paired).toMatchObject({ best: 0.8402, noise: 0.0002, gained: { n: 3, score: 0.8402, from: 0.8394 } }); expect(paired.moved).toBeUndefined()
    // "inside the noise" is said only where no best since the last gain was beyond the noise its row says: a row
    // beyond its own small noise and under a hundredth of what was gained is no gain by the second measure, not the first
    writeFileSync(join(dir, SCORE_FILE), '{"score":0.7466,"goal":"max","name":"AUC","noise":0.0014,"time":1796767000}\n{"score":0.8404,"noise":0.0002,"time":1796767100}\n{"score":0.8406,"noise":0.00006,"time":1796767200}\n{"score":0.8408,"time":1796767300}\n')
    const small = bestScore(dir, {})!
    expect(small).toMatchObject({ best: 0.8408, noise: 0.0014, gained: { n: 2, score: 0.8404 }, moved: { was: 0.8404, since: 2 } }); expect(small.moved!.within).toBeUndefined()
    // with no noise said the same rows are gains as before, each of them
    writeFileSync(join(dir, SCORE_FILE), noisy.replace(',"noise":0.0004', ""))
    expect(bestScore(dir, {})!.moved).toBeUndefined(); expect(bestScore(dir, {})!.noise).toBeUndefined()
    // the rule itself: inside the noise nothing is a gain, and beyond it the other measures still hold
    expect(realGain(0.8425, 0.8427, "max", undefined, undefined, 0.0004)).toBe(false)
    expect(realGain(0.8425, 0.8430, "max", undefined, undefined, 0.0004)).toBe(true)
    expect(realGain(0.8425, 0.8430, "max", 0.95, undefined, 0.0004)).toBe(false) // beyond the noise, and under a hundredth of the way to 0.95
    expect(realGain(22.5, 22.4, "min", undefined, undefined, 0)).toBe(true) // an exact measure: every better number is a gain
    // measured another way from row 3 on: the best is the best of the measure the file names now, and it is said which
    writeFileSync(join(dir, SCORE_FILE), '{"score":0.9,"goal":"max","name":"Holdout"}\n{"score":0.95}\n{"score":0.84,"name":"Development","baseline":0.84}\n{"score":0.85}\n'); expect(bestScore(dir)).toEqual({ best: 0.85, goal: "max", name: "Development", tried: 4, since: 0 })
    // Where the best is not a gain worth the name, the last attempt that was one is said with it. With 10 still to
    // go a gain counts from 0.1: 9 is one, and 8.99 and 8.95 after it add up to 0.05 and are none.
    writeFileSync(join(dir, SCORE_FILE), '{"score":10,"goal":"min","time":1796767000}\n{"score":9,"time":1796767100}\n{"score":8.99,"time":1796767200}\n{"note":"a trial"}\n{"score":8.95,"time":1796767300}\n{"score":9.4}\n')
    expect(bestScore(dir, { target: 0 })).toMatchObject({ best: 8.95, since: 1, at: 1796767300000, moved: { was: 9, at: 1796767100000, since: 4, toGo: true } })
    // and that attempt itself: its row, the score it left behind, and the path that wrote it where the row names one
    expect(bestScore(dir, { target: 0 })!.gained).toEqual({ n: 2, score: 9, from: 10, at: 1796767100000 })
    expect(bestScore(dir)!.gained).toBeUndefined()
    // read with no measure, every better score is a gain, as it was
    expect(bestScore(dir)!.moved).toBeUndefined(); expect(bestScore(dir, {})!.moved).toBeUndefined()
    // with no score named the measure is what was gained before: 1 since the goal began at 10, so 0.05 is a gain
    expect(bestScore(dir, { first: 10 })!.moved).toBeUndefined()
    // small gains that add up to one are one: 8.89 is 0.11 under 9
    writeFileSync(join(dir, SCORE_FILE), '{"score":10,"goal":"min"}\n{"score":9}\n{"score":8.95}\n{"score":8.89}\n{"note":"a trial"}\n')
    expect(bestScore(dir, { target: 0 })!.moved).toBeUndefined()
    writeFileSync(join(dir, SCORE_FILE), '{"score":10,"goal":"min"}\n{"score":8,"path":"tilt"}\n')
    expect(bestScore(dir, { target: 0 })!.gained).toEqual({ n: 2, score: 8, from: 10, path: "tilt" })
  })
  test("a real gain that a path wrote is said to the one that leads, once", () => {
    const at = new Date(2026, 11, 9, 9, 41).getTime(), seen: { n?: number } = {}
    const score = (n: number, to: number, from: number, path?: string) => ({ best: to, goal: "min" as const, tried: n, gained: { n, score: to, from, at, ...(path ? { path } : {}) } })
    // the first look only notes where the score stands: what was gained before Rogue Scientist started is no news
    expect(gainSaid(score(533, 22.0773, 22.0787, "onyx"), seen)).toBeUndefined()
    expect(gainSaid(score(533, 22.0773, 22.0787, "onyx"), seen)).toBeUndefined()
    expect(gainSaid(score(16_001, 22.0712, 22.0773, "tilt"), seen)).toBe('A real gain: path "tilt" wrote a score of 22.0712 (row 16,001, at 09:41), and the last real gain before it was 22.0773. It is not checked by anyone. roguescientist path tilt gives what that path reported.')
    expect(gainSaid(score(16_001, 22.0712, 22.0773, "tilt"), seen)).toBeUndefined()
    // one that the conversation that leads wrote itself is not said back to it, and is not said later either
    expect(gainSaid(score(16_050, 22.06, 22.0712), seen)).toBeUndefined()
    expect(gainSaid(score(16_050, 22.06, 22.0712), seen)).toBeUndefined()
    // The best row was taken back, so the last gain is an earlier row again: that is a fall, and no gain to say. In a
    // live run (2026-12-16) row 13 (0.7731) was taken back and the one that led was told 'A real gain: path "hgb-agg"
    // wrote a score of 0.7629 (row 7, at 11:44), and the last real gain before it was 0.7482'.
    const fell: { n?: number } = {}
    expect(gainSaid(score(7, 0.7629, 0.7482, "hgb-agg"), fell)).toBeUndefined()
    expect(gainSaid(score(13, 0.7731, 0.7629, "hh-d"), fell)).toContain('A real gain: path "hh-d" wrote a score of 0.7731 (row 13')
    expect(gainSaid(score(7, 0.7629, 0.7482, "hgb-agg"), fell)).toBeUndefined()
    // and the next gain after it is said, against the best that stands
    expect(gainSaid(score(20, 0.79, 0.7629, "hh-c"), fell)).toContain('wrote a score of 0.79 (row 20, at 09:41), and the last real gain before it was 0.7629')
    expect(gainSaid(undefined, seen)).toBeUndefined(); expect(gainSaid({ best: 3, goal: "max", tried: 2 }, seen)).toBeUndefined()
    // A file that is measured another way now has no gain to say, and a score with none before it is none: "A real
    // gain: path ... wrote a score of 0.0000330716618" was said of the one row of a measure a path had named (a live
    // run of ShareChat, 2026-12-11). Where the score stands is noted, and the next real gain of that measure is said.
    const dev = { best: 0.8416, goal: "max" as const, tried: 900, name: "Development", gained: { n: 874, score: 0.8416, from: 0.8413, path: "stable-screen" } }
    const told: { n?: number; name?: string } = {}
    expect(gainSaid(dev, told)).toBeUndefined()
    expect(gainSaid({ best: 0.000033, goal: "max", tried: 929, name: "Delta", gained: { n: 929, score: 0.000033, path: "shared-residual" } }, told)).toBeUndefined()
    expect(gainSaid({ best: 0.00009, goal: "max", tried: 936, name: "Delta", gained: { n: 936, score: 0.00009, from: 0.000033, path: "shared-residual" } }, told)).toStartWith('A real gain: path "shared-residual" wrote a score of 0.00009 (row 936), and the last real gain before it was 0.000033')
    expect(gainSaid(dev, told)).toBeUndefined()
    expect(gainSaid({ ...dev, gained: { n: 940, score: 0.8431, from: 0.8416, path: "vectors" } }, told)).toStartWith('A real gain: path "vectors" wrote a score of 0.8431')
    // the first score of all, written by a path: where the score stands, and no gain
    expect(gainSaid({ best: 0.75, goal: "max", tried: 1, gained: { n: 1, score: 0.75, path: "baseline" } }, { n: 0 })).toBeUndefined()
  })
  test("a best score that has stood is said when it is news, and again only after twice as long", () => {
    const h = 3_600_000, m = 60_000, t0 = new Date(2026, 11, 8, 22, 55, 0).getTime()
    // the goal began at 22:55 and the best was written at 01:42, 2 h 47 min in
    const score = { best: 22.07728986, goal: "min" as const, tried: 14_701, since: 13_703, at: t0 + 2 * h + 47 * m }
    const said: { best?: number; ms?: number } = {}
    // not before it has stood as long as it took to reach
    expect(stoodSaid(score, t0, said, score.at + 2 * h)).toBeUndefined()
    expect(stoodSaid(score, t0, said, score.at + 2 * h + 47 * m)).toBe("The best score, 22.07728986, has stood for 2h 47m: it was written at 01:42, and 13,703 attempts were written since, none better. It was reached 2h 47m after the goal began. roguescientist goal says how the goal stands.")
    // said, and then only when it has stood twice as long
    expect(stoodSaid(score, t0, said, score.at + 5 * h)).toBeUndefined()
    expect(stoodSaid(score, t0, said, score.at + 5 * h + 34 * m)).toStartWith("The best score, 22.07728986, has stood for 5h 34m")
    expect(stoodSaid(score, t0, said, score.at + 11 * h)).toBeUndefined()
    // a better score begins the count anew: nothing is said of it until it has stood as long as it took in turn
    const better = { ...score, best: 22.05, since: 3, at: score.at + 6 * h }
    expect(stoodSaid(better, t0, said, better.at + h)).toBeUndefined()
    expect(stoodSaid(better, t0, said, better.at + 8 * h + 47 * m)).toContain("has stood for 8h 47m")
    // A best that is better by next to nothing does not begin the count anew (a live run, 2026-12-09: a gain of
    // 0.00000002 with 0.047 still to go, three minutes after this was first loaded). What has stood is the last
    // gain worth the name: here 22.07733488, written 1 h 05 min into the goal.
    const crawl = { best: 22.07728985, goal: "min" as const, tried: 14_789, since: 0, at: t0 + 9 * h + 53 * m, moved: { was: 22.07733488, at: t0 + 65 * m, since: 14_262, toGo: true } }
    expect(stoodSaid(crawl, t0, {}, t0 + 2 * h)).toBeUndefined()
    const told: StoodTold = {}
    expect(stoodSaid(crawl, t0, told, t0 + 9 * h + 55 * m)).toBe("The best score has hardly moved for 8h 50m: it was 22.07733488 at 00:00 and is 22.07728985 now, after 14,262 attempts. All the gains since then add up to less than a hundredth of the way still to go. 22.07733488 was reached 1h 05m after the goal began. roguescientist goal says how the goal stands.")
    // another such gain changes nothing: it is said again only after twice as long
    expect(stoodSaid({ ...crawl, best: 22.07728981 }, t0, told, t0 + 12 * h)).toBeUndefined()
    expect(stoodSaid({ ...crawl, best: 22.07728981 }, t0, told, t0 + 18 * h + 45 * m)).toStartWith("The best score has hardly moved for 17h 40m: it was 22.07733488 at 00:00 and is 22.07728981 now")
    // While it still has hardly moved, minds from outside are asked again when a path's hour has passed since one
    // was last asked, whoever asked it: the sentence alone would next be said 17 hours later (the person agreed
    // to this and asked for it to be built, 2026-12-09). Not before the plateau was said, and not within the hour.
    const now = t0 + 20 * h
    expect(stoodAgain(crawl, t0, {}, now - 2 * h, h, now)).toBeUndefined()
    expect(stoodAgain(crawl, t0, told, now - 59 * m, h, now)).toBeUndefined()
    // With nobody ever asked the hour runs from when the plateau was said (here at 18h 45m): the first round asks
    // nobody when no path is at work at that look, and with no time to count from no round would ever follow.
    expect(told.at).toBe(t0 + 18 * h + 45 * m)
    expect(stoodAgain(crawl, t0, told, undefined, h, t0 + 19 * h + 44 * m)).toBeUndefined()
    expect(stoodAgain(crawl, t0, told, undefined, h, now)).toStartWith("The best score has hardly moved for 18h 55m")
    // and a plateau kept by an earlier Rogue Scientist, which did not keep when it was said, is due
    expect(stoodAgain(crawl, t0, { best: told.best, ms: told.ms }, undefined, h, now)).toStartWith("The best score has hardly moved for 18h 55m")
    expect(stoodAgain(crawl, t0, told, now - 61 * m, h, now)).toStartWith("The best score has hardly moved for 18h 55m: it was 22.07733488 at 00:00 and is 22.07728985 now")
    // a real gain since then ends it: the count begins anew with the new mark
    expect(stoodAgain({ ...crawl, moved: { ...crawl.moved, was: 22.05 } }, t0, told, now - 3 * h, h, now)).toBeUndefined()
    expect(told.ms).toBe(2 * (17 * h + 40 * m))
    expect(stoodSaid({ ...crawl, moved: { ...crawl.moved, toGo: false } }, t0, {}, t0 + 9 * h + 55 * m)).toContain("less than a hundredth of what was gained before them.")
    // a best with no attempt after it, or whose row says no time, has nothing to say
    expect(stoodSaid({ ...score, since: 0 }, t0, {}, score.at + 9 * h)).toBeUndefined()
    expect(stoodSaid({ best: 3, goal: "max", tried: 9, since: 8 }, t0, {}, t0 + 9 * h)).toBeUndefined()
    // a best that was there when the goal began has stood since the goal began, and not before the least time
    const before = { best: 3, goal: "max" as const, tried: 9, since: 8, at: t0 - h }
    expect(stoodSaid(before, t0, {}, t0 + STOOD_LEAST - 1)).toBeUndefined()
    expect(stoodSaid(before, t0, {}, t0 + STOOD_LEAST)).toBe("The best score, 3, has stood for 10m 00s: it was written at 21:55, and 8 attempts were written since, none better. It was there when the goal began. roguescientist goal says how the goal stands.")
  })
  test("a best has stood, and took to reach, for the time there was work: what the computer slept or Rogue Scientist was closed is left out", () => {
    // A live run (ShareChat, 2026-12-11): the goal began at 00:07 and a gain came at 04:28, after 4 h 21 min by the
    // clock. The Mac had slept from 00:30 to 02:21 and Rogue Scientist was closed from 02:38 to 03:25: 1 h 43 min of work.
    // By the clock the sentence was due at 08:49; by the work, 1 h 43 min after the gain.
    const h = 3_600_000, m = 60_000, t0 = new Date(2026, 11, 11, 0, 7, 0).getTime()
    const at = t0 + 4 * h + 21 * m
    const away = [{ from: t0 + 23 * m, to: t0 + 2 * h + 14 * m }, { from: t0 + 2 * h + 31 * m, to: t0 + 3 * h + 18 * m }]
    const gone = (from: number, to: number) => away.reduce((ms, s) => ms + Math.max(0, Math.min(to, s.to) - Math.max(from, s.from)), 0)
    const crawl = { best: 0.8415772, goal: "max" as const, tried: 892, since: 18, at: at + 3 * h, moved: { was: 0.8413225, at, since: 552, toGo: false } }
    expect(stoodSaid(crawl, t0, {}, at + 1 * h + 42 * m, gone)).toBeUndefined()
    const told: StoodTold = {}
    expect(stoodSaid(crawl, t0, told, at + 1 * h + 43 * m, gone)).toBe("The best score has hardly moved for 1h 43m: it was 0.8413225 at 04:28 and is 0.8415772 now, after 552 attempts. All the gains since then add up to less than a hundredth of what was gained before them. 0.8413225 was reached 1h 43m after the goal began. The 2h 38m in which this computer slept or Rogue Scientist was closed since the goal began are not counted. roguescientist goal says how the goal stands.")
    // by the clock alone it is not due for hours
    expect(stoodSaid(crawl, t0, {}, at + 4 * h + 20 * m)).toBeUndefined()
    // a night asleep after it was said: twice as long is twice as long at work, and the hour before a further round too
    expect(told.ms).toBe(2 * (1 * h + 43 * m))
    away.push({ from: at + 2 * h, to: at + 10 * h })
    expect(stoodSaid(crawl, t0, told, at + 11 * h, gone)).toBeUndefined()
    expect(stoodSaid(crawl, t0, { ...told }, at + 11 * h)).toStartWith("The best score has hardly moved for 11h 00m")
    expect(stoodAgain(crawl, t0, told, undefined, h, at + 10 * h + 20 * m, gone)).toBeUndefined()
    expect(stoodAgain(crawl, t0, told, undefined, h, at + 10 * h + 20 * m)).toBeDefined()
    expect(stoodAgain(crawl, t0, told, undefined, h, at + 10 * h + 44 * m, gone)).toStartWith("The best score has hardly moved for 2h 44m: it was 0.8413225 at 04:28")
    expect(stoodSaid(crawl, t0, told, at + 11 * h + 26 * m, gone)).toContain("The 10h 38m in which this computer slept or Rogue Scientist was closed since the goal began are not counted.")
    // one look takes it the same way
    const step = standStep(crawl, t0, {}, { asked: undefined, every: h, thinks: false, paths: true, hears: true, gone }, at + 1 * h + 43 * m)
    expect(step).toMatchObject({ ask: "long", alone: true }); expect(step!.fact).toStartWith("The best score has hardly moved for 1h 43m")
    // a best that stands with nothing left out says nothing of it, and a record of more time away than there was takes no more than all of it
    expect(stoodSaid(crawl, t0, {}, at + 5 * h, () => 0)).not.toContain("are not counted")
    expect(stoodSaid(crawl, t0, {}, at + 5 * h, () => 99 * h)).toBeUndefined()
  })
  test("one look at a plateau: the long round once, then a few lines of everyone, and nothing the one that leads cannot take", () => {
    const h = 3_600_000, m = 60_000, t0 = new Date(2026, 11, 8, 22, 55, 0).getTime()
    const crawl = { best: 22.07728985, goal: "min" as const, tried: 14_789, since: 0, at: t0 + 9 * h + 53 * m, moved: { was: 22.07733488, at: t0 + 65 * m, since: 14_262, toGo: true } }
    const o = { asked: undefined as number | undefined, every: h, thinks: false, paths: true, hears: true }
    const told: StoodTold = {}
    expect(standStep(crawl, t0, told, o, t0 + 2 * h)).toBeUndefined()
    // the first time the plateau is said, the long round comes with it; with no path at work the sentence is said alone
    const first = standStep(crawl, t0, told, o, t0 + 9 * h + 55 * m)!
    expect(first).toMatchObject({ ask: "long", alone: true }); expect(first.fact).toStartWith("The best score has hardly moved for 8h 50m")
    expect(standStep(crawl, t0, {}, { ...o, paths: false }, t0 + 9 * h + 55 * m)).toEqual({ fact: first.fact, alone: true })
    // its answers came at 10:25. Within the hour nothing; after it a few lines of everyone, and nothing said alone
    const asked = t0 + 10 * h + 25 * m
    expect(standStep(crawl, t0, told, { ...o, asked }, asked + 59 * m)).toBeUndefined()
    const next = standStep(crawl, t0, told, { ...o, asked }, asked + 61 * m)!
    expect(next).toMatchObject({ ask: "short", alone: false }); expect(next.fact).toStartWith("The best score has hardly moved for 10h 21m")
    // not while minds think, not with no path at work, and not while the one that leads waits out a usage limit or
    // waits for the person: the answers would pile up for it, from allowances that are small
    for (const not of [{ thinks: true }, { paths: false }, { hears: false }]) expect(standStep(crawl, t0, told, { ...o, asked, ...not }, asked + 61 * m)).toBeUndefined()
    // where the first round asked nobody, the hour runs from when the plateau was said
    const nobody: StoodTold = {}
    standStep(crawl, t0, nobody, { ...o, paths: false }, t0 + 9 * h + 55 * m)
    expect(standStep(crawl, t0, nobody, o, t0 + 10 * h + 54 * m)).toBeUndefined()
    expect(standStep(crawl, t0, nobody, o, t0 + 10 * h + 56 * m)).toMatchObject({ ask: "short", alone: false })
    // The sentence is due again after twice as long, at 18h 45m. The long round does not come again with it (it
    // came minutes after a round of the hour, at the highest effort from the person's plan): a round of a few lines
    // when the hour has passed, and the sentence alone only where nobody can be asked
    const due = t0 + 18 * h + 45 * m
    const again = standStep(crawl, t0, { ...told }, { ...o, asked: due - 2 * h }, due)!
    expect(again).toMatchObject({ ask: "short", alone: true }); expect(again.fact).toStartWith("The best score has hardly moved for 17h 40m")
    // and nothing at all while the one that leads cannot take it: kept as said, it was spent on a turn it could not
    // take (a review of the research loop, 2026-12-15). What was kept of the plateau stays as it was
    const blocked = { ...told }
    expect(standStep(crawl, t0, blocked, { ...o, asked: due - 2 * h, hears: false }, due)).toBeUndefined()
    expect(blocked).toEqual(told)
    // a round that was heard 20 minutes ago said the sentence, and minds that think now bring it: it is not said again alone
    const kept = { ...told }
    expect(standStep(crawl, t0, kept, { ...o, asked: due - 20 * m }, due)).toBeUndefined()
    expect(kept.ms).toBe(2 * (17 * h + 40 * m))
    expect(standStep(crawl, t0, { ...told }, { ...o, asked: due - 2 * h, thinks: true }, due)).toBeUndefined()
    // a real gain begins a plateau anew, and with it the long round
    const gained = { ...crawl, moved: { ...crawl.moved, was: 22.05, at: t0 + 12 * h } }
    expect(standStep(gained, t0, { ...told }, { ...o, asked }, t0 + 25 * h)).toMatchObject({ ask: "long", alone: true })
  })
  // A review of the research loop, 2026-12-15: the first sentence of a plateau, and its long round, were said and kept as
  // said while the one that leads could not take them, and so were spent. Nothing is looked at until it can.
  test("a plateau the one that leads cannot take is not spent: it is said once when it can, and not again after a restart", () => {
    const h = 3_600_000, m = 60_000, t0 = new Date(2026, 11, 8, 22, 55, 0).getTime()
    const crawl = { best: 22.07728985, goal: "min" as const, tried: 14_789, since: 0, at: t0 + 9 * h + 53 * m, moved: { was: 22.07733488, at: t0 + 65 * m, since: 14_262, toGo: true } }
    const o = { asked: undefined as number | undefined, every: h, thinks: false, paths: true, hears: true }
    const due = t0 + 9 * h + 55 * m
    // who can take it: a goal that is kept, its time not up, waiting for neither the person nor a judge, and no usage limit that names its time
    const goal = { until: due + h }
    expect(hearsNow(goal, false, due)).toBe(true)
    for (const [k, held, at] of [
      [undefined, false, due], // stopped: no goal is kept
      [goal, false, due + 2 * h], // its time is up
      [{ ...goal, waiting: "the person: which split counts" }, false, due], // it waits for the person
      [{ ...goal, waiting: "the judge's word on row 41" }, false, due], // it waits for the judge
      [{ ...goal, judging: 41 }, false, due], // the judge runs by itself on a row that reaches the score: it sets this alone
      [goal, true, due], // a usage limit that names its time
    ] as const) expect(hearsNow(k, held, at)).toBe(false)
    // active paths and a lone lead alike: while it cannot take it, or while minds still think for it, nothing is said and nothing is kept
    for (const paths of [true, false]) {
      const told: StoodTold = {}
      for (const blocked of [{ hears: false }, { thinks: true }]) {
        expect(standStep(crawl, t0, told, { ...o, paths, ...blocked }, due)).toBeUndefined()
        expect(standStep(crawl, t0, told, { ...o, paths, ...blocked }, due + 3 * h)).toBeUndefined()
      }
      expect(told).toEqual({})
      // once it can: said once, as the first of this plateau, read from the score as it is then; the long round only where paths are at work
      const first = standStep(crawl, t0, told, { ...o, paths }, due + 3 * h)!
      expect(first.fact).toStartWith("The best score has hardly moved for 11h 50m")
      expect(first).toEqual(paths ? { fact: first.fact, ask: "long", alone: true } : { fact: first.fact, alone: true })
      expect(standStep(crawl, t0, told, { ...o, paths }, due + 3 * h + 5 * m)).toBeUndefined()
      // what was kept is what a restart reads (stood:said: in the store): the same plateau is not said again
      const restored: StoodTold = JSON.parse(JSON.stringify(told))
      expect(standStep(crawl, t0, restored, { ...o, paths }, due + 3 * h + 10 * m)).toBeUndefined()
    }
    // a real gain while it could not take it: the plateau that was not said is not said, and the new one is counted from the gain
    const told: StoodTold = {}
    expect(standStep(crawl, t0, told, { ...o, hears: false }, due)).toBeUndefined()
    const gained = { ...crawl, at: due + 30 * m, moved: undefined, since: 3 }
    expect(standStep(gained, t0, told, o, due + 40 * m)).toBeUndefined()
  })
  test("what was said of a plateau is its goal's and its measure's: a new goal with the same best begins with none", () => {
    const h = 3_600_000, t0 = new Date(2026, 11, 8, 9, 0, 0).getTime()
    const o = { asked: undefined as number | undefined, every: h, thinks: false, paths: false, hears: true }
    const at = (since: number) => ({ best: 0.71, goal: "max" as const, tried: 2, since: 1, at: since + 60_000 })
    // the first goal's plateau is said, and kept as said for that goal and measure
    // read before a look and marked after it, as boot does: a record of nothing said stays empty
    const first = toldFor({}, t0, "accuracy")
    expect(first).toEqual({})
    expect(standStep(at(t0), t0, first, o, t0 + 30 * 60_000)?.fact).toStartWith("The best score, 0.71, has stood for")
    expect(toldFor(first, t0, "accuracy")).toBe(first)
    expect(first).toMatchObject({ goal: t0, name: "accuracy", best: 0.71 })
    // the same goal taken up again after a restart, or put in other words (it keeps when it began): the same record, not said again
    const restored = toldFor(JSON.parse(JSON.stringify(first)), t0, "accuracy")
    expect(toldIs(restored, t0, "accuracy")).toBe(true)
    expect(standStep(at(t0), t0, restored, o, t0 + 35 * 60_000)).toBeUndefined()
    // a record of before this change says no goal, and is taken as this one's
    expect(toldIs({ best: 0.71, ms: 1 }, t0, "accuracy")).toBe(true)
    // a new goal, and the same goal measured another way, whose best is by chance the same number: none of it is theirs
    const t1 = t0 + 2 * h
    for (const [since, name] of [[t1, "accuracy"], [t1, "precision"], [t0, "precision"]] as const) {
      expect(toldIs(first, since, name)).toBe(false)
      const told = toldFor(first, since, name)
      expect(told).toEqual({})
      // not said at its start, and said once its own time has come
      expect(standStep(at(since), since, told, o, since + 61_000)).toBeUndefined()
      expect(standStep(at(since), since, told, o, since + 30 * 60_000)?.fact).toStartWith("The best score, 0.71, has stood for")
    }
  })
  test("what the agent is told, and the line under its conversation", () => {
    const now = new Date(2026, 11, 5, 18, 0, 0).getTime()
    const k: Kept = { since: now, until: now + 41 * 60_000, turns: 17, limited: true, asked: 1, still: 0, failed: 0, idle: 0, cut: 0 }
    // one line: that Rogue Scientist began this turn and until when. No score, no time counted down, no machine, no advice
    const told = keepText(k)
    expect(told).toBe(`${KEEP_OPENING}: your turn ended, and you are kept at work until 18:41. roguescientist goal says how it stands.`)
    expect(keepText({ ...k, asked: 5, still: 2 }, { best: 0.9, goal: "max", tried: 1 })).toBe(told)
    expect(keepText({ ...k, objective: "get below 22", byAgent: true })).toBe(`${KEEP_OPENING}: your turn ended, and the goal is open until 18:41. roguescientist goal says how it stands.`)
    // a goal the person typed reaches the agent here, the first time: it is their request
    const typed: Kept = { ...k, objective: "get the tour below 805", target: { value: 805, way: "min", strict: true } }
    expect(keepText(typed, { best: 812, goal: "min", tried: 3 })).toBe(`${KEEP_OPENING}: the person set a goal and is away. The goal the person set: get the tour below 805. Go on until 18:41 or until the best score in ${SCORE_FILE} is below 805. roguescientist goal says how it stands.`)
    expect(keepText({ ...typed, asked: 2 })).toBe(`${KEEP_OPENING}: your turn ended, and the goal is open until 18:41. roguescientist goal says how it stands.`)
    expect(told).not.toContain(KEEP_TOGETHER); expect(KEEP_TOGETHER).toContain("yours to decide each time"); expect(KEEP_TOGETHER).not.toMatch(/\d/)
    expect(keptLine(k, now)).toBe("kept working until 18:41, 17 more turns"); expect(keptLine({ ...k, turns: 0 }, now)).toBe("kept working until 18:41 · this turn is the last"); expect(keepText({ ...k, turns: 0 })).toBe(`${KEEP_OPENING}: your turn ended, and this is the last turn you are asked for.`); expect(keptLine({ ...k, turns: 496, limited: false }, now)).toBe("kept working until 18:41")
    expect(keptLine(k, now + 42 * 60_000)).toBe("kept working until 18:41 · time is up: this turn is the last")
    // why the last turn did not end by itself is a fact about the tool, and is said
    expect(keepText({ ...k, asked: 2, note: "Your last turn was stopped by Rogue Scientist: x." })).toBe(`${KEEP_OPENING}: your turn ended, and you are kept at work until 18:41. Your last turn was stopped by Rogue Scientist: x. roguescientist goal says how it stands.`)
    // what it no longer hears unasked is there when it asks
    const stands = goalStands({ since: now - 19 * 60_000, until: now + 41 * 60_000, asked: 4, objective: "get below 22", target: { value: 22, way: "min", strict: true }, still: 2, first: 22.4, stalls: true }, now, { best: 22.15, goal: "min", tried: 40 })
    expect(stands).toEqual([
      "Goal: get below 22.",
      "Open until 18:41: 41m 00s left of 1h 00m. It ends when the best score is below 22.",
      "Best score: 22.15 (lower is better) after 40 attempts; it was 22.4 when the goal began.",
      `The best score has not got better in the last 2 turns. After ${KEEP_STALL} such turns in a row the goal ends.`,
    ])
    expect(goalStands({ since: now, until: now + 60_000, asked: 1 }, now, undefined)[2]).toBe(`No score is in ${SCORE_FILE} yet.`)
    // how long the best has stood is said whoever made the attempts: where sub agents work, no turn of the one that leads counts it
    const stood = goalStands({ since: now - 6 * 3_600_000, until: NO_END, asked: 9, objective: "get below 22" }, now, { best: 22.15, goal: "min", tried: 14_701, since: 13_040, at: now - (4 * 60 + 55) * 60_000 })
    expect(stood[3]).toMatch(/^The best was written at \d\d:\d\d, 4h 55m ago: 13,040 attempts were written since, and none is better\.$/)
    expect(goalStands({ since: now, until: NO_END, asked: 1 }, now, { best: 3, goal: "max", tried: 2, since: 1 })[3]).toBe("The best was written earlier: 1 attempt was written since, and none is better.")
    expect(goalStands({ since: now, until: NO_END, asked: 1 }, now, { best: 3, goal: "max", tried: 2, since: 0, at: now - 1000 })).toHaveLength(3)
    // a best that is better by next to nothing: when the last gain worth the name was, said after when the best was written
    const crawl = goalStands({ since: now - 10 * 3_600_000, until: NO_END, asked: 20, objective: "get below 22.03" }, now, { best: 22.07728985, goal: "min", tried: 14_789, since: 12, at: now - 7 * 60_000, moved: { was: 22.07733488, at: now - (8 * 60 + 50) * 60_000, since: 14_262, toGo: true } })
    expect(crawl[3]).toMatch(/^The best was written at \d\d:\d\d, 7m 00s ago: 12 attempts were written since, and none is better\.$/)
    expect(crawl[4]).toMatch(/^It has hardly moved since \d\d:\d\d, 8h 50m ago: it was 22\.07733488 then and is 22\.07728985 now, after 14,262 attempts\. All the gains since then add up to less than a hundredth of the way still to go\.$/)
    // a goal that was given no time says so, and where the agent leads a score that stands still ends nothing
    expect(goalStands({ since: now - 19 * 60_000, until: NO_END, asked: 4, objective: "pack them smaller", still: 2 }, now, { best: 22.15, goal: "min", tried: 40 })).toEqual([
      "Goal: pack them smaller.",
      "Open with no time limit, for 19m 00s so far.",
      "Best score: 22.15 (lower is better) after 40 attempts.",
      "The best score has not got better in the last 2 turns.",
    ])
    expect(keptLine({ ...k, until: NO_END }, now)).toBe("kept working, no time limit, 17 more turns")
    expect(keptLine({ ...k, until: NO_END, limited: false }, now)).toBe("kept working, no time limit")
    expect(keepText({ ...k, until: NO_END, asked: 2 })).toBe(`${KEEP_OPENING}: your turn ended, and you are kept at work, with no time limit. roguescientist goal says how it stands.`)
  })
  // The person, of a goal that read "Get below 22.03" because 22.03 stood on a leaderboard (2026-12-09): a score
  // that someone already has is not, for that reason, the goal.
  test("the best result known of others is no goal: it ends nothing and is only what a gain is measured by", async () => {
    // from a brief it is kept beside the objective, with no score that ends the goal
    expect(goalOfBrief({ objective: "find the tightest packings", better: "lower", known: 22.0351 })).toEqual({ objective: "find the tightest packings", known: 22.0351, turns: KEEP_LIMITS.turns, timed: false })
    // a gain is measured by the way to a score the person named, else to that result, else by what was gained
    expect(paceOf({ target: { value: 22.03 }, known: 22.0351, first: 22.08 })).toEqual({ target: 22.03, first: 22.08 })
    expect(paceOf({ known: 22.0351, first: 22.08 })).toEqual({ target: 22.0351, others: true, first: 22.08 })
    expect(paceOf({ first: 22.08 })).toEqual({ first: 22.08 }); expect(paceOf({})).toEqual({})
    // 0.045 to go: a gain counts from 0.00045
    expect(realGain(22.08, 22.0799, "min", 22.0351, 22.09)).toBe(false); expect(realGain(22.08, 22.0795, "min", 22.0351, 22.09)).toBe(true)
    // once that result is passed it measures nothing more: then by what was gained since the goal began (0.1 here)
    expect(realGain(22, 21.9995, "min", 22.0351, 22.1)).toBe(false); expect(realGain(22, 21.998, "min", 22.0351, 22.1)).toBe(true)
    const dir = tempDir("roguescientist-keep-")
    writeFileSync(join(dir, SCORE_FILE), '{"score":22.0787,"goal":"min","time":1796767000}\n{"score":22.0773,"time":1796767100}\n{"score":22.07729,"time":1796767200}\n{"score":22.08}\n')
    const score = bestScore(dir, paceOf({ known: 22.0351, first: 22.0787 }))!
    expect(score.moved).toEqual({ toGo: true, others: 22.0351, was: 22.0773, at: 1796767100000, since: 2 })
    // and it is said as what it is
    const now = 1796767100000 + 3 * 3_600_000
    expect(stoodSaid(score, 1796767000000, {}, now)).toBe(`The best score has hardly moved for 3h 00m: it was 22.0773 at ${clockAt(1796767100000)} and is 22.07729 now, after 2 attempts. All the gains since then add up to less than a hundredth of the way to the best result known of others, 22.0351. 22.0773 was reached 1m 40s after the goal began. roguescientist goal says how the goal stands.`)
    const stands = goalStands({ since: now - 3_600_000, until: NO_END, asked: 3, objective: "find the tightest packings", known: 22.0351, first: 22.0787 }, now, score)
    expect(stands[0]).toBe("Goal: find the tightest packings.")
    expect(stands[1]).toBe("Open with no time limit, for 1h 00m so far. The best result known of others is 22.0351: it is no goal and ends nothing, and a gain is measured by the way to it.")
    expect(stands.join(" ")).not.toContain("It ends when")
    // with that result passed, the measure is what was gained
    writeFileSync(join(dir, SCORE_FILE), '{"score":22.1,"goal":"min"}\n{"score":22}\n{"score":21.9999}\n')
    expect(bestScore(dir, paceOf({ known: 22.0351, first: 22.1 }))!.moved).toEqual({ toGo: false, was: 22, since: 1 })
    // a goal that is kept takes it from a later brief of the agent, and keeps it over a restart
    const { core, keeper, id } = start()
    expect(keeper.start(id, { turns: KEEP_LIMITS.turns }, Date.now(), { objective: "find the tightest packings" })).toBeUndefined()
    keeper.know(id, 22.0351)
    expect(kept.get(id)).toMatchObject({ objective: "find the tightest packings", known: 22.0351 }); expect(kept.get(id)!.target).toBeUndefined()
    expect(core.lab.store.get<{ known?: number } | null>(`kept:${id}`, null)).toMatchObject({ known: 22.0351 })
    // a goal put in the place of one that is open is the same work under other words: its beginning stays, and the known result too
    const was = { ...kept.get(id)! }
    kept.get(id)!.since = was.since - 3_600_000; kept.get(id)!.first = 22.0787; kept.get(id)!.rows0 = 7
    expect(keeper.start(id, { turns: KEEP_LIMITS.turns }, Date.now(), { objective: "find the lowest score" })).toBeUndefined()
    expect(kept.get(id)).toMatchObject({ objective: "find the lowest score", since: was.since - 3_600_000, first: 22.0787, rows0: 7, known: 22.0351 })
    keeper.stop(id, "you ended it")
    // after it has ended, a goal begins anew
    const anew = Date.now()
    expect(keeper.start(id, { turns: KEEP_LIMITS.turns }, anew, { objective: "another" })).toBeUndefined()
    expect(kept.get(id)!.since).toBe(anew); expect(kept.get(id)!.known).toBeUndefined()
    keeper.stop(id, "you ended it")
  })

  test("a goal keeps what the rows said that were there when it began: through other words for it, in what is saved, and when it is taken up again", async () => {
    const { core, keeper, id, cwd } = start()
    const file = join(cwd, SCORE_FILE), row = (score: number) => JSON.stringify({ score, goal: "min" })
    writeFileSync(file, [row(9), row(8)].join("\n") + "\n")
    const mark = scoreMark(cwd, 2)!
    expect(mark).toHaveLength(16); expect(scoreMark(cwd, 3)).toBeUndefined(); expect(scoreMark(cwd, 0)).toBeUndefined()
    expect(keeper.start(id, { turns: KEEP_LIMITS.turns }, Date.now(), { objective: "the lowest score" })).toBeUndefined()
    expect(kept.get(id)).toMatchObject({ rows0: 2, rows0h: mark })
    // rows written after them change neither, and other rows in their place are another mark
    appendFileSync(file, row(7) + "\n")
    expect(scoreMark(cwd, 2)).toBe(mark)
    expect(keeper.start(id, { turns: KEEP_LIMITS.turns }, Date.now(), { objective: "the lowest score of all" })).toBeUndefined()
    expect(kept.get(id)).toMatchObject({ objective: "the lowest score of all", rows0: 2, rows0h: mark })
    expect(core.lab.store.get<{ rows0h?: string } | null>(`kept:${id}`, null)).toMatchObject({ rows0: 2, rows0h: mark })
    // taken up again after a restart, it is the saved one: the file as it is then says nothing of how the goal began
    await until(() => core.lab.session(id)!.record.status !== "working", 8000)
    kept.delete(id)
    writeFileSync(file, [row(5), row(4)].join("\n") + "\n")
    expect(scoreMark(cwd, 2)).not.toBe(mark)
    expect(keeper.restore()).toBe(1)
    expect(kept.get(id)).toMatchObject({ rows0: 2, rows0h: mark })
    keeper.stop(id, "you ended it")
  }, 20_000)
  test("a goal as the agent wrote it in its brief", () => {
    expect(goalOfBrief(undefined)).toBeUndefined()
    expect(goalOfBrief({ objective: "  pack the squares  smaller " })).toEqual({ objective: "pack the squares smaller", turns: KEEP_LIMITS.turns, timed: false })
    expect(goalOfBrief({ objective: "reach 22.03", minutes: 90, target: 22.03, better: "lower" })).toEqual({ objective: "reach 22.03", target: { value: 22.03, way: "min" }, minutes: 90, turns: KEEP_LIMITS.turns, timed: true })
    // which side counts is the score file's own word when the brief does not say; no goal runs longer than a day
    expect(goalOfBrief({ objective: "x", minutes: 99999, target: 0.9 })).toMatchObject({ target: { value: 0.9 }, minutes: 99999 })
  })
  test("what is missing before research paths may start, from the records and not from the sentence", () => {
    const brief = (more: object = {}) => ({ type: "brief", problem: "p", data: [], approaches: [], rejected: [], findings: [], next: [], ...more }) as any
    expect(missingBeforePaths({ goal: false, rows: 0 })).toEqual(["a brief on the Board (with the goal in it)"])
    expect(missingBeforePaths({ goal: false, rows: 0, brief: brief({ measure: "side, lower is better" }) })).toEqual(['the goal ("goal" in the brief)', "a baseline (no attempt is in the score file yet)", NOISE_MISSING])
    // a goal the person set counts, and a row in the score file is the baseline
    // a baseline alone is not enough: the noise of its measure is written with it, and 0 is an answer
    expect(missingBeforePaths({ goal: true, rows: 1, brief: brief({ measure: "m" }) })).toEqual([NOISE_MISSING])
    expect(missingBeforePaths({ goal: true, rows: 1, noise: 0, brief: brief({ measure: "m" }) })).toEqual([])
    expect(missingBeforePaths({ goal: true, rows: 1, noise: 0.0004, brief: brief({ measure: "m" }) })).toEqual([])
    // a baseline is an attempt that was measured: a note that the baseline crashed, with a noise beside it, is none
    expect(missingBeforePaths({ goal: true, rows: 1, scored: 0, noise: 0, brief: brief({ measure: "m" }) })).toEqual(["a baseline (no attempt in the score file has a score that counts yet)"])
    expect(missingBeforePaths({ goal: true, rows: 2, scored: 1, noise: 0, brief: brief({ measure: "m" }) })).toEqual([])
    // rows in the score file are a measure, whether or not the brief names one
    expect(missingBeforePaths({ goal: true, rows: 3, brief: brief() })).toEqual([NOISE_MISSING])
    expect(NOISE_MISSING).not.toContain("—")
    expect(missingBeforePaths({ goal: false, rows: 0, brief: brief({ goal: { objective: "o", target: 1 } }) })).toEqual(["a baseline (no attempt is in the score file yet)", NOISE_MISSING])
    // work with no number has no baseline to wait for, and nothing of compute holds a path back: the machines are the compute manager's
    expect(missingBeforePaths({ goal: true, rows: 0, brief: brief() })).toEqual([])
  })
  test("the account of a kept stretch: what ran, what changed, the attempts and where the best went", () => {
    expect(accountOf({ first: 0.41, rows0: 10 }, { commands: 31, failed: 2, files: [1, 2, 3] }, { best: 0.37, goal: "min", tried: 34, note: "lr 3e-4, warmup 500" }, 34)).toBe("31 commands (2 failed), 3 files changed, 24 attempts logged, the best score went from 0.41 to 0.37 (lr 3e-4, warmup 500)")
    expect(accountOf({ first: 0.41, rows0: 10 }, { commands: 1, failed: 0, files: [] }, { best: 0.41, goal: "min", tried: 10 }, 10)).toBe("1 command, the best score stayed at 0.41")
    expect(accountOf({}, { commands: 0, failed: 0, files: [] }, undefined, undefined)).toBe("")
  })
  test("the rows of a score file, a line that cannot be read too", () => {
    const dir = tempDir("roguescientist-keep-rows-")
    expect(scoreRows(dir)).toBeUndefined()
    writeFileSync(join(dir, SCORE_FILE), '{"score":3,"goal":"min"}\n{"score":NaN}\n\n{"score":2}\n'); expect(scoreRows(dir)).toBe(3)
  })
  const start = () => {
    Object.assign(process.env, { ROGUESCIENTIST_HOME: tempDir("roguescientist-keep-home-"), ROGUESCIENTIST_PROVIDERS: "sim", ROGUESCIENTIST_DISCOVERY: "off", ROGUESCIENTIST_SIM_SPEED: "400", ROGUESCIENTIST_BOARD_FEEDBACK: "off" })
    const cwd = tempDir("roguescientist-keep-work-")
    const core = boot({ cwd }); cores.push(core)
    const keeper = new Keeper(core.lab, 20, 60)
    const s = core.lab.createSession({ target: { provider: "sim" }, cwd, permissionMode: "allow-all" })
    const id = s.record.id
    const asked = () => core.lab.session(id)!.items.filter(i => i.kind === "user" && i.text.startsWith(KEEP_OPENING)).length
    const notices = () => core.lab.session(id)!.items.flatMap(i => (i.kind === "notice" ? [i.text] : []))
    const inbox = () => core.lab.openAttention().filter(a => a.sessionId === id)
    // the agent's program logging an attempt that is no better, at the end of each turn (before the keeper looks)
    const logsEachTurn = (row: string) => core.lab.onTurnEnd.unshift(() => appendFileSync(join(cwd, SCORE_FILE), row + "\n"))
    return { core, keeper, id, cwd, asked, notices, inbox, logsEachTurn }
  }
  test("it is asked to go on at each turn's end, for the turns it was given, and then it ends and says so", async () => {
    const { core, keeper, id, asked, notices } = start()
    // before any work was given nothing is sent: the first turn's end begins it
    expect(keeper.start(id, { minutes: 10, turns: 2 })).toBeUndefined(); expect(asked()).toBe(0); expect(notices()[0]).toMatch(/^Rogue Scientist keeps this agent working until \d\d:\d\d or for 2 turns: each time a turn ends it is told to go on\./)
    expect(notices()[0]).toContain(`when ${KEEP_IDLE} of them in a row log none`)
    await core.lab.send(id, "hello")
    await until(() => !kept.has(id), 8000)
    // with an account of what came of it, for the person who was away
    expect(asked()).toBe(2); expect(notices().at(-1)).toMatch(/^Rogue Scientist no longer keeps this agent working: it has had the turns it was given\. It was asked to go on 2 times in \d+s(: .+)?\.$/)
    const from = core.lab.session(id)!.items.find(i => i.kind === "user" && i.text.startsWith(KEEP_OPENING))!
    expect(from).toMatchObject({ source: "collab", from: "Rogue Scientist" })
    // an idle conversation that has had work is asked at once
    expect(keeper.start(id, { minutes: 10, turns: 1 })).toBeUndefined(); expect(asked()).toBe(3)
    await until(() => !kept.has(id), 8000); expect(asked()).toBe(3)
  })
  test("with research paths at work beside it, a turn of its own begins with what its request came to, and nothing asks it to go on after", async () => {
    const { core, keeper, id, asked } = start()
    const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
    const idle = () => until(() => core.lab.session(id)!.record.status === "idle", 8000)
    const fromRogueScientist = () => core.lab.session(id)!.items.flatMap(i => (i.kind === "user" && i.source === "collab" ? [i.text] : []))
    let paths = 0
    keeper.helping = () => true; keeper.paths = () => paths
    keeper.start(id, { turns: 50 })
    // helpers whose report it waits for: nothing is asked until they come back
    await core.lab.send(id, "hello"); await idle(); await sleep(300); expect(asked()).toBe(0)
    // Research paths are at work: a turn of its own ends, and it is not asked to go on beside them. Asked after
    // every turn, the one that leads ran 11 of the 17 experiments of a run itself (2026-12-08).
    paths = 2
    await core.lab.send(id, "hello"); await idle(); await sleep(400)
    expect(asked()).toBe(0); expect(fromRogueScientist()).toEqual([])
    // paths it has just started begin one turn of its own, with what the request came to, and nothing after it
    keeper.wake(id, "The 2 research paths you asked for have started: amber (haiku), cedar (gpt-6-luna). Given to no path at work: kaggle.")
    expect(fromRogueScientist()).toEqual(["The 2 research paths you asked for have started: amber (haiku), cedar (gpt-6-luna). Given to no path at work: kaggle."])
    await idle(); await sleep(400)
    expect(fromRogueScientist()).toHaveLength(1); expect(kept.get(id)).toMatchObject({ idle: 0 })
    // the last of them has ended: that is said once, and then it is asked to go on as without them
    paths = 0; keeper.helping = () => false; keeper.brought = () => 6
    keeper.wake(id); await until(() => fromRogueScientist().length >= 3, 8000)
    const said = fromRogueScientist().filter(t => t.startsWith(KEEP_OPENING))
    expect(said.filter(t => t.includes("None of the 6 sub agents you brought in is at work now.")).length).toBe(1)
    keeper.stop(id, "the test is over")
  })
  test("the sub agents the one that leads brought in are counted without what Rogue Scientist started of itself, and only once none is at work", () => {
    const own = [{ title: "↳ prior-work · A literature survey", status: "working" }, { title: "↳ fresh-mind-groq · A view before the work begins", status: "idle" }, { title: "↳ fresh-mind-gpt · What has not been looked at", status: "working" }, { title: "↳ think-z-ai · one question", status: "idle" }]
    // the survey and the views alone: it brought in nobody, so it is not told that nobody is at work
    expect(broughtIn(own)).toBe(0)
    const paths = [{ title: "↳ amber · gradient boosting on all columns", status: "idle" }, { title: "↳ cedar · a linear model", status: "error" }]
    expect(broughtIn([...own, ...paths])).toBe(2)
    // one of them is at work, or waits for the person: not said yet
    expect(broughtIn([...paths, { title: "↳ birch · calibration", status: "working" }])).toBe(0); expect(broughtIn([...paths, { title: "↳ birch · calibration", status: "waiting" }])).toBe(0)
    expect(broughtIn([])).toBe(0)
  })
  test("a goal that is no longer kept is read back from what was said when it ended: why with its brackets left out, when, and the latest of them", () => {
    const notice = (text: string, ts: number, level: "info" | "warn" = "info") => ({ kind: "notice" as const, id: `n${ts}`, ts, level, text })
    // as a night on a benchmark task ended (2026-12-15): the reason held a bracket with full stops in it, and the account after it another
    const cannot = "Rogue Scientist no longer keeps this agent working: the agent says the goal cannot be reached (a score above 0.828 cannot be trained before the cutoff. Everything tried has tied), and said so again after another model had looked at it. It was asked to go on 5 times in 3h 20m: 72 commands (4 failed), 14 files changed."
    const first = [notice("Cancelled", 1), notice(cannot, 2)]
    expect(goalOver(first)).toEqual({ why: "the agent says the goal cannot be reached, and said so again after another model had looked at it", ts: 2 })
    // a goal set again and reached: the latest end is the one that stands, and it is read on from the list read before
    const reachedSaid = "Rogue Scientist no longer keeps this agent working: the goal is reached: the best score is 0.83, and 0.83 or higher was asked for. It was asked to go on once in 4m."
    expect(goalOver([...first, notice("The agent says the goal cannot be reached. Rogue Scientist asked Claude to check that.", 3), notice(reachedSaid, 4)])).toEqual({ why: "the goal is reached: the best score is 0.83, and 0.83 or higher was asked for", ts: 4 })
    // nothing where no goal ended, where the words are a warning of something else, or where they are an agent's
    expect(goalOver([notice("Cancelled", 1)])).toBeUndefined(); expect(goalOver([])).toBeUndefined()
    expect(goalOver([notice(cannot, 1, "warn")])).toBeUndefined()
    expect(goalOver([{ kind: "assistant", id: "a1", ts: 1, text: cannot }])).toBeUndefined()
  })
  test("a score that stands still ends it, a turn the person stops ends it, and so does ending it by hand", async () => {
    const a = start()
    writeFileSync(join(a.cwd, SCORE_FILE), '{"score":3,"goal":"min"}\n')
    await a.core.lab.send(a.id, "hello"); await until(() => a.core.lab.session(a.id)!.record.status === "idle", 4000)
    a.logsEachTurn('{"score":4,"goal":"min"}')
    a.keeper.start(a.id, { minutes: 10, turns: 50 })
    await until(() => !kept.has(a.id), 15000)
    expect(a.asked()).toBe(KEEP_STALL); expect(a.notices().at(-1)).toContain(`the best score (3) has not got better in ${KEEP_STALL} turns in a row`)
    // whoever kept it working is away: the end is in the Inbox too
    expect(a.inbox().find(i => i.title.endsWith("no longer kept working"))).toMatchObject({ kind: "completed" })
    // a better score in between starts the count again
    a.keeper.start(a.id, { minutes: 10, turns: 50 }); await until(() => a.asked() === KEEP_STALL + 2, 8000)
    appendFileSync(join(a.cwd, SCORE_FILE), '{"score":2,"goal":"min"}\n')
    await until(() => !kept.has(a.id), 20000)
    expect(a.asked()).toBeGreaterThanOrEqual(KEEP_STALL + 2 + KEEP_STALL - 1); expect(a.notices().at(-1)).toContain("the best score (2) has not got better")
    // by hand
    a.keeper.start(a.id, { minutes: 10, turns: 50 }); a.keeper.stop(a.id, "you ended it"); expect(kept.has(a.id)).toBe(false); expect(a.notices().at(-1)).toContain("no longer keeps this agent working: you ended it")
    // what the Board of a run at rest says of the goal is read back from that sentence
    expect(goalOver(a.core.lab.session(a.id)!.items)?.why).toBe("you ended it")
    const n = a.asked(); await new Promise(r => setTimeout(r, 300)); await until(() => a.core.lab.session(a.id)!.record.status === "idle", 4000); expect(a.asked()).toBe(n)
    // a turn that is stopped
    a.keeper.start(a.id, { minutes: 10, turns: 50 }); await a.core.lab.send(a.id, "long"); void a.core.lab.cancel(a.id)
    await until(() => !kept.has(a.id), 8000); expect(a.notices().at(-1)).toContain("the turn was stopped")
    // a helper is not kept working by a person
    expect(a.keeper.start("nobody", { minutes: 1, turns: 1 })).toBe("That conversation is not open.")
  }, 60_000)
  test("turns that log no attempt are counted apart from a score standing still, and many in a row end it", async () => {
    const a = start()
    writeFileSync(join(a.cwd, SCORE_FILE), '{"score":3,"goal":"min"}\n')
    await a.core.lab.send(a.id, "hello"); await until(() => a.core.lab.session(a.id)!.record.status === "idle", 4000)
    a.keeper.start(a.id, { minutes: 10, turns: 50 })
    await until(() => !kept.has(a.id), 20000)
    expect(a.asked()).toBe(KEEP_IDLE); expect(a.notices().at(-1)).toContain(`no attempt was logged in ${SCORE_FILE} in the last ${KEEP_IDLE} turns it was asked for`)
  }, 40_000)
  test("the idle cutoff also applies before a score file exists", async () => {
    const a = start()
    a.keeper.start(a.id, { minutes: 10, turns: 50 })
    await a.core.lab.send(a.id, "hello")
    await until(() => !kept.has(a.id), 8000)
    expect(a.asked()).toBe(KEEP_IDLE)
    expect(a.notices().at(-1)).toContain(`no attempt was logged in ${SCORE_FILE} in the last ${KEEP_IDLE} turns it was asked for`)
  })
  test("an agent that needs something from the person keeps its goal: it is not asked to go on until they write", async () => {
    const a = start()
    a.keeper.start(a.id, { minutes: 10, turns: 50 }, Date.now(), { objective: "Get below 22.03" })
    await a.core.lab.send(a.id, "hello, then needs you")
    await until(() => a.inbox().some(i => i.kind === "question"), 8000)
    // the goal stands, said as waiting, and nothing asks it to go on while the person is away
    expect(kept.get(a.id)?.waiting).toBe("the name of the model to use"); expect(kept.get(a.id)?.objective).toBe("Get below 22.03")
    expect(keptLine(kept.get(a.id)!, Date.now())).toContain("kept at its goal"); expect(keptLine(kept.get(a.id)!, Date.now())).toEndWith(" · waits for you")
    expect(a.notices().at(-1)).toStartWith("Rogue Scientist waits for you before it asks this agent to go on: the agent needs something from you (the name of the model to use). The goal stays.")
    const asked = a.asked()
    await Bun.sleep(300); a.keeper.wake(a.id)
    await Bun.sleep(100)
    expect(a.asked()).toBe(asked); expect(a.notices().filter(n => n.startsWith("Rogue Scientist waits for you"))).toHaveLength(1)
    // the person answers: it is kept at its goal again and asked to go on as before
    await a.core.lab.send(a.id, "the name is fable")
    await until(() => a.asked() > asked, 8000)
    expect(kept.get(a.id)?.waiting).toBeUndefined(); expect(kept.has(a.id)).toBe(true)
    a.keeper.stop(a.id, "you ended it")
  })
  test("an oversized score file does not count as observed inactivity", async () => {
    const a = start(), file = join(a.cwd, SCORE_FILE)
    writeFileSync(file, "")
    truncateSync(file, FEED_LIMITS.score + 1)
    try {
      a.keeper.start(a.id, { minutes: 10, turns: KEEP_IDLE + 2 })
      await a.core.lab.send(a.id, "hello")
      await until(() => a.asked() > KEEP_IDLE, 4000)
      expect(kept.get(a.id)?.idle).toBe(0)
    } finally { a.keeper.stop(a.id, "you ended it") }
  })
  test("a turn Rogue Scientist stopped at a limit: the agent is told why and goes on, and the person finds it in the Inbox", async () => {
    const a = start()
    await a.core.lab.send(a.id, "hello"); await until(() => a.core.lab.session(a.id)!.record.status === "idle", 4000)
    // the simulated search prints a line every 0.9 s: with 0.6 s allowed without a word, Rogue Scientist stops it
    process.env.ROGUESCIENTIST_SIM_SPEED = "1"; a.core.lab.config.limits.max_quiet_minutes = 0.01
    a.keeper.start(a.id, { minutes: 10, turns: 3 })
    await a.core.lab.send(a.id, "search")
    await until(() => a.inbox().some(i => i.kind === "blocked"), 15000)
    expect(a.inbox().find(i => i.kind === "blocked")!.detail).toMatch(/^Rogue Scientist stopped the turn: nothing came from .+ for 0\.01 minutes \(limits\.max_quiet_minutes\)/)
    await until(() => a.core.lab.session(a.id)!.items.some(i => i.kind === "user" && i.text.includes("Your last turn was stopped by Rogue Scientist")), 8000)
    a.keeper.stop(a.id, "you ended it")
  }, 40_000)
  test("/goal with a time of day keeps it until then", () => {
    const { core, keeper, id } = start(), now = Date.now()
    expect(goalCommand(keeper, core.lab, id, "lower the loss until 23:59", now).set).toMatchObject({ until: "23:59" })
    expect(kept.get(id)?.until).toBe(untilOf("23:59", now))
    keeper.stop(id, "the test is over")
  })
  test("a claim that the work is finished: put to another model, and the end says whether that model answered", async () => {
    // nobody can be asked: the goal ends on the agent's word, and the words say that no other model looked
    const a = start()
    a.keeper.second = () => undefined
    a.keeper.start(a.id, { turns: 50 }, Date.now(), { objective: "Lower the loss" })
    await a.core.lab.send(a.id, "hello, then is finished")
    await until(() => !kept.has(a.id), 8000)
    expect(a.notices().at(-1)).toStartWith("Rogue Scientist no longer keeps this agent working: the agent says the work is finished (the gains have shrunk to inside the noise of the measure), and no other model could be asked to look at the record.")
    // Another model was asked and gave no answer (Codex at its usage limit, in the race of 2026-12-15): the line
    // said again ends the goal, and the words do not say that the record was looked at.
    const b = start()
    let asked = 0
    b.keeper.second = () => { asked++; return "Sim Claude" }; b.keeper.answered = () => false
    b.keeper.start(b.id, { turns: 50 }, Date.now(), { objective: "Lower the loss" })
    await b.core.lab.send(b.id, "hello, then is finished")
    await until(() => b.notices().some(n => n.startsWith("The agent says the work is finished. Rogue Scientist asked Sim Claude to look at the record first")), 8000)
    expect(asked).toBe(1)
    // the look's report begins the agent's next turn
    b.keeper.wake(b.id, "Rogue Scientist brought in another model because the agent said the work is finished. ## Sim Claude: finished (no reply)")
    await until(() => !kept.has(b.id), 8000)
    expect(asked).toBe(1)
    expect(b.notices().at(-1)).toContain("and said so again after the model asked to look at the record gave no answer.")
    expect(b.notices().at(-1)).not.toContain("had looked at the record")
  }, 30_000)
  // Cases E and F of the review of 2026-12-16. That a model had looked was noted when it was asked. An agent asked by
  // the person how the work stands, while that model was still at work, said "Finished:" again: the goal ended "after
  // another model had looked at the record", and the model was stopped with nothing said.
  describe("a check of a claim counts when its report has begun a turn of the agent", () => {
    const FIN = "The last attempts moved the score by less than its noise.\nFinished: nothing more can be gained"
    const report = (why: string, said = "No: boosting was not tried.") => ({ source: "collab" as const, text: `${BROUGHT_IN}${why}. It has finished.\n## Sim Claude (sim): finished\n\n${said}` })
    const person = (text: string) => ({ source: "user" as const, text })
    /** A keeper with a model that can be asked: `at.work` is whether that model is at work, `at.out` whether it or its report is still out. */
    const checked = () => {
      const a = start(), at = { asked: 0, work: false, out: false, claims: [] as Array<string | undefined> }
      a.keeper.second = (_id, _level, _still, claim, _tries, finished) => { at.asked++; at.work = at.out = true; at.claims.push(`${finished ? "finished" : "cannot"}: ${claim}`); return "Sim Claude" }
      a.keeper.answered = () => true; a.keeper.helping = () => at.work; a.keeper.checkOut = () => at.out
      let n = 0
      // the end of a turn of the agent, as the keeper is given it: what began it, and what the agent replied
      const ends = (opening: { source: "user" | "collab"; text: string }, reply: string) => (a.keeper as unknown as { turnEnded(s: unknown, end: unknown): void }).turnEnded(a.core.lab.session(a.id)!, { reason: "completed", items: [{ id: `u${++n}`, kind: "user", ts: Date.now(), ...opening }, { id: `a${n}`, kind: "assistant", ts: Date.now(), text: reply }] })
      const again = () => a.notices().filter(x => x.startsWith("The agent says again that"))
      // quiet: the agent is not asked at once, so that every turn here is one the test gives the keeper
      a.keeper.start(a.id, { turns: 50 }, Date.now(), { objective: "Lower the loss", quiet: true } as never)
      return { ...a, at, ends, again }
    }
    test("the line said again before that report ends nothing and asks nobody twice; said in the turn the report began, it ends the goal", async () => {
      const { core, id, notices, at, ends, again } = checked()
      ends(person("go"), FIN)
      await until(() => at.asked === 1, 2000)
      expect(kept.get(id)?.checking).toMatchObject({ finished: true, who: "Sim Claude" }); expect(kept.get(id)?.looked).toBeFalsy()
      // the person asks how the work stands while that model is at work, and the agent says the line again
      ends(person("how does it stand?"), FIN)
      await Bun.sleep(80)
      expect(kept.has(id)).toBe(true); expect(at.asked).toBe(1)
      expect(notices().at(-1)).toBe("The agent says again that the work is finished. Sim Claude, asked to look at the record, has not answered yet: the goal stays open, and what it says goes to the agent first.")
      // and once more: it is said once, and nothing ends
      ends(person("and now?"), FIN)
      await Bun.sleep(80)
      expect(kept.has(id)).toBe(true); expect(at.asked).toBe(1); expect(again()).toHaveLength(1)
      // a report that is not the answer to this check does not make it one: of a plateau, or of the other kind of claim
      ends(report("the best score has not improved in 3 turns, and ideas of another kind were asked of it"), FIN)
      ends(report(`${SAID_CANNOT}, and that was put to it to check`), FIN)
      await Bun.sleep(80)
      expect(kept.has(id)).toBe(true); expect(at.asked).toBe(1); expect(kept.get(id)?.looked).toBeFalsy()
      // nothing of a check that is out is written down: after a restart it is not taken as made
      const saved = core.lab.store.get<Record<string, unknown> | null>(`kept:${id}`, null)!
      expect(saved.objective).toBe("Lower the loss")
      for (const key of ["checking", "looked", "doubted"]) expect(key in saved).toBe(false)
      // its report begins a turn of the agent: now the agent has been given it, and the line said in that turn ends the goal
      at.work = false
      ends(report(`${SAID_FINISHED}, and the record was put to it to look at`), FIN)
      expect(kept.has(id)).toBe(false); expect(at.asked).toBe(1)
      expect(notices().at(-1)).toStartWith("Rogue Scientist no longer keeps this agent working: the agent says the work is finished (nothing more can be gained), and said so again after another model had looked at the record.")
    })
    test("where the agent goes on after the report, the look stands, and the line said later ends the goal", async () => {
      const { id, notices, at, ends } = checked()
      ends(person("go"), FIN)
      await until(() => at.asked === 1, 2000)
      at.work = at.out = false
      ends(report(`${SAID_FINISHED}, and the record was put to it to look at`), "Boosting is worth a try: I go on.")
      expect(kept.get(id)).toMatchObject({ looked: true }); expect(kept.get(id)?.checking).toBeUndefined()
      ends({ source: "collab", text: `${KEEP_OPENING} go on` }, FIN)
      expect(kept.has(id)).toBe(false); expect(at.asked).toBe(1)
      expect(notices().at(-1)).toContain("and said so again after another model had looked at the record")
    })
    test("a model that was stopped with nothing sent back made no check: the claim is put to a model anew", async () => {
      const { id, at, ends, again } = checked()
      ends(person("go"), FIN)
      await until(() => at.asked === 1, 2000)
      // the person stopped it: it is at work no longer, and no report of it is on its way
      at.work = at.out = false
      ends(person("how does it stand?"), FIN)
      await until(() => at.asked === 2, 2000)
      expect(kept.has(id)).toBe(true); expect(again()).toHaveLength(0)
      expect(kept.get(id)?.checking).toMatchObject({ finished: true })
    })
    test("the other kind of claim is not answered by this check, and a real gain or a new goal forgets it", async () => {
      const { keeper, id, cwd, notices, at, ends } = checked()
      ends(person("go"), FIN)
      await until(() => at.asked === 1, 2000)
      // "cannot be reached" while the look at "finished" is out: it waits for that model to end, and is its own claim
      ends(person("can it be reached at all?"), "No bound allows it.\nCannot be reached: a bound follows from the problem")
      await until(() => notices().some(x => x.startsWith("The agent says the goal cannot be reached. Its sub agents are still at work")), 2000)
      expect(kept.has(id)).toBe(true); expect(at.asked).toBe(1)
      // the report of the look begins a turn, in which the agent says "cannot be reached" again: that was never checked
      at.work = at.out = false
      ends(report(`${SAID_FINISHED}, and the record was put to it to look at`), "No bound allows it.\nCannot be reached: a bound follows from the problem")
      await until(() => at.asked === 2, 2000)
      expect(kept.has(id)).toBe(true); expect(at.claims).toEqual(["finished: nothing more can be gained", "cannot: a bound follows from the problem"])
      expect(kept.get(id)).toMatchObject({ looked: true, checking: { finished: false } })
      // a real gain: what was claimed before it is of a record that has changed
      writeFileSync(join(cwd, SCORE_FILE), [10, 4].map(score => JSON.stringify({ score, goal: "min" })).join("\n") + "\n")
      keeper.start(id, { turns: 50 }, Date.now(), { objective: "Lower the loss further", quiet: true } as never)
      // a new goal knows nothing of a check asked for the one before, and that check's report is no look at it
      expect(kept.get(id)?.checking).toBeUndefined(); expect(kept.get(id)?.looked).toBeFalsy()
      ends(report(`${SAID_CANNOT}, and that was put to it to check`), "I go on.")
      expect(kept.get(id)?.doubted).toBeFalsy()
      kept.get(id)!.checking = { finished: true, who: "Sim Claude" }
      appendFileSync(join(cwd, SCORE_FILE), JSON.stringify({ score: 1 }) + "\n")
      ends(person("go on"), "A new best.")
      expect(kept.get(id)?.checking).toBeUndefined()
      keeper.stop(id, "the test is over")
    })
  })
  // The person, 2026-12-15, after "Finished:" 3 and 10 minutes into an hour on Kaggle Titanic: the question put to the
  // model that looks named gains shrunk inside the noise as a reason the work was finished, and it agreed in seconds
  test("the model that looks at a claim of finished is told the noise is no reason, and how much of the time is left", () => {
    const a = start()
    a.keeper.start(a.id, { minutes: 50, turns: 50 }, Date.now(), { objective: "Lower the loss" })
    const task = secondTask("opinion", a.core.lab.session(a.id)!, "Sim", 0, 10, "the gains are inside the noise", undefined, true)
    expect(task).toContain("neither are gains that have shrunk inside the noise of the measure: the noise is the limit of the measure, not of the problem")
    expect(task).toMatch(/Of the time the person gave, (49|50) minutes are left: it runs until \d\d:\d\d\./)
    expect(task).toContain("name at most three methods, known or new, that were not used and could still bring a gain")
    a.keeper.stop(a.id, "the test is over")
    // a goal with no time: nothing is said of minutes
    const b = start()
    b.keeper.start(b.id, { turns: 50 }, Date.now(), { objective: "Lower the loss" })
    expect(secondTask("opinion", b.core.lab.session(b.id)!, "Sim", 0, 10, "done", undefined, true)).not.toContain("Of the time the person gave")
    b.keeper.stop(b.id, "the test is over")
  })
  test("a claim made while research paths are at work waits for them, and that is said once", async () => {
    const a = start()
    let asked = 0
    a.keeper.helping = () => true; a.keeper.paths = () => 2; a.keeper.second = () => { asked++; return "Sim Claude" }
    a.keeper.start(a.id, { turns: 50 }, Date.now(), { objective: "Lower the loss" })
    await a.core.lab.send(a.id, "hello, then is finished")
    await until(() => a.core.lab.session(a.id)!.record.status === "idle", 8000)
    await a.core.lab.send(a.id, `${KEEP_OPENING}: go on.`)
    const held = "The agent says the work is finished. 2 research paths are still at work: another model is asked to look at the record when they have ended, if the agent still says so then."
    await until(() => a.notices().includes(held), 8000)
    // said again by the agent while they work: not said again here, and nobody is asked yet
    await a.core.lab.send(a.id, `${KEEP_OPENING}: go on.`); await until(() => a.core.lab.session(a.id)!.record.status === "idle", 8000); await Bun.sleep(200)
    expect(a.notices().filter(n => n === held)).toHaveLength(1); expect(asked).toBe(0); expect(kept.get(a.id)?.claim).toBeDefined()
    // the paths have ended: the claim is put to another model
    a.keeper.helping = () => false; a.keeper.paths = () => 0
    a.keeper.wake(a.id, `${KEEP_OPENING}: go on.`)
    await until(() => asked === 1, 8000)
    a.keeper.stop(a.id, "the test is over")
  }, 30_000)
  test("a usage limit is waited out until it resets, and is not counted as a failure", async () => {
    const a = start()
    const reportLimitOnFailure = (fixture: ReturnType<typeof start>, name: string, resetIn: number) => {
      fixture.core.lab.onTurnEnd.unshift((_s, end) => {
        if (end.reason !== "error") return
        const at = Date.now()
        fixture.core.lab.limits.set("sim", { windows: [{ name, usedPercent: 100, resetsAt: at + resetIn }], reached: "rate limit reached", at })
      })
    }
    reportLimitOnFailure(a, "5 h", 60_000)
    a.keeper.start(a.id, { minutes: 10, turns: 50 })
    await a.core.lab.send(a.id, "fail now")
    await until(() => a.notices().some(n => n.includes("says a usage limit is reached (rate limit reached). Rogue Scientist asks it to go on at")), 8000)
    expect(kept.get(a.id)?.failed).toBe(0)
    // a limit that resets only after the time given ends it, into the Inbox
    const b = start()
    reportLimitOnFailure(b, "week", 3 * 3_600_000)
    b.keeper.start(b.id, { minutes: 30, turns: 50 })
    await b.core.lab.send(b.id, "fail now")
    await until(() => !kept.has(b.id), 8000)
    expect(b.notices().at(-1)).toContain("a usage limit is reached (rate limit reached), and it resets only at"); expect(b.inbox().some(i => i.kind === "blocked")).toBe(true)
    a.keeper.stop(a.id, "you ended it")
  }, 40_000)
})

test("a goal is what should be reached, a score that reaches it when one is named, and for how long", () => {
  expect(parseGoal("get the tour below 805 in 20m")).toEqual({ objective: "get the tour below 805", target: { value: 805, way: "min", strict: true }, minutes: 20, turns: KEEP_LIMITS.turns, timed: true })
  expect(parseGoal("reach 0.92 AUC within 2h 20 turns")).toMatchObject({ objective: "reach 0.92 AUC", target: { value: 0.92 }, minutes: 120, turns: 20 })
  expect(parseGoal("make it at least 0.9")).toMatchObject({ target: { value: 0.9, way: "max", strict: false }, timed: false })
  expect(parseGoal("make it at least 0.9")).not.toHaveProperty("minutes")
  expect(parseGoal("tidy the notebook")).toEqual({ objective: "tidy the notebook", turns: KEEP_LIMITS.turns, timed: false })
  expect(parseGoal("  ")).toBeUndefined()
  // below is beyond the number, at most includes it, and a bare number follows the direction of the score file
  expect(reached({ value: 805, way: "min", strict: true }, 805, "min")).toBe(false); expect(reached({ value: 805, way: "min", strict: true }, 804.99, "min")).toBe(true)
  expect(reached({ value: 0.92 }, 0.92, "max")).toBe(true); expect(reached({ value: 0.92 }, 0.93, "min")).toBe(false)
  expect(targetText({ value: 805, way: "min", strict: true })).toBe("below 805"); expect(targetText({ value: 0.92 }, "max")).toBe("at least 0.92")
  // Three readings that were wrong (an outside review, 2026-12-15). What the work may use is no score:
  expect(parseGoal("maximize AUC using under 8 GB")).not.toHaveProperty("target"); expect(parseGoal("train in under 30 minutes and get above 0.9")).toMatchObject({ target: { value: 0.9, way: "max", strict: true } })
  expect(parseGoal("with at most 4 GPUs reach 0.8")).toMatchObject({ target: { value: 0.8 } })
  // a score that has a unit, with no word before it that says it is what the work may use, is a score
  expect(parseGoal("get the runtime under 22 seconds")).toMatchObject({ target: { value: 22, way: "min", strict: true } }); expect(parseGoal("get the model below 8 GB")).toMatchObject({ target: { value: 8, way: "min" } })
  // of two phrases that match, the one that begins first is the one that was written
  expect(parseGoal("maximize AUC with no less than 0.85")).toMatchObject({ target: { value: 0.85, way: "max", strict: false } }); expect(parseGoal("keep the error to no more than 5")).toMatchObject({ target: { value: 5, way: "min", strict: false } })
  // a percent is kept as one, and is a part of one for a score that is
  const pct = parseGoal("get accuracy above 90%")!.target!
  expect(pct).toEqual({ value: 90, way: "max", strict: true, percent: true }); expect(targetText(pct)).toBe("above 90%")
  expect([0.91, 0.89, 91, 89].map(best => reached(pct, best, "max"))).toEqual([true, false, true, false])
  // the command: /goal alone, with words, and never a word that only begins like it
  expect(goalArg("/goal")).toBe(""); expect(goalArg("/goal  below 5 ")).toBe("below 5"); expect(goalArg("/goalie")).toBeUndefined(); expect(goalArg("say /goal")).toBeUndefined()
})

test("a time of day the person named, and a time counted from when they wrote it", () => {
  expect(parseGoal("lower the loss until 17:30")).toMatchObject({ objective: "lower the loss", until: "17:30", timed: true })
  expect(parseGoal("get the most accuracy by 5pm")).toMatchObject({ objective: "get the most accuracy", until: "17:00" })
  expect(parseGoal("train it until 9am tomorrow")).toMatchObject({ objective: "train it", until: "09:00", tomorrow: true })
  // a bare number is no time of day: it may be a score
  expect(parseGoal("get the error down by 5")).toMatchObject({ objective: "get the error down by 5", timed: false })
  expect(parseGoal("get the error down by 5")).not.toHaveProperty("until")
  const at = (h: number, m: number, day = 15) => new Date(2026, 11, day, h, m).getTime()
  // the first such time after it was written, or of the next day where "tomorrow" was said
  expect(untilOf("15:09", at(14, 9))).toBe(at(15, 9)); expect(untilOf("09:00", at(22, 0))).toBe(at(9, 0, 16))
  expect(untilOf("23:00", at(8, 0), true)).toBe(at(23, 0, 16)); expect(untilOf("25:00", at(8, 0))).toBeUndefined()
  // The minutes of a brief count from the person's last message, not from the brief or a report: in the race of
  // 2026-12-15 an hour asked for at 14:09 was kept until 15:12, and after a second brief until 15:38.
  const items = [{ kind: "user", id: "u1", ts: at(14, 9), text: "You have until 15:09 today (one hour from now).", source: "user" }, { kind: "user", id: "u2", ts: at(14, 20), text: "The literature survey has ended.", source: "collab" }] as Item[]
  expect(deadlineOf({ minutes: 60 }, items, at(14, 38))).toBe(at(15, 9)); expect(deadlineOf({ until: "15:09" }, items, at(14, 38))).toBe(at(15, 9))
  expect(deadlineOf({}, items, at(14, 38))).toBeUndefined(); expect(deadlineOf({ minutes: 10 }, [], at(14, 0))).toBe(at(14, 10))
  // a message that waited for a turn to end counts from when it was written, not from when it was sent on
  const queued = [{ kind: "user", id: "u1", ts: at(14, 31), wrote: at(14, 9), text: "Work for one hour.", source: "user" }] as Item[]
  expect(deadlineOf({ minutes: 60 }, queued, at(14, 38))).toBe(at(15, 9)); expect(deadlineOf({ until: "15:00" }, queued, at(14, 38))).toBe(at(15, 0))
  expect(goalOfBrief({ objective: "Highest accuracy", until: "15:09" })).toMatchObject({ until: "15:09", timed: true })
})

test("Rogue Scientist chooses the machine from what the job needs and what is there", () => {
  const local = { id: "local", label: "Local machine", status: "available" as const }
  const kaggle = { id: "kaggle", label: "Kaggle notebooks", status: "available" as const }
  const lease = { id: "lease-1", provider: "colab", accelerator: "T4", status: "ready" as const, createdAt: 0, deadlineAt: Date.now() + 3600_000 }
  expect(chooseMachine("cpu", 5, [], []).runtimeId).toBe("local")
  expect(chooseMachine("gpu", 20, [{ ...local, gpuName: "Apple M5 Pro" }, kaggle], [lease]).runtimeId).toBe("local") // short, and a GPU is here
  expect(chooseMachine("gpu", 240, [{ ...local, gpuName: "Apple M5 Pro" }, kaggle], [lease]).runtimeId).toBe("lease-1") // long: what the person approved
  expect(chooseMachine("gpu", 240, [local, kaggle], []).runtimeId).toBe("kaggle")
  expect(chooseMachine("gpu", 240, [{ ...local, gpuName: "Apple M5 Pro" }], []).runtimeId).toBe("local") // the only one
  expect(() => chooseMachine("gpu", 30, [local, { ...kaggle, status: "connect" as const }], [])).toThrow("Need from you:")
})

test("every agent has a mark of its own, the same wherever it is named", () => {
  expect(agentMark("GPT via Codex")).toMatchObject({ glyph: "■", short: "GPT" }); expect(agentMark("codex-cli").glyph).toBe("■")
  expect(agentMark("Claude via Claude Code")).toMatchObject({ glyph: "▲", short: "Claude" }); expect(agentMark("Gemini 4 Hydrogen High").glyph).toBe("◆")
  expect(agentMark("Qwen local")).toEqual(agentMark("Qwen local")); expect(new Set(["GPT", "Claude", "Gemini"].map(n => agentMark(n).color)).size).toBe(3)
})

describe("what the computer is doing now, for the agent that decides", () => {
  test("processors, memory and the jobs running here, as facts", () => {
    const job = (id: string, name: string, status: string, provider: string, startedAt: number) => ({ id, name, status, provider, project: "/p", createdAt: startedAt, startedAt }) as any
    const at = 1_000_000_000
    const running = runningHere([job("job-1", "cavity", "running", "local", at - 185_000), job("job-2", "deep", "queued", "local", at - 2000), job("job-3", "old", "completed", "local", at - 900_000), job("job-4", "far", "running", "kaggle", at - 5000)], at)
    expect(running.map(r => r.name)).toEqual(["cavity", "deep"])
    const usage = { cpu: 0.134, memoryUsed: 17.2 * 2 ** 30, memoryTotal: 24 * 2 ** 30, cores: 10 }
    const mac = process.platform === "darwin" ? "This Mac" : "This computer"
    expect(nowLine({ ...usage, running })).toBe(`${mac} now: 13% of its 10 processor cores busy, 17.2 of 24.0 GB memory in use, 2 jobs running here (cavity for 3m, deep for 2s).`)
    expect(nowLine({ ...usage, running: [] })).toBe(`${mac} now: 13% of its 10 processor cores busy, 17.2 of 24.0 GB memory in use, no job running here.`)
    // all the compute there is, for the agent that plans who runs where: facts, and how a job is sent to each
    const map = computeMap([
      { id: "local", label: "This machine", status: "available", cpuCount: 10, memoryBytes: 24 * 2 ** 30 },
      { id: "colab", label: "Google Colab", status: "available", balanceUnits: 12, accelerators: [{ id: "T4", label: "T4" }] },
      { id: "kaggle", label: "Kaggle", status: "available" },
      { id: "hf", label: "Hugging Face", status: "available" },
      { id: "other", label: "Elsewhere", status: "connect" },
    ], [], { ...usage, running: [] }, at)
    expect(map.split("\n")).toEqual([
      "Compute there is to plan with (roguescientist compute resources lists it again, roguescientist compute now says what this computer is doing):",
      `- ${mac} (the default, or --runtime local): 10 processor cores, 24.0 GB memory, no GPU. Costs nothing, holds the files, and a job starts at once. Now: 13% of its 10 processor cores busy, 17.2 of 24.0 GB memory in use, no job running here.`,
      "- Google Colab (roguescientist compute allocate --accelerator NAME --minutes N, then --runtime ID): machines from processors to large GPUs (T4), paid from the compute units on the account, which are all that can be spent there. Colab reports 12.00 units now. Colab says no rate before a machine is taken: what one uses an hour is measured as it comes, and one that does not fit the units free is given back at once. One job at a time on each machine, files up to 64 MB; roguescientist compute release ID gives it back. Yours to take when what it adds is worth what it takes from the units: what is spent does not come back.",
      "- Kaggle (--runtime kaggle): signed in and costs nothing. Each job there has a machine of 4 processor cores to itself, and Kaggle runs at most 5 jobs on processors at once: more are refused (\"Maximum batch CPU session count of 5 reached\"). Several runs can share one job's 4 cores. A machine apart from this one, processors only. The job's files are sent there (name them with --input, up to 1 GB) and what it writes comes back (--output). Data that Kaggle holds already need not be sent: --competition NAME attaches a competition's own files and --dataset OWNER/NAME a dataset, under /kaggle/input (the job's log begins with the path of each file). It has no network, so it has what Kaggle's Python image has. It starts in minutes, not seconds: it suits long runs beside the work here, not a quick try. roguescientist compute stop ends a job there by removing its notebook, so nothing of a stopped job comes back.",
      "- Hugging Face: paid. The person approves each job in the Compute pane, so it is not yours to start.",
      "- Elsewhere: not signed in, so not usable now.",
    ])
    expect(computeMap([], [])).toBe("")
    // how the computer was used since the agent was last asked to go on: what became of its plan, as a fact
    const looks = Array.from({ length: 120 }, (_, i) => ({ at: at + i * 5000, cpu: i < 40 ? 0.05 : 0.3, jobs: i < 40 ? 0 : i < 100 ? 1 : 2 }))
    expect(usedSince(looks, at, at + 600_000)).toBe("Since you were last asked to go on (10m ago), its processors were 22% busy on average; no job ran here for 33% of that time, and at most 2 jobs ran at the same time.")
    expect(usedSince(looks.map(l => ({ ...l, jobs: 0 })), at, at + 600_000)).toContain("; no job ran here at all.")
    expect(usedSince(looks.slice(0, 3), at, at + 600_000)).toBeUndefined(); expect(usedSince(looks, at, at + 30_000)).toBeUndefined()
  })

  test("the cores a job used are said as they were measured, and nothing is said of a job too short or elsewhere", () => {
    const at = 1_000_000
    const job = (name: string, seconds: number, cpuPercent: number | undefined, more: object = {}) => ({ id: "job-" + name, name, provider: "local", status: "completed", endedAt: at + seconds * 1000, usage: { elapsedMs: seconds * 1000, cpuPercent }, ...more }) as any
    expect(jobUsed(job("check", 202, 99), 15)).toBe("It ran for 3m and used about 1.0 of the 15 processor cores here.")
    expect(jobUsed(job("wide", 45, 1180), 15)).toBe("It ran for 45s and used about 12 of the 15 processor cores here.")
    // measured over the whole run where it was: the last look alone is how the job ended
    expect(jobUsed(job("phases", 120, 100, { usage: { elapsedMs: 120_000, cpuPercent: 100, cpuAveragePercent: 240, cpuPeakPercent: 610 } }), 15)).toBe("It ran for 2m and used about 2.4 of the 15 processor cores here on average, 6.1 at most.")
    expect(jobUsed(job("short", 4, 99), 15)).toBeUndefined()
    // the most memory it held, where it was measured
    expect(jobUsed(job("big", 202, 99, { usage: { elapsedMs: 202_000, cpuPercent: 99, memoryBytes: 2 ** 30, memoryPeakBytes: 6.5 * 2 ** 30 } }), 15)).toBe("It ran for 3m and used about 1.0 of the 15 processor cores here, and held at most 6.5 GB of memory.")
    // A container is not measured here: the docker command only waits for it. On a benchmark night a container that
    // Docker killed read "used about 0.0 of the 15 processor cores" (2026-12-15).
    expect(jobUsed(job("box", 202, 0, { argv: ["docker", "run", "--rm", "img", "python", "train.py"] }), 15)).toBe("It ran for 3m in a Docker container: what the container used is not measured here, only the docker command that waited for it.")
    expect(jobUsed(job("box-sh", 202, 0, { argv: ["/bin/sh", "-c", "cd x && docker container run img"] }), 15)).toStartWith("It ran for 3m in a Docker container")
    expect(jobUsed(job("not-box", 202, 99, { argv: ["python", "dockerize.py", "run"] }), 15)).toBe("It ran for 3m and used about 1.0 of the 15 processor cores here.")
    expect(jobUsed(job("away", 202, 99, { provider: "kaggle" }), 15)).toBeUndefined()
    expect(jobUsed(job("going", 202, 99, { status: "running" }), 15)).toBeUndefined()
    expect(jobUsed(job("unmeasured", 202, undefined), 15)).toBeUndefined()
    const jobs = [job("a", 202, 99), job("b", 95, 101), job("c", 30, 400), job("short", 4, 99), job("away", 300, 99, { provider: "kaggle" })]
    expect(jobsUsed(jobs, at, at + 600_000, 15)).toBe("The 3 jobs of 10 seconds or more that ended here in that time used about 2.0 of the 15 processor cores each on average and 4.0 at most; the longest ran for 3m.")
    expect(jobsUsed(jobs.slice(0, 1), at, at + 600_000, 15, "in the last 30 minutes")).toBe("The one job of 10 seconds or more that ended here in the last 30 minutes ran for 3m and used about 1.0 of the 15 processor cores.")
    expect(jobsUsed(jobs, at + 250_000, at + 600_000, 15)).toBeUndefined()
  })

  test("free compute elsewhere is the agent's to start: prepaid credit on Hugging Face, Colab's machine without units", () => {
    const at = 1_000_000
    const map = computeMap([
      { id: "hf", label: "Hugging Face Jobs", status: "available", billingMode: "prepaid", creditUsd: 5,
        credits: [{ type: "granted", usd: 1.5, expiresAt: Date.UTC(2027, 0, 31) }, { type: "granted", usd: 3.5, expiresAt: Date.UTC(2028, 0, 31) }] },
      { id: "colab", label: "Google Colab", status: "available", balanceUnits: 0, accelerators: [{ id: "t4", label: "T4" }] },
    ] as any, [], undefined, at, 0.03)
    expect(map).toContain("- Hugging Face (--runtime hf --flavor NAME --image IMAGE --minutes N): machines by the minute")
    // the balance is the one Hugging Face reports, with the part that ends first and what running jobs keep back
    expect(map).toContain("Hugging Face reports $5.00 of it now ($1.50 of it ends on 2027-01-31); the jobs running there can still cost $0.03, so about $4.97 is free. A job that could cost more than that is not started.")
    // a balance that could not be read is said as that, and nothing is started on a guess
    expect(computeMap([{ id: "hf", label: "Hugging Face Jobs", status: "available", billingMode: "prepaid" }] as any, [], undefined, at))
      .toContain("Hugging Face did not report how much is there just now, so a job there is not yours to start until it does.")
    expect(map).toContain("- Google Colab: the account has no paid units, so only Colab's free machine is there and nothing can be charged. roguescientist compute allocate --accelerator cpu --minutes N gives one")
    // an account that is billed afterwards stays the person's to approve
    const paid = computeMap([{ id: "hf", label: "Hugging Face Jobs", status: "available" }, { id: "colab", label: "Google Colab", status: "available", balanceUnits: 12 }] as any, [], undefined, at)
    expect(paid).toContain("- Hugging Face: paid. The person approves each job in the Compute pane, so it is not yours to start.")
    // Colab's units are the agent's to take machines within, as Hugging Face's prepaid credit (the person's word, 2026-12-17):
    // what is on the account, what the machines held keep back, and what each kind was measured to use
    expect(paid).toContain("Colab reports 12.00 units now. Colab says no rate before a machine is taken")
    expect(paid).not.toContain("the person approves one in the Compute pane")
    const holding = computeMap([{ id: "colab", label: "Google Colab", status: "available", balanceUnits: 12 }] as any, [], undefined, at, 0, { held: 3.5, rates: { t4: 1.96 } })
    expect(holding).toContain("Colab reports 12.00 units now; the machines held there can still use 3.50, so about 8.50 are free. Colab says no rate before a machine is taken: what one uses an hour is measured as it comes (so far, in units an hour: t4 1.96), and one that does not fit the units free is given back at once.")
    // units that could not be read are said as that
    expect(computeMap([{ id: "colab", label: "Google Colab", status: "available" }] as any, [], undefined, at)).toContain("Colab did not report how many are there just now, so a machine there is not yours to take until it does.")
  })

  test("an agent told only a problem's name is told where it can be looked up", () => {
    const said = lookups([{ id: "kaggle", label: "Kaggle notebooks", status: "available" }, { id: "hf", label: "Hugging Face Jobs", status: "connect" }] as any)
    expect(said).toContain("- Kaggle is signed in: roguescientist research kaggle search WORDS finds competitions")
    expect(said).toContain("A submission is never sent by an agent")
    // an account that is not signed in is not offered, and with none there is nothing to say
    expect(said).not.toContain("Hugging Face")
    expect(lookups([{ id: "local", label: "This Mac", status: "available" }] as any)).toBe("")
  })

  test("a job on another machine says how much of that machine it used", () => {
    const job = { id: "job-1", provider: "kaggle", status: "completed", name: "search", usage: { elapsedMs: 1_600_000, cpuAveragePercent: 101, cpuCount: 4 } } as any
    expect(jobUsed(job, 15)).toBe("It ran for 26m on Kaggle and used about 1.0 of the 4 processor cores of the machine there.")
    expect(jobUsed({ ...job, usage: { ...job.usage, gpuPercent: 46.2, gpuMemoryBytes: 0.5 * 2 ** 30, gpuMemoryTotalBytes: 30 * 2 ** 30 } }, 15))
      .toContain("processor cores of the machine there. Its GPU was busy 46% of the time on average, holding at most 0.5 of 30.0 GB of its memory.")
    // a machine that did not say what it has is not guessed at
    expect(jobUsed({ ...job, usage: { elapsedMs: 1_600_000, cpuAveragePercent: 101 } }, 15)).toBeUndefined()
  })

  test("where a round's jobs ran is said for every machine the agent can start a job on", () => {
    const at = 1000, mac = process.platform === "darwin" ? "this Mac" : "this computer"
    const all = [{ id: "local", status: "available" }, { id: "kaggle", status: "available" }, { id: "colab", label: "Google Colab", status: "available" }, { id: "hf", status: "available" }] as any
    const job = (provider: string) => ({ provider, createdAt: at + 5 }) as any
    expect(ranWhere([job("local"), job("local"), job("local")], all, at, at + 100)).toBe(`Of the 3 jobs started in that time, all ran on ${mac} and none on Kaggle.`)
    expect(ranWhere([job("local"), job("local"), job("kaggle")], all, at, at + 100)).toBe(`Of the 3 jobs started in that time, 2 ran on ${mac} and 1 ran on Kaggle.`)
    expect(ranWhere([job("local")], all, at, at + 100)).toBe(`The one job started in that time ran on ${mac} and none on Kaggle.`)
    expect(ranWhere([job("kaggle"), job("colab"), job("local")], all, at, at + 100)).toBe(`Of the 3 jobs started in that time, 1 ran on ${mac}, 1 ran on Kaggle and 1 ran on Google Colab.`)
    // one machine only, or no job: nothing to say
    // Colab's free machine and Hugging Face's prepaid credit are the agent's to start too, so a round that left them unused is told so
    const free = [{ id: "local", status: "available" }, { id: "kaggle", status: "available" }, { id: "colab", label: "Google Colab", status: "available", balanceUnits: 0 }, { id: "hf", status: "available", billingMode: "prepaid", creditUsd: 5 }] as any
    expect(ranWhere([job("local"), job("local")], free, at, at + 100)).toBe(`Of the 2 jobs started in that time, all ran on ${mac}, none ran on Kaggle, none ran on Google Colab and none on Hugging Face.`)
    // Colab with units on the account is the agent's to take machines on too
    expect(ranWhere([job("local")], [{ id: "local", status: "available" }, { id: "colab", label: "Google Colab", status: "available", balanceUnits: 40 }] as any, at, at + 100)).toBe(`The one job started in that time ran on ${mac} and none on Google Colab.`)
    expect(ranWhere([job("local")], all.slice(0, 1), at, at + 100)).toBeUndefined()
    expect(ranWhere([], all, at, at + 100)).toBeUndefined()
  })

  test("a connected machine that runs nothing is named, as a fact and with no instruction", () => {
    const free = [{ id: "local", status: "available" }, { id: "kaggle", status: "available" }, { id: "colab", label: "Google Colab", status: "available", balanceUnits: 0 }, { id: "hf", status: "available", billingMode: "prepaid", creditUsd: 5 }] as any
    const job = (provider: string, status = "running") => ({ provider, status }) as any
    const said = standsIdle([job("local")], free)!
    // credit is the person's money: named as idle, and its spending left a judgement
    expect(said).toBe("Standing idle: Kaggle and Google Colab run no job now. Hugging Face, paid from credit, runs no job either.")
    expect(standsIdle([job("local"), job("kaggle", "queued"), job("hf")], free)).toStartWith("Standing idle: Google Colab runs no job now.")
    // a job that ended does not count, and with every free machine at work nothing is said
    expect(standsIdle([job("kaggle", "completed"), job("colab")], free)).toStartWith("Standing idle: Kaggle runs no job now.")
    expect(standsIdle([job("kaggle"), job("colab")], free)).toBeUndefined()
    // this computer with most of its cores free is idle compute too
    const mac = process.platform === "darwin" ? "This Mac" : "This computer"
    expect(standsIdle([job("kaggle"), job("colab")], free, { cpu: 0.2, cores: 15 } as any)).toBe(`Standing idle: ${mac} has about 12 of its 15 processor cores free. Hugging Face, paid from credit, runs no job either.`)
    // Colab's units are spent by judgement as the credit is: named beside what is idle, never as idle by itself
    const units = [{ id: "local", status: "available" }, { id: "kaggle", status: "available" }, { id: "colab", label: "Google Colab", status: "available", balanceUnits: 40 }, { id: "hf", status: "available", billingMode: "prepaid", creditUsd: 5 }] as any
    expect(standsIdle([], units)).toBe("Standing idle: Kaggle runs no job now. Google Colab, paid from units, and Hugging Face, paid from credit, run no job either.")
    expect(standsIdle([], units.slice(0, 3), { cpu: 0.9, cores: 15 } as any)).toBe("Standing idle: Kaggle runs no job now. Google Colab, paid from units, runs no job either.")
    expect(standsIdle([job("kaggle")], [{ id: "local", status: "available" }, { id: "colab", label: "Google Colab", status: "available", balanceUnits: 40 }] as any, { cpu: 0.9, cores: 15 } as any)).toBeUndefined()
  })
})

describe("a goal taken up again after Rogue Scientist was closed", () => {
  test("the agent is told which jobs had not ended and what its brief said was next, and nothing more when there is neither", () => {
    const cut = "Rogue Scientist was closed and opened again while you were working, and your last turn ended with it: a command that was running then may not have finished, so look at what is there before you go on."
    expect(restartNote()).toBe(cut); expect(restartNote({ plan: [], jobs: [] })).toBe(cut)
    expect(restartNote({ plan: ["tilted bands", "merge the best of each puzzle"], jobs: ["job-0123456789abcdef (running)", "job-fedcba9876543210 (completed)"] })).toBe(
      `${cut} Jobs of this work that had not ended when Rogue Scientist closed, and how each stands now: job-0123456789abcdef (running), job-fedcba9876543210 (completed). Look at each (roguescientist compute status ID) before you start one like it again. What your brief said was running or next: tilted bands · merge the best of each puzzle.`)
  })
  test("where a compute manager gives the machines out, a restart names only the jobs the one that leads started itself", () => {
    const jobs = [
      { id: "job-path", status: "running", sessionId: "path" }, { id: "job-own", status: "queued", sessionId: "lead" },
      { id: "job-done", status: "completed", sessionId: "path" }, { id: "job-other", status: "running", sessionId: "elsewhere" },
    ]
    const theirs = (job: { sessionId?: string }) => job.sessionId === "lead" || job.sessionId === "path"
    // with no manager: every job of its work that has not ended, and one named last time with how it ended
    expect(jobsToTell(jobs, "lead", false, new Set(["job-done"]), theirs)).toEqual(["job-path (running)", "job-own (queued)", "job-done (completed)"])
    // with one: a path that goes on has its own jobs in hand. In a live run each restart sent the lead to
    // "roguescientist compute status ID" for a path's job, ten times in 90 minutes (Santa, 2026-12-18)
    expect(jobsToTell(jobs, "lead", true, new Set(["job-done"]), theirs)).toEqual(["job-own (queued)"])
    expect(restartNote({ plan: [], jobs: jobsToTell(jobs.slice(0, 1), "lead", true, new Set(), theirs), own: false })).not.toContain("compute status")
    // roguescientist goal says the jobs and the idle machines in two lines, which one with a manager is not given
    expect(machineLines([{ provider: "local" }, { provider: "local" }, { provider: "kaggle" }], "Standing idle: Kaggle runs no job now.")).toEqual(["Jobs running or waiting now: 3 (local 2, kaggle 1).", "Standing idle: Kaggle runs no job now."])
    expect(machineLines([])).toEqual(["No Rogue Scientist job runs now."])
  })
  test("it is told which of the agents it had asked for ended with the closing, and whether its own turn did", () => {
    // a live run (2026-12-12): the one that led waited for four paths at the closing. It was told that its turn had ended with it, and nothing of the paths
    const was = "Rogue Scientist was closed while this turn was running. The agent process ended with it; send a message to continue."
    const kept = "Rogue Scientist was closed while this turn was running. The agent is kept at work here, so it goes on by itself when Rogue Scientist is open again."
    const dir = tempDir(), store = new Store(join(dir, "roguescientist.db"))
    const session = (id: string, at: number, more: object = {}) => store.saveSession({ id, title: id, provider: "sim", cwd: dir, origin: "roguescientist", status: "idle", createdAt: at, updatedAt: at, ...more } as any)
    const put = (id: string, items: Array<[kind: string, ts: number, text: string]>) => store.saveItems(id, items.map(([kind, ts, text], i) => ({ seq: store.nextSeq(id) + i, item: { kind, id: `${id}-${ts}-${i}`, ts, text, ...(kind === "notice" ? { level: "warn" } : kind === "user" ? { source: "collab" } : {}) } as any })))
    session("lead", 1)
    put("lead", [["user", 100, "go on"], ["assistant", 200, "Four paths are at work."]])
    // two paths were working at the closing, one had answered before it, and one is the path of another conversation
    session("p2", 20, { parentId: "lead", title: "↳ basis-swap · the task of the second" }); put("p2", [["assistant", 250, "at work"], ["notice", 300, was]])
    session("p1", 10, { parentId: "lead", title: "↳ window-rewrite · the task of the first" }); put("p1", [["notice", 300, was]])
    session("p3", 30, { parentId: "lead", title: "↳ pool-select · the task of the third" }); put("p3", [["assistant", 150, "The answer."]])
    session("other", 5); session("p4", 40, { parentId: "other", title: "↳ elsewhere · a task" }); put("p4", [["notice", 300, was]])
    expect(cutBy(store, "lead")).toEqual({ cut: ["window-rewrite", "basis-swap"], own: false })
    expect(restartNote({ plan: ["window-rewrite"], jobs: [], ...cutBy(store, "lead") })).toBe(
      "Rogue Scientist was closed and opened again. Your last turn had ended before it closed. 2 of the agents you had asked for were working when it closed and ended with it. None of them is at work now: window-rewrite, basis-swap. What your brief said was running or next: window-rewrite.")
    expect(restartNote({ plan: [], jobs: [], cut: ["basis-swap"], own: true })).toBe(
      "Rogue Scientist was closed and opened again while you were working, and your last turn ended with it: a command that was running then may not have finished, so look at what is there before you go on. One of the agents you had asked for was working when it closed and ended with it. It is not at work now: basis-swap.")
    expect(/[\u2013\u2014]/.test(restartNote({ plan: ["a"], jobs: ["job-1 (running)"], cut: ["a", "b"], own: false }))).toBe(false)
    // its own turn was cut as well: the notice is the last of its conversation
    put("lead", [["notice", 300, kept]])
    expect(cutBy(store, "lead")).toEqual({ cut: ["window-rewrite", "basis-swap"], own: true })
    // told at the restart, it has had a turn since: a path left where the closing cut it is not named at the next closing
    put("lead", [["user", 400, "Rogue Scientist keeps you working"], ["assistant", 500, "Carried on."]])
    expect(cutBy(store, "lead")).toEqual({ cut: [], own: false })
    // and a path that went on after it was cut is at work or has answered: not cut
    session("p5", 50, { parentId: "lead", title: "↳ forward-basis · the task of the fifth" }); put("p5", [["notice", 600, was], ["user", 700, "go on"], ["assistant", 800, "Done."]])
    session("p6", 60, { parentId: "lead", title: "↳ upper-chains · the task of the sixth" }); put("p6", [["notice", 600, was]])
    expect(cutBy(store, "lead")).toEqual({ cut: ["upper-chains"], own: false })
    // the survey and a view are not research paths: cut by a closing, they are not "agents you had asked for" (a live run,
    // 2026-12-15). The survey the agent asked for is started again (src/boot.ts), and is said as that
    session("s1", 70, { parentId: "lead", title: "↳ prior-work · A literature survey" }); put("s1", [["notice", 600, was]])
    expect(cutBy(store, "lead")).toEqual({ cut: ["upper-chains"], own: false, survey: true })
    // the compute manager is nothing of the one that leads: a restart said "the view of compute-manager" (a live run, 2026-12-18)
    session("m1", 80, { parentId: "lead", title: MANAGER_TITLE }); put("m1", [["notice", 600, was]])
    expect(cutBy(store, "lead")).toEqual({ cut: ["upper-chains"], own: false, survey: true })
    expect(restartNote({ plan: [], jobs: [], ...cutBy(store, "lead") })).toBe(
      "Rogue Scientist was closed and opened again. Your last turn had ended before it closed. One of the agents you had asked for was working when it closed and ended with it. It is not at work now: upper-chains. The literature survey you asked for was at work when it closed: it starts again, on what its record holds.")
    session("s2", 80, { parentId: "lead", title: "↳ fresh-mind-groq · A view before the work begins" }); put("s2", [["notice", 600, was]])
    expect(cutBy(store, "lead")).toMatchObject({ started: ["the view of groq"], survey: true })
    expect(restartNote({ plan: [], jobs: [], cut: [], own: false, started: ["the view of groq", "the view of nvidia"] })).toBe(
      "Rogue Scientist was closed and opened again. Your last turn had ended before it closed. Rogue Scientist had started the view of groq and the view of nvidia itself: they were at work when it closed and ended with it.")
    // a conversation with nothing in it
    expect(cutBy(store, "nobody")).toEqual({ cut: [], own: false })
    store.close()
  })
  test("a score that differs only in its last digits is no gain", () => {
    expect(realGain(22.08151351088039, 22.08151351088036, "min")).toBe(false); expect(realGain(22.2, 22.1, "min")).toBe(true); expect(realGain(0.8, 0.9, "max")).toBe(true)
  })
})

describe("what the agent needs, on the card that waits for the person", () => {
  test("is cut after a whole word and marked as cut", () => {
    const need = "tell me whether to retry on an h200 later, or to use a machine that is free now (a Hugging Face A100 at $2.50 an hour, or Kaggle's free GPUs). Switching would mean not every run is on the h200 you asked for"
    const cut = atWord(need)
    expect(cut.length).toBeLessThanOrEqual(161)
    expect(cut.endsWith("…")).toBe(true)
    expect(need.startsWith(cut.slice(0, -1))).toBe(true)
    expect(need[cut.length - 1]).toBe(" ")
    expect(atWord("send the file")).toBe("send the file")
  })
})
