/** The judge (src/board/judge.ts): the person's command, run by Rogue Scientist on the best row of the score file, and what is said of it. */
import { afterEach, describe, expect, test } from "bun:test"
import { appendFileSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { createHash } from "node:crypto"
import { join } from "node:path"
import { boot } from "../src/boot"
import { JUDGE_OPENING, bestRow, disprovedIn, judgeArgv, judgeFiles, judgeFor, judgeText, judged, judgedHolds, judgedLine, numberIn, readJudges, readScoreFile, runJudge, scoreLines, sameScore, setJudge, splitCommand } from "../src/board/judge"
import { FEED_LIMITS, Feed } from "../src/board/feed"
import { rowHash } from "../src/board/row-identity"
import { scorePanel } from "../src/ui/kit/board"
import { SCORE_FILE } from "../src/core/name"
import { scoreCount } from "../src/board/score"
import { KEEP_OPENING, judgeShort, keeping, kept, savedOpen, targetMet } from "../src/board/keep"
import { tempDir, until } from "./helpers"

const NAMES = ["ROGUESCIENTIST_HOME", "ROGUESCIENTIST_PROVIDERS", "ROGUESCIENTIST_DISCOVERY", "ROGUESCIENTIST_SIM_SPEED", "ROGUESCIENTIST_BOARD_FEEDBACK", "ROGUESCIENTIST_KEEP_WAIT_MS"]
const before = Object.fromEntries(NAMES.map(n => [n, process.env[n]]))
const cores: Array<{ shutdown(): Promise<number> }> = []
afterEach(async () => { for (const c of cores.splice(0)) await c.shutdown(); for (const n of NAMES) { if (before[n] === undefined) delete process.env[n]; else process.env[n] = before[n] } })
const jsonl = (rows: object[]) => rows.map(r => JSON.stringify(r)).join("\n") + "\n"
/** A judge that prints what a "model" file holds, as a judge would print a score. */
const JUDGE = 'const t = await Bun.file(process.argv[2]!).text(); if (t.startsWith("fail")) { console.error("refused: " + t.trim()); process.exit(1) } console.log("fit_seconds: 3.1"); console.log(t.trim())\n'

describe("the judge", () => {
  test("a command is words, and nothing of a shell", () => {
    expect(splitCommand("python3 judge.py {model}")).toEqual({ words: ["python3", "judge.py", "{model}"] })
    expect(splitCommand(`  bun 'my judge.ts' "a b"  --best ""`)).toEqual({ words: ["bun", "my judge.ts", "a b", "--best", ""] })
    for (const bad of ["a | b", "a && b", "a; b", "a > f", "echo `x`", "echo $(x)", "a $HOME", "a\\ b"]) expect(splitCommand(bad)).toMatchObject({ error: expect.stringContaining("run without a shell") })
    expect(splitCommand("say 'unclosed")).toEqual({ error: "A quote in the command is not closed." }); expect(splitCommand("   ")).toEqual({ error: "There is no command." })
  })
  test("its blanks are filled from the best row, each as one word, whatever the row holds", () => {
    expect(judgeArgv("python3 judge.py {model} --seed {seed}", { model: "models/a b.py", seed: 7 })).toEqual({ argv: ["python3", "judge.py", "models/a b.py", "--seed", "7"] })
    // what an agent writes into a row stays one argument: there is no shell for it to be a command in
    expect(judgeArgv("judge {model}", { model: "x; rm -rf ~ && $(curl evil)" })).toEqual({ argv: ["judge", "x; rm -rf ~ && $(curl evil)"] })
    expect(judgeArgv("judge {model} {seed}", { score: 1, model: { a: 1 } })).toEqual({ error: `the best row of ${SCORE_FILE} has nothing in "model", "seed", which the judge's command needs` })
  })
  test("the number a judge printed, and whether it is the row's", () => {
    expect(numberIn("fit_seconds: 3.43\nvalidation_characters: 248418\nval_bpc: 2.347622\n")).toEqual({ value: 2.347622, text: "2.347622" })
    expect(numberIn("score 1.5e-3 done\n\n")).toEqual({ value: 0.0015, text: "1.5e-3" }); expect(numberIn("side=-7.25 ok")).toEqual({ value: -7.25, text: "-7.25" }); expect(numberIn("nothing here\n")).toBeUndefined(); expect(numberIn("fit_seconds: 3.1\ndone\n")).toBeUndefined()
    // the same to as many decimals as the judge wrote
    expect(sameScore({ value: 2.347622, text: "2.347622" }, 2.347622)).toBe(true); expect(sameScore({ value: 22.150006, text: "22.150006" }, 22.150005504170053)).toBe(true)
    expect(sameScore({ value: 22.150006, text: "22.150006" }, 22.1500049)).toBe(false); expect(sameScore({ value: 2.35, text: "2.35" }, 2.347622)).toBe(true); expect(sameScore({ value: 2.36, text: "2.36" }, 2.347622)).toBe(false)
    expect(sameScore({ value: 3, text: "3" }, 3.4)).toBe(true); expect(sameScore({ value: 3, text: "3" }, 3.6)).toBe(false)
    // a judge that measured a model that diverged prints nan: a number, and never the row's
    expect(numberIn("val_bpc: nan\n")).toEqual({ value: NaN, text: "nan" }); expect(numberIn("loss -inf")).toEqual({ value: -Infinity, text: "-inf" }); expect(numberIn("score: Infinity")).toEqual({ value: Infinity, text: "Infinity" })
    expect(numberIn("info: done\n")).toBeUndefined(); expect(numberIn("nanoseconds 12")).toEqual({ value: 12, text: "12" }); expect(sameScore({ value: NaN, text: "nan" }, 2.3)).toBe(false)
  })
  test("the best row is the first with the best score", () => {
    process.env.ROGUESCIENTIST_HOME = tempDir("roguescientist-judge-home-") // the rows a judge disproved are read from it: never the person's
    const dir = tempDir("roguescientist-judge-")
    expect(bestRow(dir)).toBeUndefined()
    writeFileSync(join(dir, SCORE_FILE), jsonl([{ score: 3, goal: "min", model: "a" }, { note: "no score" }, { score: 2, model: "b" }, { score: 2, model: "c" }]) + "{bro")
    // a row with a note and no score is an attempt that ended without one: it is counted as tried, and is never the best
    expect(bestRow(dir)).toEqual({ best: { n: 3, score: 2, row: { score: 2, model: "b" } }, goal: "min", tried: 4 })
    // a row taken back no longer counts, and the best of the rest is the best; NaN as Python writes it is an attempt that failed
    writeFileSync(join(dir, SCORE_FILE), jsonl([{ score: 2.2, goal: "min", note: "lr 0.1" }, { score: 1.5, note: "copied the wrong number" }, { score: 2.18, note: "correction of row 2" }]))
    expect(bestRow(dir)!.best).toMatchObject({ n: 2, score: 1.5 })
    writeFileSync(join(dir, SCORE_FILE), jsonl([{ retracts: 2, note: "copied the wrong number" }]) + '{"score": NaN, "note": "lr 3"}\n', { flag: "a" })
    expect(bestRow(dir)).toMatchObject({ best: { n: 3, score: 2.18 }, tried: 4 }); expect(readScoreFile(dir)).toMatchObject({ failed: 1, taken: new Set([2]) })
  })
  test("a score file is read once and then only where it grew, also one of many megabytes", () => {
    const dir = tempDir("roguescientist-score-read-"), file = join(dir, SCORE_FILE)
    expect(readScoreFile(dir)).toBeUndefined(); expect(scoreLines(dir)).toBeNull()
    writeFileSync(file, jsonl([{ score: 3, goal: "min", note: "a" }, { note: "tried and gave none" }, { score: 2.5, note: "b" }]))
    const one = readScoreFile(dir)!
    expect(one).toMatchObject({ tried: 3, unscored: 1, best: { n: 3, score: 2.5 } }); expect(scoreLines(dir)).toBe(3)
    // nothing written: the same reading, not a new one of the whole file
    expect(readScoreFile(dir)).toBe(one)
    // a row added: the rows before keep their numbers, and the reading handed out before is as it was
    appendFileSync(file, jsonl([{ score: 2.1, note: "c" }]))
    const two = readScoreFile(dir)!
    expect(two).toMatchObject({ tried: 4, best: { n: 4, score: 2.1 } }); expect(two).not.toBe(one); expect(one.tried).toBe(3)
    // a line still being written is a row of the file and is not read; whole, it is
    appendFileSync(file, '{"score": 1.9, "no')
    expect(readScoreFile(dir)).toMatchObject({ tried: 4, best: { n: 4 } }); expect(scoreLines(dir)).toBe(5)
    appendFileSync(file, 'te": "d"}')
    expect(readScoreFile(dir)).toMatchObject({ tried: 5, best: { n: 5, score: 1.9 } })
    appendFileSync(file, "\n" + jsonl([{ retracts: 5, note: "wrong file" }]))
    expect(readScoreFile(dir)).toMatchObject({ tried: 5, best: { n: 4, score: 2.1 }, taken: new Set([5]) }); expect(scoreLines(dir)).toBe(6)
    // written anew, shorter or longer: read anew, and nothing of the file before is left
    writeFileSync(file, jsonl([{ score: 9, goal: "max", note: "new work" }]))
    expect(readScoreFile(dir)).toMatchObject({ tried: 1, goal: "max", best: { n: 1, score: 9 } })
    writeFileSync(file, jsonl(Array.from({ length: 40 }, (_, i) => ({ score: 100 - i, goal: "min", note: `other work ${i}` }))))
    expect(readScoreFile(dir)).toMatchObject({ tried: 40, goal: "min", best: { n: 40, score: 61 } })
    // A file of 34 MB and 72,000 rows, as a live run of 19 hours left it (2026-12-09). Past 32 MB nothing of it was
    // read: what keeps a goal saw no score, and roguescientist lines said "0 attempts by paths".
    const big = tempDir("roguescientist-score-big-"), note = "x".repeat(460)
    const lines: string[] = []
    for (let i = 0; i < 72_000; i++) lines.push(JSON.stringify(i % 350 ? { path: `p${i % 86}`, note } : { path: `p${i % 86}`, score: 28 - i / 12_000, goal: "min", note }))
    writeFileSync(join(big, SCORE_FILE), lines.join("\n") + "\n")
    expect(statSync(join(big, SCORE_FILE)).size).toBeGreaterThan(32 * 1024 * 1024)
    const read = readScoreFile(big)!
    expect(read).toMatchObject({ tried: 72_000, unscored: 72_000 - 206, best: { n: 71_751 } }); expect(scoreLines(big)).toBe(72_000)
    appendFileSync(join(big, SCORE_FILE), jsonl([{ path: "p1", score: 21, note: "one more" }]))
    expect(readScoreFile(big)).toMatchObject({ tried: 72_001, best: { n: 72_001, score: 21 } })
    // larger than is read at all: said as not read, never as an empty file
    const saved = FEED_LIMITS.score
    try { FEED_LIMITS.score = 1000; expect(readScoreFile(big)).toBeUndefined(); expect(scoreLines(big)).toBeUndefined() } finally { FEED_LIMITS.score = saved }
    expect(readScoreFile(big)).toMatchObject({ tried: 72_001 })
  })
  test("set for a directory, it runs on the best row and says whether the row's number is the judge's", async () => {
    process.env.ROGUESCIENTIST_HOME = tempDir("roguescientist-judge-home-")
    const dir = tempDir("roguescientist-judge-work-")
    expect(judgeFor(dir)).toBeUndefined(); expect(await runJudge(dir)).toBeUndefined()
    expect(setJudge(dir, "bun judge.ts | tee log")).toContain("run without a shell"); expect(readJudges()).toEqual({})
    expect(setJudge(dir, ` ${process.execPath} judge.ts {model} `, 5)).toBeUndefined(); expect(judgeFor(dir)).toEqual({ command: `${process.execPath} judge.ts {model}`, setAt: 5 })
    expect(await runJudge(dir)).toBeUndefined() // no score file yet
    writeFileSync(join(dir, "judge.ts"), JUDGE); writeFileSync(join(dir, "good.txt"), "val_bpc: 2.347622\n"); writeFileSync(join(dir, "off.txt"), "val_bpc: 2.41\n"); writeFileSync(join(dir, "broken.txt"), "fail: fit took 31 s\n"); writeFileSync(join(dir, "mute.txt"), "done\n")
    const rows = (model: unknown, score = 2.347622) => writeFileSync(join(dir, SCORE_FILE), jsonl([{ score: 3.66, goal: "min", model: "base.txt" }, { score, model }]))
    rows("good.txt")
    const ok = (await runJudge(dir))!
    expect(ok).toMatchObject({ n: 2, claimed: 2.347622, value: 2.347622, text: "2.347622", same: true }); expect(judged.get(dir)).toBe(ok); expect(judgedLine(ok)).toMatch(/^judged by Rogue Scientist at \d\d:\d\d: 2\.347622, as row 2 says$/)
    rows("off.txt")
    const off = (await runJudge(dir))!
    expect(off).toMatchObject({ value: 2.41, same: false }); expect(judgedLine(off)).toMatch(/: 2\.41, where row 2 says 2\.347622$/)
    expect(judgeText(off).startsWith(`${JUDGE_OPENING} on the best row of ${SCORE_FILE} (row 2, score 2.347622): ${process.execPath} judge.ts {model}\nIt printed 2.41, and the row says 2.347622.`)).toBe(true); expect(judgeText(off)).toContain("val_bpc: 2.41")
    // the agent is told the exact line that takes the row back, with its number: a corrected row beside it left it the best
    expect(judgeText(off)).toContain(`take it back by appending this line to ${SCORE_FILE}, with what was wrong as its note: {"retracts": 2, "note": "why"}`); expect(judgeText(off)).not.toContain("appending a corrected row")
    // the row the judge disproved no longer counts, for the judge as for the board: the best row after it is the one judged next
    expect(disprovedIn(dir)).toEqual([{ n: 2, score: 2.347622, judged: "2.41", hash: rowHash({ score: 2.347622, model: "off.txt" }) }]); expect(bestRow(dir)!.best).toMatchObject({ n: 1, score: 3.66 })
    rows("good.txt")
    expect(bestRow(dir)!.best).toMatchObject({ n: 2, score: 2.347622, row: { model: "good.txt" } })
    expect(await runJudge(dir)).toMatchObject({ same: true, n: 2 })
    rows("broken.txt", 2.3)
    const broken = (await runJudge(dir))!
    expect(broken).toMatchObject({ failed: "it ended with status 1" }); expect(broken.tail).toContain("refused: fail: fit took 31 s"); expect(judgedLine(broken)).toMatch(/^not judged at \d\d:\d\d: it ended with status 1$/); expect(judgeText(broken)).toContain("There is no verdict: it ended with status 1.")
    rows("mute.txt", 2.3); expect(await runJudge(dir)).toMatchObject({ failed: "its last line holds no number" })
    rows(undefined, 2.3); expect(await runJudge(dir)).toMatchObject({ failed: expect.stringContaining('has nothing in "model"') })
    // another command judges afresh: what the last one disproved counts again
    expect(setJudge(dir, "no-such-program-here {model}")).toBeUndefined(); expect(disprovedIn(dir)).toEqual([]); rows("good.txt"); expect(await runJudge(dir)).toMatchObject({ failed: expect.stringContaining("it could not be run") })
    // a judge that runs too long is stopped
    writeFileSync(join(dir, "slow.ts"), "await new Promise(r => setTimeout(r, 20000))\n"); setJudge(dir, `${process.execPath} slow.ts`)
    expect(await runJudge(dir, 300)).toMatchObject({ failed: "it was stopped after 0 minutes" })
    expect(setJudge(dir, "")).toBeUndefined(); expect(judgeFor(dir)).toBeUndefined()
  }, 30_000)
  test("the board matches verdicts against the complete row before projecting its columns", async () => {
    process.env.ROGUESCIENTIST_HOME = tempDir("roguescientist-judge-home-")
    const dir = tempDir("roguescientist-judge-work-"), file = join(dir, SCORE_FILE)
    const row = { score: 2, goal: "min", model: "a.txt", note: "x".repeat(500), params: { layers: [4, 8] } }
    writeFileSync(file, jsonl([row, { score: 3 }]))
    writeFileSync(join(dir, "judge.ts"), JUDGE)
    writeFileSync(join(dir, "a.txt"), "4\n")
    setJudge(dir, `${process.execPath} judge.ts {model}`)
    expect(await runJudge(dir)).toMatchObject({ same: false, n: 1, hash: rowHash(row) })
    const feed = new Feed(dir)
    await feed.refresh([SCORE_FILE])
    const data = { ...feed.data(SCORE_FILE), disproved: disprovedIn(dir) }
    expect(scoreCount(scorePanel(data)!, data).best).toMatchObject({ n: 2, score: 3 })
    writeFileSync(file, jsonl([{ ...row, params: { layers: [8, 4] } }, { score: 3 }]))
    const replacement = new Feed(dir)
    await replacement.refresh([SCORE_FILE])
    const revised = { ...replacement.data(SCORE_FILE), disproved: data.disproved }
    expect(scoreCount(scorePanel(revised)!, revised).best).toMatchObject({ n: 1, score: 2 })
  })
  test("a verdict is kept with the Rogue Scientist home: it is there when Rogue Scientist is opened again, says its day when that is not today, and goes with the judge it was of", async () => {
    const home = tempDir("roguescientist-judge-home-"), dir = tempDir("roguescientist-judge-work-")
    process.env.ROGUESCIENTIST_HOME = home
    setJudge(dir, `${process.execPath} judge.ts {model}`)
    writeFileSync(join(dir, "judge.ts"), JUDGE); writeFileSync(join(dir, "good.txt"), "0.834404\n"); writeFileSync(join(dir, SCORE_FILE), jsonl([{ score: 0.834404, goal: "max", model: "good.txt" }]))
    const ok = (await runJudge(dir))!
    expect(ok.same).toBe(true)
    // another home knows nothing of it; this home, read anew as a new Rogue Scientist would, still does
    process.env.ROGUESCIENTIST_HOME = tempDir("roguescientist-judge-home-"); expect(judged.get(dir)).toBeUndefined()
    process.env.ROGUESCIENTIST_HOME = home; expect(judged.get(dir)).toEqual(ok)
    // the day after, the line says which day the judge ran
    const day = new Date(ok.at - 30 * 3_600_000)
    expect(judgedLine({ ...ok, at: day.getTime() })).toMatch(new RegExp(`^judged by Rogue Scientist at \\d\\d:\\d\\d on ${day.getDate()} [A-Z][a-z]{2}: 0\\.834404, as row 1 says$`))
    // another judge judges afresh: the verdict of the one before is not shown as its own
    setJudge(dir, `${process.execPath} judge.ts {model} --strict`); expect(judged.get(dir)).toBeUndefined()
  })
  test("after a turn, a new best row is judged by itself where the agent is allowed everything, and the agent is told when the judge disagrees", async () => {
    Object.assign(process.env, { ROGUESCIENTIST_HOME: tempDir("roguescientist-judge-home-"), ROGUESCIENTIST_PROVIDERS: "sim", ROGUESCIENTIST_DISCOVERY: "off", ROGUESCIENTIST_SIM_SPEED: "400", ROGUESCIENTIST_BOARD_FEEDBACK: "off" })
    const cwd = tempDir("roguescientist-judge-work-")
    writeFileSync(join(cwd, "judge.ts"), JUDGE); writeFileSync(join(cwd, "m.txt"), "val: 2.5\n")
    setJudge(cwd, `${process.execPath} judge.ts {model}`)
    const core = boot({ cwd, ui: true }); cores.push(core)
    core.workspace.bounds = { x: 0, y: 0, w: 200, h: 50 }
    const lab = core.lab
    const asking = lab.createSession({ target: { provider: "sim" }, cwd, permissionMode: "ask" }), free = lab.createSession({ target: { provider: "sim" }, cwd, permissionMode: "allow-all" })
    const notices = (id: string) => lab.session(id)!.items.flatMap(i => (i.kind === "notice" ? [i.text] : []))
    const told = (id: string) => lab.session(id)!.items.filter(i => i.kind === "user" && i.text.startsWith(JUDGE_OPENING))
    writeFileSync(join(cwd, SCORE_FILE), jsonl([{ score: 2.5, goal: "min", model: "m.txt" }]))
    // where the agent has to ask, the judge does not run by itself
    await lab.send(asking.record.id, "hello"); await until(() => lab.session(asking.record.id)!.record.status === "idle", 4000); await new Promise(r => setTimeout(r, 400)); expect(judged.get(cwd)).toBeUndefined()
    await lab.send(free.record.id, "hello")
    await until(() => notices(free.record.id).some(n => n.startsWith("The judge: judged by Rogue Scientist")), 8000)
    expect(notices(free.record.id).at(-1)).toMatch(/^The judge: judged by Rogue Scientist at \d\d:\d\d: 2\.5, as row 1 says\.$/); expect(told(free.record.id)).toHaveLength(0)
    // the same best row is not judged twice
    const at = judged.get(cwd)!.at
    await lab.send(free.record.id, "hello again"); await until(() => lab.session(free.record.id)!.record.status === "idle", 4000); await new Promise(r => setTimeout(r, 400)); expect(judged.get(cwd)!.at).toBe(at)
    // a better row that the judge does not confirm is said to the agent
    writeFileSync(join(cwd, SCORE_FILE), jsonl([{ score: 2.5, goal: "min", model: "m.txt" }, { score: 2.1, model: "m.txt" }]))
    await lab.send(free.record.id, "hello once more")
    await until(() => told(free.record.id).length === 1, 8000)
    expect(told(free.record.id)[0]).toMatchObject({ source: "collab", from: "Rogue Scientist" }); expect(notices(free.record.id).some(n => /The judge: judged by Rogue Scientist at \d\d:\d\d: 2\.5, where row 2 says 2\.1\./.test(n))).toBe(true)
    // the disproved row no longer counts: when the agent's answer has ended, the best row after it is judged, and holds
    const confirmed = () => notices(free.record.id).filter(n => /The judge: judged by Rogue Scientist at \d\d:\d\d: 2\.5, as row 1 says\.$/.test(n)).length
    await until(() => confirmed() === 2, 8000)
    expect(judged.get(cwd)).toMatchObject({ n: 1, same: true }); expect(told(free.record.id)).toHaveLength(1)
    await until(() => lab.session(free.record.id)!.record.status === "idle", 8000)
    // A different input with the same claimed score at the same position must be judged afresh.
    writeFileSync(join(cwd, "replacement.txt"), "val: 2.6\n")
    writeFileSync(join(cwd, SCORE_FILE), jsonl([{ score: 2.5, goal: "min", model: "replacement.txt" }]))
    await lab.send(free.record.id, "judge the replacement")
    await until(() => judged.get(cwd)?.value === 2.6, 8000)
    expect(judged.get(cwd)).toMatchObject({ n: 1, same: false })
  }, 40_000)
  test("a score the person named is reached when the judge printed the same for that row, and never on the row's own number", async () => {
    // A goal of 0.90 ended as reached on a row that said 0.95; the judge printed 0.70 a moment later, the best went
    // back to 0.70 and the goal stayed ended (an outside review, 2026-12-15).
    Object.assign(process.env, { ROGUESCIENTIST_HOME: tempDir("roguescientist-judge-home-"), ROGUESCIENTIST_PROVIDERS: "sim", ROGUESCIENTIST_DISCOVERY: "off", ROGUESCIENTIST_SIM_SPEED: "400", ROGUESCIENTIST_BOARD_FEEDBACK: "off", ROGUESCIENTIST_KEEP_WAIT_MS: "60" })
    const cwd = tempDir("roguescientist-judge-work-")
    writeFileSync(join(cwd, "judge.ts"), JUDGE); writeFileSync(join(cwd, "m.txt"), "val: 0.7\n"); writeFileSync(join(cwd, "won.txt"), "val: 0.93\n");
    setJudge(cwd, `${process.execPath} judge.ts {model}`)
    const core = boot({ cwd, ui: true }); cores.push(core)
    core.workspace.bounds = { x: 0, y: 0, w: 200, h: 50 }
    const lab = core.lab, keeper = keeping.keeper!, target = { value: 0.9, way: "max" as const }
    const notices = (id: string) => lab.session(id)!.items.flatMap(i => (i.kind === "notice" ? [i.text] : []))
    const told = (id: string) => lab.session(id)!.items.filter(i => i.kind === "user" && i.text.startsWith(JUDGE_OPENING))
    const begin = (mode: "allow-all" | "ask") => { const s = lab.createSession({ target: { provider: "sim" }, cwd, permissionMode: mode }); expect(keeper.start(s.record.id, { minutes: 10, turns: 50 }, Date.now(), { objective: "reach 0.9", target, quiet: true })).toBeUndefined(); return s.record.id }
    // a goal that ends, however it ends, ends what was at work for it (onEnded, wired in src/boot.ts to the sub agents and their jobs), and says how it ended
    const endedFor: string[] = [], wired = keeper.onEnded
    expect(wired).toBeDefined()
    keeper.onEnded = (id, how) => { endedFor.push(`${id === a ? "a" : id === b ? "b" : "c"} ${how}`); wired?.(id, how) }
    let a = "", b = "", c = ""
    a = begin("allow-all")
    writeFileSync(join(cwd, SCORE_FILE), jsonl([{ score: 0.7, goal: "max", model: "m.txt" }, { score: 0.95, model: "m.txt" }]))
    // on paper the score is reached, and nothing has confirmed the row
    expect(targetMet(cwd, target)).toEqual({ score: 0.95, goal: "max", n: 2, judge: false })
    await lab.send(a, "hello")
    await until(() => told(a).length === 1, 8000)
    // the judge printed 0.7 for the row that says 0.95: the row is out, the goal is open, and the agent was told
    expect(readScoreFile(cwd)!.best!.score).toBe(0.7); expect(targetMet(cwd, target)).toBeUndefined()
    expect(kept.has(a)).toBe(true); expect(notices(a).some(n => n.includes("the goal is reached"))).toBe(false)
    // a row the judge confirms ends the goal, and the end says whose word it was
    appendFileSync(join(cwd, SCORE_FILE), jsonl([{ score: 0.93, model: "won.txt" }]))
    await until(() => !kept.has(a), 12_000)
    expect(notices(a).some(n => n.includes("the goal is reached: the best score is 0.93, and at least 0.9 was asked for; the judge printed the same for row 3"))).toBe(true)
    expect(judged.get(cwd)).toMatchObject({ n: 3, same: true })
    expect(endedFor).toEqual(["a reached"])
    await until(() => lab.session(a)!.record.status === "idle", 8000)
    // no verdict (the row names nothing for the judge to run on): the goal is neither ended nor is the agent asked to go on, and that is said once
    writeFileSync(join(cwd, SCORE_FILE), jsonl([{ score: 0.7, goal: "max", model: "m.txt" }, { score: 0.96 }]))
    b = begin("allow-all")
    await lab.send(b, "hello")
    await until(() => !!kept.get(b)?.waiting, 8000)
    expect(kept.get(b)).toMatchObject({ waiting: "the judge's word on row 2", judging: 2 })
    expect(notices(b).filter(n => n.includes("the judge has not confirmed row 2"))).toHaveLength(1); expect(notices(b).some(n => n.includes("the goal is reached"))).toBe(false)
    expect(notices(b).find(n => n.includes("the judge has not confirmed row 2"))).toContain("The best score, 0.96, is at least 0.9, as was asked for, and the judge has not confirmed row 2 of roguescientist-score.jsonl: the judge gave no verdict: the best row of roguescientist-score.jsonl has nothing in \"model\", which the judge's command needs. The goal stays open, and Rogue Scientist does not ask this agent to go on.")
    keeper.stop(b, "the test ended it"); await until(() => lab.session(b)!.record.status === "idle", 8000)
    expect(endedFor).toEqual(["a reached", "b ended"])
    // where the agent has to ask, the judge does not run by itself: the goal waits for the person, in the Inbox
    writeFileSync(join(cwd, SCORE_FILE), jsonl([{ score: 0.7, goal: "max", model: "m.txt" }, { score: 0.93, model: "won.txt" }, { score: 0.97, model: "won.txt" }]))
    c = begin("ask")
    await lab.send(c, "hello")
    await until(() => !!kept.get(c)?.waiting, 8000)
    expect(notices(c).some(n => n.includes("the judge does not run by itself in a conversation that is not allowed everything: run it from the commands"))).toBe(true)
    expect(lab.attention.some(x => x.sessionId === c && x.kind === "question" && x.title.endsWith("the judge has not confirmed the score asked for"))).toBe(true)
    // the person runs the judge: it prints 0.93 where row 3 says 0.97, that row is out, and row 2 is the one judged next
    keeper.judgedNow(c, await runJudge(cwd, undefined, kept.get(c)!.judging))
    expect(kept.get(c)).toMatchObject({ judging: 2 })
    keeper.judgedNow(c, await runJudge(cwd, undefined, kept.get(c)!.judging))
    expect(kept.has(c)).toBe(false); expect(notices(c).at(-1)).toContain("the goal is reached: the best score is 0.93, and at least 0.9 was asked for; the judge printed the same for row 2")
    expect(endedFor).toEqual(["a reached", "b ended", "c reached"])
  }, 60_000)
  test("the judge's word holds for the row as it was judged and for the judge that is set now, and for nothing else", async () => {
    const home = tempDir("roguescientist-judge-home-"), cwd = tempDir("roguescientist-judge-work-")
    Object.assign(process.env, { ROGUESCIENTIST_HOME: home })
    const target = { value: 0.9, way: "max" as const }, rows = [{ score: 0.7, goal: "max", model: "m.txt" }, { score: 0.95, model: "won.txt" }]
    writeFileSync(join(cwd, "judge.ts"), JUDGE); writeFileSync(join(cwd, "won.txt"), "val: 0.95\n"); writeFileSync(join(cwd, "other.txt"), "val: 0.2\n")
    writeFileSync(join(cwd, SCORE_FILE), jsonl(rows))
    const command = `${process.execPath} judge.ts {model}`
    setJudge(cwd, command)
    expect(await runJudge(cwd)).toMatchObject({ n: 2, same: true })
    expect(targetMet(cwd, target)).toEqual({ score: 0.95, goal: "max", n: 2, judge: true })
    // the row is written again with the same number and another file behind it: what the judge said was not said of this row
    writeFileSync(join(cwd, SCORE_FILE), jsonl([rows[0]!, { score: 0.95, model: "other.txt" }]))
    expect(targetMet(cwd, target)).toEqual({ score: 0.95, goal: "max", n: 2, judge: false })
    // the row as it was judged is confirmed still
    writeFileSync(join(cwd, SCORE_FILE), jsonl(rows))
    expect(targetMet(cwd, target)).toMatchObject({ n: 2, judge: true })
    // another judge is set for the directory from another window (the file of judges, and not this window's own
    // setting of it, which drops the verdict): the verdict kept here is the earlier judge's, and confirms nothing
    writeFileSync(join(home, "judges.json"), JSON.stringify({ [cwd]: { command: `${command} --strict`, setAt: Date.now() } }))
    expect(judgeFor(cwd)?.command).toBe(`${command} --strict`); expect(judged.get(cwd)).toMatchObject({ n: 2, same: true, command })
    expect(targetMet(cwd, target)).toEqual({ score: 0.95, goal: "max", n: 2, judge: false })
  }, 30_000)
  // A review, 2026-12-16: a row of 0.94 the judge had confirmed kept its goal reached, and kept it from being taken
  // up again after a restart, when the file behind it had been replaced by one that scores 0.51.
  test("a verdict is of the bytes the judge was given: a file replaced, gone or changed while the judge ran confirms nothing, and a judge given no file is as it was", async () => {
    const home = tempDir("roguescientist-judge-home-"), cwd = tempDir("roguescientist-judge-work-")
    Object.assign(process.env, { ROGUESCIENTIST_HOME: home })
    const target = { value: 0.9, way: "max" as const }, saved = { until: Date.now() + 3_600_000, target }
    writeFileSync(join(cwd, "judge.ts"), JUDGE); writeFileSync(join(cwd, "m.txt"), "val: 0.7\n"); writeFileSync(join(cwd, "won.txt"), "val: 0.95\n"); mkdirSync(join(cwd, "folder"))
    writeFileSync(join(cwd, SCORE_FILE), jsonl([{ score: 0.7, goal: "max", model: "m.txt" }, { score: 0.95, model: "won.txt", seed: 7, dir: "folder", name: "resnet" }]))
    const command = `${process.execPath} judge.ts {model}`, row = readScoreFile(cwd)!.rows[1]!.row
    // the files of a command: a word a blank fills that names a file, also after an "="; a word, a number and a folder are none
    const sum = createHash("sha256").update("val: 0.95\n").digest("hex")
    expect(judgeFiles(cwd, command, row)).toEqual([{ path: "won.txt", sha256: sum }])
    expect(judgeFiles(cwd, "python3 judge.py --preds={model} --seed {seed} --arch {name} {dir} m.txt", row)).toEqual([{ path: "won.txt", sha256: sum }])
    expect(judgeFiles(cwd, "python3 judge.py", row)).toEqual([])
    setJudge(cwd, command)
    expect(await runJudge(cwd)).toMatchObject({ n: 2, same: true, files: [{ path: "won.txt", sha256: sum }] })
    expect(targetMet(cwd, target)).toEqual({ score: 0.95, goal: "max", n: 2, judge: true }); expect(savedOpen(saved, cwd, Date.now())).toBe(false)
    // kept with the home, so that it is of those bytes after a restart too
    expect(JSON.parse(readFileSync(join(home, "judged.json"), "utf8"))[cwd].files).toEqual([{ path: "won.txt", sha256: sum }])
    // another file in its place: the row is the same row and says the same number, and nothing confirms it now
    writeFileSync(join(cwd, "won.txt"), "val: 0.51\n")
    expect(judgedHolds(cwd, judged.get(cwd)!)).toBe(false)
    expect(targetMet(cwd, target)).toEqual({ score: 0.95, goal: "max", n: 2, judge: false }); expect(savedOpen(saved, cwd, Date.now())).toBe(true)
    // the same bytes again are the bytes that were judged, and a file that is gone is not
    writeFileSync(join(cwd, "won.txt"), "val: 0.95\n")
    expect(targetMet(cwd, target)).toMatchObject({ n: 2, judge: true })
    rmSync(join(cwd, "won.txt"))
    expect(targetMet(cwd, target)).toEqual({ score: 0.95, goal: "max", n: 2, judge: false }); expect(savedOpen(saved, cwd, Date.now())).toBe(true)
    // judged again on what is there now, the row is no longer the best, and the goal is open
    writeFileSync(join(cwd, "won.txt"), "val: 0.51\n")
    expect(await runJudge(cwd)).toMatchObject({ n: 2, same: false, text: "0.51" })
    expect(targetMet(cwd, target)).toBeUndefined(); expect(savedOpen(saved, cwd, Date.now())).toBe(true)
    // a file that changes while the judge runs: what the judge read is not known, and there is no verdict
    const moving = tempDir("roguescientist-judge-work-")
    writeFileSync(join(moving, "judge.ts"), 'const f = process.argv[2]!, t = await Bun.file(f).text(); await Bun.write(f, "val: 0.2\\n"); console.log(t.trim())\n')
    writeFileSync(join(moving, "won.txt"), "val: 0.95\n"); writeFileSync(join(moving, SCORE_FILE), jsonl([{ score: 0.95, goal: "max", model: "won.txt" }]))
    setJudge(moving, command)
    const j = await runJudge(moving)
    expect(j).toMatchObject({ n: 1, failed: "a file the row names for it changed while the judge ran" }); expect(j!.same).toBeUndefined(); expect(j!.files).toBeUndefined()
    expect(targetMet(moving, target)).toEqual({ score: 0.95, goal: "max", n: 1, judge: false }); expect(savedOpen(saved, moving, Date.now())).toBe(true)
    // a judge that is given no file by the row: its verdict is bound to nothing and holds as it did
    const plain = tempDir("roguescientist-judge-work-")
    writeFileSync(join(plain, "fixed.ts"), 'console.log("0.95")\n'); writeFileSync(join(plain, "other.txt"), "one\n")
    writeFileSync(join(plain, SCORE_FILE), jsonl([{ score: 0.95, goal: "max", seed: 7 }]))
    setJudge(plain, `${process.execPath} fixed.ts --seed {seed}`)
    const fixed = await runJudge(plain)
    expect(fixed).toMatchObject({ n: 1, same: true }); expect(fixed!.files).toBeUndefined()
    writeFileSync(join(plain, "other.txt"), "two\n")
    expect(judgedHolds(plain, fixed!)).toBe(true); expect(targetMet(plain, target)).toEqual({ score: 0.95, goal: "max", n: 1, judge: true }); expect(savedOpen(saved, plain, Date.now())).toBe(false)
  }, 60_000)
  // The same review: a goal of "above 0.90" ended as reached on a row that said 0.9004 where the judge printed 0.9.
  // The two agree within the decimals the judge wrote, and that agreement was taken for the score.
  test("with a judge, its own number is what reaches the score: at the score itself, just short of it, and beyond it, for higher and for lower", async () => {
    Object.assign(process.env, { ROGUESCIENTIST_HOME: tempDir("roguescientist-judge-home-") })
    const one = async (goal: "max" | "min", claims: number, prints: string, target: { value: number; way: "max" | "min"; strict?: boolean }) => {
      const cwd = tempDir("roguescientist-judge-work-")
      writeFileSync(join(cwd, "judge.ts"), JUDGE); writeFileSync(join(cwd, "r.txt"), prints + "\n")
      writeFileSync(join(cwd, SCORE_FILE), jsonl([{ score: claims, goal, model: "r.txt" }]))
      setJudge(cwd, `${process.execPath} judge.ts {model}`)
      const j = await runJudge(cwd)
      // the judge says the row is no wrong claim, in every case here
      expect(j).toMatchObject({ n: 1, same: true, text: prints })
      return { met: targetMet(cwd, target), open: savedOpen({ until: Date.now() + 3_600_000, target }, cwd, Date.now()), short: judgeShort(cwd, target, j) }
    }
    // higher is better. The row says 0.9004 and the judge printed 0.9: "above 0.9" is not reached, "at least 0.9" is
    expect(await one("max", 0.9004, "0.9", { value: 0.9, way: "max", strict: true })).toEqual({ met: undefined, open: true, short: "The judge printed 0.9 for row 1, which says 0.9004. The judge's number is the one that counts, and it is not above 0.9: the goal is still open." })
    expect(await one("max", 0.9004, "0.9", { value: 0.9, way: "max" })).toEqual({ met: { score: 0.9004, goal: "max", n: 1, judge: true }, open: false, short: undefined })
    expect(await one("max", 0.94, "0.94", { value: 0.9, way: "max", strict: true })).toEqual({ met: { score: 0.94, goal: "max", n: 1, judge: true }, open: false, short: undefined })
    // a judge that writes one decimal agrees with a row of 0.95, and its 0.9 is not at least 0.92
    expect(await one("max", 0.95, "0.9", { value: 0.92, way: "max" })).toMatchObject({ met: undefined, open: true })
    // lower is better: the same three
    expect(await one("min", 0.0996, "0.1", { value: 0.1, way: "min", strict: true })).toEqual({ met: undefined, open: true, short: "The judge printed 0.1 for row 1, which says 0.0996. The judge's number is the one that counts, and it is not below 0.1: the goal is still open." })
    expect(await one("min", 0.0996, "0.1", { value: 0.1, way: "min" })).toEqual({ met: { score: 0.0996, goal: "min", n: 1, judge: true }, open: false, short: undefined })
    expect(await one("min", 0.05, "0.05", { value: 0.1, way: "min", strict: true })).toEqual({ met: { score: 0.05, goal: "min", n: 1, judge: true }, open: false, short: undefined })
  }, 60_000)
  test("a goal whose row reaches the score and whose judge printed less stays open: the agent is told why once and goes on, the judge is not run again on that row, and a row the judge's number carries ends it", async () => {
    Object.assign(process.env, { ROGUESCIENTIST_HOME: tempDir("roguescientist-judge-home-"), ROGUESCIENTIST_PROVIDERS: "sim", ROGUESCIENTIST_DISCOVERY: "off", ROGUESCIENTIST_SIM_SPEED: "400", ROGUESCIENTIST_BOARD_FEEDBACK: "off", ROGUESCIENTIST_KEEP_WAIT_MS: "60" })
    const cwd = tempDir("roguescientist-judge-work-")
    writeFileSync(join(cwd, "judge.ts"), JUDGE); writeFileSync(join(cwd, "edge.txt"), "val: 0.9\n"); writeFileSync(join(cwd, "won.txt"), "val: 0.93\n")
    setJudge(cwd, `${process.execPath} judge.ts {model}`)
    const core = boot({ cwd, ui: true }); cores.push(core)
    core.workspace.bounds = { x: 0, y: 0, w: 200, h: 50 }
    const lab = core.lab, keeper = keeping.keeper!, target = { value: 0.9, way: "max" as const, strict: true }
    const s = lab.createSession({ target: { provider: "sim" }, cwd, permissionMode: "allow-all" }), id = s.record.id
    const notices = () => lab.session(id)!.items.flatMap(i => (i.kind === "notice" ? [i.text] : []))
    const asked = () => lab.session(id)!.items.flatMap(i => (i.kind === "user" && i.text.startsWith(KEEP_OPENING) ? [i.text] : []))
    expect(keeper.start(id, { minutes: 10, turns: 50 }, Date.now(), { objective: "above 0.9", target, quiet: true })).toBeUndefined()
    writeFileSync(join(cwd, SCORE_FILE), jsonl([{ score: 0.9004, goal: "max", model: "edge.txt" }]))
    await lab.send(id, "hello")
    // the judge printed 0.9 for the row that says 0.9004: no end, no waiting for the person, and the agent is told why it goes on
    const WHY = "The judge printed 0.9 for row 1, which says 0.9004. The judge's number is the one that counts, and it is not above 0.9: the goal is still open."
    await until(() => asked().some(t => t.includes(WHY)), 12_000)
    await until(() => asked().length >= 3, 12_000)
    expect(kept.get(id)).toBeDefined(); expect(kept.get(id)!.waiting).toBeUndefined(); expect(kept.get(id)!.judging).toBeUndefined()
    expect(notices().some(n => n.includes("the goal is reached"))).toBe(false); expect(notices().some(n => n.includes("the judge has not confirmed"))).toBe(false)
    // said once, and the row was judged once: the same verdict is not waited for again at every turn
    expect(asked().filter(t => t.includes(WHY))).toHaveLength(1)
    expect(notices().filter(n => n.startsWith("The judge: "))).toHaveLength(1)
    // a row whose judged number is above the score ends the goal
    appendFileSync(join(cwd, SCORE_FILE), jsonl([{ score: 0.93, model: "won.txt" }]))
    await until(() => !kept.has(id), 12_000)
    expect(notices().some(n => n.includes("the goal is reached: the best score is 0.93, and above 0.9 was asked for; the judge printed the same for row 2"))).toBe(true)
  }, 60_000)
})
