import { expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { addIdea, closeTo, ideaWords, pathIdeasCount, saidNotRun, semanticClosest } from "../src/collab/ideas"
import { normalizeVector } from "../src/providers/embed"
import { readScore, rowFacts, rowSaid } from "../src/board/score"
import { rowHash } from "../src/board/row-identity"
import { setShare } from "../src/compute/share"
import { SCORE_FILE } from "../src/core/name"
import { Store } from "../src/store/db"

test("an idea is compared by the words that say what it is", () => {
  expect([...ideaWords("Try measuring the tilted bands for each n")]).toEqual(["tilt", "band"])
})

test("what is close to an idea is shown to the path that states it, said or measured, and nothing far from it", () => {
  // the ideas four agents of one run each had, without knowing of the others (2026-12-08)
  const others = [
    { who: 'said by the agent that leads', text: "Certified per-puzzle merge: combine amber diagonal bands, cropped catalogue seeds and accepted layouts" },
    { who: 'said by path "cedar"', text: "Build a verified per-puzzle portfolio from the independent candidate files, selecting the best layout" },
    { who: 'said by path "ochre"', text: "Optimize exact continuous layouts for n=3..15 with scipy differential evolution" },
    { who: 'measured by path "cedar"', text: "verified axis-aligned grid, no improvement", result: "score 28.93766992" },
  ]
  // the same idea in the same words is found; the lead's, which says "merge" where this says "portfolio", is not
  expect(closeTo("Portfolio all existing verified layouts per puzzle, including the lead's", others)).toEqual([
    'said by path "cedar": Build a verified per-puzzle portfolio from the independent candidate files, selecting the best layout',
  ])
  expect(closeTo("Measure a strictly axis-aligned grid against the baseline", others)).toEqual(['measured by path "cedar": verified axis-aligned grid, no improvement (score 28.93766992)'])
  expect(closeTo("Search generalized staircase families with a 45-degree band", others)).toEqual([])
  // one word is too little to compare
  expect(closeTo("bands", others)).toEqual([])
})

test("semanticClosest catches technical acronyms/alphanumeric tokens and dense paraphrases without false positives", () => {
  const pool = [
    { who: 'path "a"', text: "CP-SAT exact joint finisher with sr4 writer over large puzzles" },
    { who: 'path "b"', text: "Per-puzzle merge of candidate programs from all builder lines" },
    { who: 'path "c"', text: "Simulated annealing geometric cooling schedule over swap moves" },
  ]
  // Acronym + alphanumeric token match ("CP-SAT", "sr4") caught even when short
  const tech = semanticClosest("try CP-SAT finisher using sr4", pool)
  expect(tech.map(x => x.who)).toContain('path "a"')
  expect(tech.map(x => x.who)).not.toContain('path "c"')

  // Dense embedding paraphrase ("portfolio" <-> "merge") caught when vectors are supplied
  const vecs = [
    normalizeVector([0, 1, 0])!, // query: portfolio
    normalizeVector([1, 0, 0])!, // pool[0]: CP-SAT
    normalizeVector([0.05, 0.99, 0])!, // pool[1]: merge (paraphrase!)
    normalizeVector([0, 0, 1])!, // pool[2]: SA
  ]
  const dense = semanticClosest("best portfolio of all candidates", pool, { vectors: vecs })
  expect(dense.map(x => x.who)).toEqual(['path "b"'])
})

test("ideas said one after another with no experiment between them are counted back to the one that said them", () => {
  const now = 1_000_000_000_000, min = 60_000
  const idea = (from: string, at: number) => ({ from, path: from, text: "an idea", at })
  const ideas = [idea("luna", now - 8 * min), idea("amber", now - 7 * min), idea("luna", now - 5 * min), idea("luna", now - 1 * min)]
  // the first idea of a path is only noted
  expect(saidNotRun(ideas.slice(0, 2), "luna", undefined, now)).toBeUndefined()
  expect(saidNotRun(ideas, "luna", undefined, now)).toBe("That is 3 ideas you have said in 8 min, and you have started no experiment yet.")
  // an experiment started since: what was said before it is not counted
  expect(saidNotRun(ideas, "luna", now - 6 * min, now)).toBe("That is 2 ideas you have said since you last started an experiment, 5 min of them.")
  expect(saidNotRun(ideas, "luna", now - 2 * min, now)).toBeUndefined()
  expect(saidNotRun(ideas, "amber", undefined, now)).toBeUndefined()
})

/**
 * How a row of the score file stands, said wherever a row is said (rowSaid, rowFacts in src/board/score.ts). The
 * command a path runs before it tries an idea showed a row that was taken back as "measured ... (score 0.96)", with
 * no word of why it no longer counts, while the best of the file was 0.78 (a review, 2026-12-16).
 */
const row = { name: "accuracy", goal: "max", noise: 0.005 }
const readRows = (rows: Record<string, unknown>[], disproved: Array<{ n: number }> = []) => {
  const all = rows.map((r, i) => ({ n: i + 1, row: r }))
  return readScore(all, { disproved: disproved.map(d => ({ n: d.n, score: rows[d.n - 1]!.score as number, hash: rowHash(rows[d.n - 1]!), judged: "0.7" })) })
}

test("a row is said as it counts: its number where it does, and where it does not, why, with the number inside that reason", () => {
  const read = readRows([
    { ...row, score: 0.78, note: "baseline" },
    { ...row, path: "one", score: 0.96, note: "household smoothing" },
    { retracts: 2, note: "same households crossed the split" },
    { ...row, path: "two", score: 0.9, note: "judged otherwise" },
    { ...row, score: 0.97, origin: "reference", source: "the leaderboard", note: "reported by others" },
    { ...row, score: 0.91, origin: "outside", source: "a published notebook", note: "held and checked here" },
    { name: "recall", score: 0.5, path: "three", note: "another measure" },
    { ...row, score: 0.93, breaks: "no external data", note: "with external data" },
    { path: "four", note: "the earlier result was withdrawn by its author, nothing changed here" },
    { ...row, score: NaN, note: "the job ran out of memory" },
    { ...row, score: 0.8, note: "the plain one" },
  ], [{ n: 4 }])
  const by = new Map(read.rows.map(r => [r.n, r]))
  const said = (n: number) => rowSaid(by.get(n)!)
  expect(said(1)).toBe("accuracy 0.78")
  // the number it said stands inside why it does not count, and nowhere by itself
  expect(said(2)).toBe("taken back: same households crossed the split; its 0.96 does not count")
  expect(said(4)).toBe("disproved: the judge printed 0.7; its 0.9 does not count")
  expect(said(5)).toBe("a number reported outside, not held here: the leaderboard; its 0.97 does not count")
  expect(said(6)).toBe("accuracy 0.91, from outside: a published notebook")
  expect(said(7)).toBe("measured another way, not counted: recall; its 0.5 does not count")
  // a result that breaks a rule of the task counts as before, and says what it breaks
  expect(said(8)).toBe("accuracy 0.93, breaks: no external data")
  // a note with no score neither failed nor was taken back, whatever its words say
  expect(said(9)).toBe("a note with no score")
  expect(said(10)).toBe("failed: its score is NaN")
  expect(said(11)).toBe("accuracy 0.8")
  // the same as facts, for a command's JSON: nothing has to be read back out of the words
  expect(rowFacts(by.get(2)!)).toEqual({ n: 2, path: "one", note: "household smoothing", of: "accuracy", score: 0.96, counts: false, out: { by: "file", why: "same households crossed the split" } })
  expect(rowFacts(by.get(1)!)).toEqual({ n: 1, note: "baseline", of: "accuracy", score: 0.78, counts: true })
  expect(rowFacts(by.get(6)!)).toMatchObject({ counts: true, outside: { source: "a published notebook" } })
  expect(rowFacts(by.get(8)!)).toMatchObject({ counts: true, breaks: "no external data" })
  expect(rowFacts(by.get(9)!)).toEqual({ n: 9, path: "four", note: "the earlier result was withdrawn by its author, nothing changed here", score: null, counts: false, none: true })
  expect(rowFacts(by.get(10)!)).toMatchObject({ score: null, counts: false, failed: true })
  expect(read.best?.score).toBe(0.93)
})

test("the ideas command says how each close row stands, in words and as JSON, and the best stays what counts", async () => {
  const dir = mkdtempSync(join(tmpdir(), "roguescientist-ideas-")), project = join(dir, "project"), home = join(dir, "home")
  mkdirSync(project); mkdirSync(home)
  const run = async (as: string, ...args: string[]) => {
    const cli = Bun.spawn([join(import.meta.dir, "..", "bin", "roguescientist"), "ideas", ...args], { cwd: project, env: { ...process.env, ROGUESCIENTIST_HOME: home, ROGUESCIENTIST_SESSION_ID: as }, stdout: "pipe", stderr: "pipe" })
    const [out, err, exit] = await Promise.all([new Response(cli.stdout).text(), new Response(cli.stderr).text(), cli.exited])
    return { out, err, exit }
  }
  const session = (id: string, more: Record<string, unknown> = {}) => ({ id, title: id, provider: "sim", cwd: project, origin: "roguescientist", status: "working", createdAt: Date.now(), updatedAt: Date.now(), ...more }) as any
  try {
    const store = new Store(join(home, "roguescientist.db"))
    try {
      store.saveSession(session("lead", { space: "laboratory", status: "idle" }))
      for (const id of ["one", "two"]) { const path = id; store.saveSession(session(id, { parentId: "lead", title: `↳ ${path} · explore` })); setShare(store, id, { lead: "lead", path, machines: [{ id: "local" }], at: Date.now() }) }
    } finally { store.close() }
    // a row given as text is written as it is: a failed attempt holds NaN, which JSON cannot say
    const put = (rows: unknown[]) => writeFileSync(join(project, SCORE_FILE), rows.map(r => (typeof r === "string" ? r : JSON.stringify(r))).join("\n") + "\n")
    const idea = "Compare household smoothing with individual baseline"
    // an eligible 0.78, then 0.96, taken back because the split overlapped
    put([{ ...row, score: 0.78, note: "baseline" }, { ...row, path: "one", score: 0.96, note: idea }, { retracts: 2, note: "same households crossed the split" }])
    const plain = await run("two", idea)
    expect(plain.exit).toBe(0)
    expect(plain.out).toContain(`  row 2 by path "one": ${idea} (taken back: same households crossed the split; its 0.96 does not count)`)
    expect(plain.out).not.toContain("measured by"); expect(plain.out).not.toContain("(score 0.96)"); expect(plain.out).not.toContain("(accuracy 0.96)")
    const json = JSON.parse((await run("two", "--json", idea)).out)
    expect(json.close).toEqual([`row 2 by path "one": ${idea} (taken back: same households crossed the split; its 0.96 does not count)`])
    expect(json.rows).toEqual([{ n: 2, path: "one", note: idea, of: "accuracy", score: 0.96, counts: false, out: { by: "file", why: "same households crossed the split" } }])
    // nothing refuses the idea: a corrected experiment can still be said and tried
    expect(json.noted).toEqual({ path: "two", text: idea })
    // the control: the same row, valid. And a valid row whose note merely holds the word is not said as taken back
    put([{ ...row, score: 0.78, note: "baseline" }, { ...row, path: "one", score: 0.96, note: idea }, { ...row, score: 0.8, note: `${idea}, after the withdrawn run` }, { path: "one", note: `${idea}: predictions did not change` }, `{"name":"accuracy","goal":"max","path":"one","score":NaN,"note":"${idea}: predictions on all rows"}`])
    const valid = await run("two", idea)
    expect(valid.out).toContain(`  row 2 by path "one": ${idea} (accuracy 0.96)`)
    expect(valid.out).toContain(`  row 3 by the agent that leads: ${idea}, after the withdrawn run (accuracy 0.8)`)
    expect(valid.out).not.toContain("taken back"); expect(valid.out).not.toContain("does not count")
    // a note with no score is said as that, never as a score that is no number
    const all = JSON.parse((await run("two", "--json", `${idea}: predictions`)).out)
    expect(all.close.join("\n")).toContain(`row 4 by path "one": ${idea}: predictions did not change (a note with no score)`)
    expect(all.rows.find((r: { n: number }) => r.n === 4)).toMatchObject({ score: null, counts: false, none: true })
    // and an attempt that failed as that, with its note, which is the reason there is
    expect(all.close.join("\n")).toContain(`row 5 by path "one": ${idea}: predictions on all rows (failed: its score is NaN)`)
    expect(all.rows.find((r: { n: number }) => r.n === 5)).toMatchObject({ score: null, counts: false, failed: true })
  } finally { rmSync(dir, { recursive: true, force: true }) }
}, 60_000)

test("the ideas the research paths said are counted under the lead, without the lead's own, for the lead and for a path", () => {
  const home = mkdtempSync(join(tmpdir(), "roguescientist-ideas-count-"))
  const store = new Store(join(home, "roguescientist.db"))
  try {
    const session = (id: string, more: Record<string, unknown> = {}) => ({ id, title: id, provider: "sim", cwd: home, origin: "roguescientist", status: "working", createdAt: Date.now(), updatedAt: Date.now(), ...more }) as any
    store.saveSession(session("lead", { space: "laboratory" }))
    store.saveSession(session("path", { parentId: "lead" }))
    for (let n = 0; n < 5; n++) addIdea(store, "lead", { from: "lead", path: "", text: `the lead's own idea ${n}`, at: n })
    for (let n = 0; n < 3; n++) addIdea(store, "lead", { from: "path", path: "one", text: `a path's idea ${n}`, at: 10 + n })
    expect(pathIdeasCount(store, "lead")).toBe(3)
    expect(pathIdeasCount(store, "path")).toBe(3)
  } finally { store.close(); rmSync(home, { recursive: true, force: true }) }
})
