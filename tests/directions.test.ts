import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { BY_LEAD, DIRECTION_FORM, directionBy, directionRow, directionsHead, directionsIn, directionsOf, directionsText, findDirection, openDirections, sameDirection, type Named } from "../src/board/directions"
import { landedSaid, lineOwn, linesOf, linesText, ownOf, spreadOf, spreadSaid, type LinePath } from "../src/board/lines"
import { parseDelegates } from "../src/core/handoff"
import { foundFor, freshTask, lastThought, secondAsk, secondTask } from "../src/collab/second"
import { addReport, foundOf, foundText, pathReports, pathTimeKey, pathsNow, type PathNow } from "../src/collab/reports"
import { ENDED } from "../src/board/goal"
import { readScoreFile, scoreMark } from "../src/board/judge"
import { record } from "../src/board/provenance"
import { addIdea } from "../src/collab/ideas"
import { makeLab } from "./helpers"

const ANSWER = `Everything above treats the layout as a design. Nobody has let it settle.

1. Treat it as grains under pressure.
2. Encode one window exactly.

Direction: Jamming under slow compression (granular physics): shake a loose random packing down while the box shrinks, and keep what locks.
- **Direction:** Exact window encoding (integer programming): fix the frame and solve one 12 by 12 window to optimality.
Direction: NAME (FIELD): one sentence on what would be tried.`

const named = (name: string, by: string, at: number, field = "physics"): Named => ({ name, field, said: `try ${name}`, by, at })

describe("what an answer names", () => {
  test("each line in the form is a direction, also behind a list mark or in bold", () => {
    expect(directionsIn(ANSWER)).toEqual([
      { name: "Jamming under slow compression", field: "granular physics", said: "shake a loose random packing down while the box shrinks, and keep what locks." },
      { name: "Exact window encoding", field: "integer programming", said: "fix the frame and solve one 12 by 12 window to optimality." },
    ])
  })
  test("an answer without the form names none, and the form said back is no direction", () => {
    expect(directionsIn("I would look at jamming. Direction of travel: unclear.")).toEqual([])
    expect(directionsIn(DIRECTION_FORM)).toEqual([])
  })
  test("what a mind thought of and left out is a line of its own, and nothing of a line is cut", () => {
    const long = "accept a longer program now and then so that the search can leave a low point, " + "and cool slowly ".repeat(40).trim()
    const found = directionsIn(`I would build the pool.\n\nDirection: Shared anchor pool (compilers): build one pool.\nLeft out: Simulated annealing (optimization): ${long}.\n- **Left out:** Tabu search (operations research): forbid the last moves.`)
    expect(found).toEqual([
      { name: "Shared anchor pool", field: "compilers", said: "build one pool." },
      { name: "Simulated annealing", field: "optimization", said: `${long}.`, left: true },
      { name: "Tabu search", field: "operations research", said: "forbid the last moves.", left: true },
    ])
    expect(found[1]!.said.length).toBeGreaterThan(600)
    // named and left out in one answer: it was named
    expect(directionsIn("Left out: Tabu search (or): a.\nDirection: Tabu search (or): b.")).toEqual([{ name: "Tabu search", field: "or", said: "a." }])
    expect(DIRECTION_FORM).toContain("Left out: NAME (FIELD)")
    // the words said twice are said once
    expect(directionsIn("Left out: Left out: Beam register writer (compiler scheduling): keep it as a filter.")).toEqual([{ name: "Beam register writer", field: "compiler scheduling", said: "keep it as a filter.", left: true }])
    expect(DIRECTION_FORM).not.toContain("Left out: Left out")
  })
  test("one direction named twice in an answer is kept once", () => {
    expect(directionsIn("Direction: Jamming compression (physics): a.\nDirection: compression jamming (physics): b.")).toHaveLength(1)
  })
  test("every question to a mind from outside asks for the form", () => {
    const lead = { record: { id: "lead" }, history: [], items: [{ kind: "user", text: "pack squares" }] } as never
    const lab = { store: { sessions: () => [], get: () => null, events: () => [], lastItems: () => [] } } as never
    expect(freshTask(lab, lead, "The best has hardly moved.")).toContain(DIRECTION_FORM)
    expect(freshTask(lab, lead, "The best has hardly moved.", true)).toContain(DIRECTION_FORM)
  })
})

// A review of the research loop, 2026-12-15: a mind from outside asked at a plateau was given the problem, the measure
// and the paths' ideas, and none of what was found (the paths' reports, the brief's findings and what it set aside), and
// was told it had seen none of the work. What it is given now, in what order and within what room.
describe("what a mind from outside is given of the work", () => {
  const brief = (ts: number) => ({ id: "brief", kind: "assistant", ts, text: "The brief.\n\n```roguescientist\n" + JSON.stringify({
    type: "brief", problem: "BRIEF_PROBLEM predict the label", measure: "MEASURE_TEXT held-out accuracy", data: [], approaches: [],
    findings: [{ text: "BRIEF_RESULT errors cluster by family", status: "observed", evidence: "validation.csv" }],
    rejected: [{ option: "REJECTED_OPTION record identifier", why: "Not available at prediction time" }], next: ["NEXT_TEST check data grouping"],
  }) + "\n```\n" })
  async function project(reports = 0) {
    const { lab, store, dir } = await makeLab()
    const now = Date.now(), since = now - 3_600_000
    writeFileSync(join(dir, "roguescientist-score.jsonl"), JSON.stringify({ name: "accuracy", score: 0.71, goal: "max", path: "weights", note: "fitted weights" }) + "\n")
    const lead = lab.createSession({ target: { provider: "sim" }, cwd: dir, space: "laboratory" }), id = lead.record.id
    const path = async (name: string, leadId = id) => {
      await Bun.sleep(3) // the order they began is the order of their conversations
      const c = lab.createSession({ target: { provider: "sim" }, cwd: dir, title: `↳ ${name} · a sweep`, parentId: leadId, role: "helper" }).record.id
      setShare(store, c, { path: name, lead: leadId, at: Date.now(), machines: [{ id: "local" }] } as never)
      return c
    }
    // of an earlier goal, of the same name as a path of this one, and an earlier one of the same name in this goal
    addReport(store, await path("weights"), "OLD_GOAL an earlier finding", since - 300_000)
    addReport(store, await path("weights"), "SAME_NAME_EARLIER a report of the first path of that name", now - 100_000)
    const weights = await path("weights")
    addIdea(store, id, { from: weights, path: "weights", text: "IDEA_TEXT adjust the weights", at: now - 50_000 })
    addReport(store, weights, "PATH_RESULT the same cases failed across all weights tested. See rows 1 to 8.\n\nNEXT_PLAN more weights after this.", now - 10_000)
    addReport(store, await path("split"), "SPLIT_RESULT some families occur in both training and validation; whether that changes the ranking is untested.", now - 5_000)
    for (let i = 0; i < reports; i++) addReport(store, await path(`many-${i}`), `MANY_${i} ${"a long account of what was tried and what it showed ".repeat(8)}`, now - 20_000 - i)
    // a path of another conversation that leads in the same folder
    const other = lab.createSession({ target: { provider: "sim" }, cwd: dir, space: "laboratory" }).record.id
    addReport(store, await path("theirs", other), "OTHER_LEAD a report of another conversation", now - 1_000)
    lead.items.push(
      { id: "one", kind: "user", source: "user", text: "FIRST_QUESTION improve accuracy", ts: now - 90_000 } as never,
      brief(now - 30_000) as never,
      { id: "three", kind: "user", source: "user", text: "LATER_RULE keep all rows for each family in the same fold", ts: now - 5_000 } as never,
    )
    kept.set(id, { since, until: now + 3_600_000, turns: 50, asked: 1, still: 0, failed: 0, idle: 0, cut: 0, objective: "GOAL_TEXT the best held-out accuracy" })
    return { lab, store, lead, id }
  }
  const part = (text: string, head: string) => { const at = text.indexOf(head); return at < 0 ? "" : text.slice(at, text.indexOf("\n\n", at) < 0 ? undefined : text.indexOf("\n\n", at)) }
  test("what was found comes first, each with whose it is, and only what this goal and this conversation found", async () => {
    const { lab, store, lead, id } = await project()
    try {
      const long = freshTask(lab, lead, "The best score has hardly moved."), short = freshTask(lab, lead, "The best score has hardly moved.", true)
      for (const text of [long, short]) {
        for (const has of ["GOAL_TEXT", "BRIEF_PROBLEM", "MEASURE_TEXT", 'Path "weights"', "PATH_RESULT", "rows 1 to 8", 'Path "split"', "SPLIT_RESULT", "observed: BRIEF_RESULT", "(evidence: validation.csv)", "set aside: REJECTED_OPTION record identifier (why: Not available at prediction time)", "not checked by anyone", DIRECTION_FORM, "You were given selected notes of this work, not the work itself"]) expect(text).toContain(has)
        // nothing of another goal, another conversation that leads or an earlier path of the same name, and no word of
        // the person after their first is given: that it is there is said, and the account may be out of date
        for (const not of ["OLD_GOAL", "SAME_NAME_EARLIER", "OTHER_LEAD", "LATER_RULE", "NEXT_PLAN", "seen none", "three to five"]) expect(text).not.toContain(not)
        expect(text).toContain("The person has written to the agent that leads since that brief")
        expect(text).toContain("so this account may be out of date")
        // found before said would be tried, and an idea stays an idea: once, in that list
        expect(text.indexOf("PATH_RESULT")).toBeLessThan(text.indexOf("IDEA_TEXT"))
        expect(text.split("IDEA_TEXT").length).toBe(2)
        expect(part(text, "What the paths said they were about to try")).toContain("IDEA_TEXT")
        expect(part(text, "What was found")).not.toContain("IDEA_TEXT")
        // the newest report first
        expect(text.indexOf("SPLIT_RESULT")).toBeLessThan(text.indexOf("PATH_RESULT"))
      }
      // the lead's first words in the long question, named as the first
      expect(long).toContain("What the person first asked for, in their words: FIRST_QUESTION")
      // the one that leads reads its own brief as its own, and how to read every report whole
      const toLead = foundText(foundFor(lab, lead), 1600, "lead")
      expect(toLead).toContain("From your brief of "); expect(toLead).toContain('Path "split"'); expect(toLead).not.toContain("the agent that leads")
    } finally { kept.delete(id); store.close() }
  })
  test("within its room: what does not fit is counted, and the problem, the measure and the form of the answer stay", async () => {
    const { lab, store, lead, id } = await project(30)
    try {
      const long = freshTask(lab, lead, "The best score has hardly moved."), short = freshTask(lab, lead, "The best score has hardly moved.", true)
      for (const [text, room] of [[long, 3000], [short, 900]] as const) {
        const found = part(text, "What was found")
        expect(found.length).toBeLessThanOrEqual(room)
        // a mind from outside runs no command: it is told what is missing, and that its notes are partial
        expect(found).toMatch(/\n\d+ more reports were left out here for room: these notes are partial\.$/)
        expect(found).not.toContain("roguescientist")
        for (const has of ["BRIEF_PROBLEM", "MEASURE_TEXT", "REJECTED_OPTION", DIRECTION_FORM]) expect(text).toContain(has)
      }
      // the short question is the short one, and its room for the ideas is what is left
      expect(short.length).toBeLessThan(long.length)
      // the one that leads is told where each kind is: the reports of a path by its name, and those of the earlier
      // path of a name that was used again (SAME_NAME_EARLIER), which that command does not give, in the JSON
      const toLead = foundText(foundFor(lab, lead), 1600, "lead")
      expect(toLead.length).toBeLessThanOrEqual(1600)
      expect(toLead).toMatch(/\n\d+ more reports are left out here for room: roguescientist path NAME all gives every report of a path whole\.\n1 report of an earlier path of a name that was used again is not here: roguescientist paths --json has every report of every path\.$/)
      const json = pathsNow(store, lead.record.id, undefined)
      expect(json.filter(p => p.path === "weights").flatMap(p => p.reports.map(r => r.text)).join(" ")).toContain("SAME_NAME_EARLIER")
    } finally { kept.delete(id); store.close() }
  })
})

describe("what is found is kept as each wrote it, and only of the study asked about", () => {
  const claim = "Averaging improves accuracy."
  const path = (name: string, text: string, at = 1_000): PathNow => ({ path: name, sessionId: name, atWork: false, started: 0, last: at, rows: 1, scored: 1, reports: [{ at, text }] })
  const briefWith = (findings: unknown[], rejected: unknown[], ts = 2_000) => ({ ts, brief: { problem: "p", data: [], approaches: [], next: [], findings, rejected } as never })
  test("a path that says what the brief refuted leaves the refutation, its evidence and why it was set aside, also when room is short", () => {
    const found = foundOf({ since: 0, paths: [path("a", claim)], brief: briefWith([{ text: claim, status: "refuted", evidence: "grouped.csv" }], [{ option: claim, why: "Fails on new groups" }]) })
    expect(found.map(f => f.kind)).toEqual(["report", "finding", "aside"])
    for (const [room, to] of [[1600, "lead"], [900, "outside"]] as const) {
      const text = foundText(found, room, to)
      expect(text).toContain(`Path "a"`)
      expect(text).toContain("refuted: Averaging improves accuracy. (evidence: grouped.csv)")
      expect(text).toContain("set aside: Averaging improves accuracy. (why: Fails on new groups)")
    }
    // with more of the brief than fits, what was refuted and set aside is kept, and what is left out is counted
    const plain = Array.from({ length: 12 }, (_, i) => ({ text: `PLAIN_${i} ${"an observation of no consequence ".repeat(4)}`, status: "observed" }))
    const tight = foundText(foundOf({ since: 0, paths: [path("a", claim)], brief: briefWith([...plain, { text: claim, status: "refuted", evidence: "grouped.csv" }], [{ option: claim, why: "Fails on new groups" }]) }), 900, "outside")
    expect(tight).toContain("refuted: Averaging improves accuracy. (evidence: grouped.csv)")
    expect(tight).toContain("(why: Fails on new groups)")
    expect(tight).toMatch(/\n10 more entries of the brief were left out here for room: these notes are partial\.$/)
    // only the same record twice is said once: the same words with another status are two
    expect(foundOf({ since: 0, paths: [], brief: briefWith([{ text: claim, status: "refuted", evidence: "g" }, { text: claim, status: "refuted", evidence: "g" }, { text: claim, status: "observed", evidence: "g" }], []) })).toHaveLength(2)
  })
  test("a heading on a line of its own is no report: what follows it is", () => {
    const found = foundOf({ since: 0, paths: [path("a", "## Findings\n\nA improves."), path("b", "**Report from path b (seventh round, final)**\n\nB fails."), path("c", "# Findings")] })
    expect(found.flatMap(f => ("text" in f ? [f.text] : []))).toEqual(["A improves.", "B fails."])
  })
  // Case C of the review of 2026-12-16: a path warned that its 0.96 leaked and took the row back, then reported an
  // ordinary calibration. Only the latest report of a path was taken, so the warning was gone from what the one that
  // leads and every mind from outside were told at the next plateau.
  const WARNING = "The 0.96 comparison leaked household membership. Row 2 was withdrawn. See split.csv."
  const ROUTINE = "Calibration barely changed the baseline. See calibration.csv."
  const twice = (name: string, more: Partial<PathNow> = {}): PathNow => ({ ...path(name, ""), reports: [{ at: 1_000, text: WARNING }, { at: 2_000, text: ROUTINE }], ...more })
  test("a later report does not take the place of an earlier one: the latest of each path comes first, then what it said before", () => {
    const found = foundOf({ since: 0, paths: [twice("one"), path("two", "Two is still fitting.", 1_500)] })
    expect(found.map(f => [f.kind === "report" && f.path, f.kind === "report" && !!f.earlier])).toEqual([["one", false], ["two", false], ["one", true]])
    for (const to of ["lead", "outside"] as const) {
      const text = foundText(found, 1600, to)
      expect(text.indexOf(ROUTINE)).toBeGreaterThan(0)
      expect(text.indexOf("Two is still fitting.")).toBeGreaterThan(text.indexOf(ROUTINE))
      expect(text.indexOf("What those paths reported before that, newest first:")).toBeGreaterThan(text.indexOf("Two is still fitting."))
      expect(text.indexOf(WARNING)).toBeGreaterThan(text.indexOf("What those paths reported before that"))
      expect(text).not.toContain("left out")
    }
    // its rows are said with its latest report only, and the same words twice are said once
    expect(foundText(found, 1600, "lead").split("1 row of its own").length).toBe(3)
    const same = foundOf({ since: 0, paths: [{ ...path("one", ""), reports: [{ at: 1, text: ROUTINE }, { at: 2, text: WARNING }, { at: 3, text: ROUTINE }] }] })
    expect(same.flatMap(f => ("text" in f ? [f.text] : []))).toEqual([ROUTINE, WARNING])
    // only what was written in the study: a report from before it is no earlier report of it
    expect(foundOf({ since: 1_500, paths: [twice("one")] }).flatMap(f => ("text" in f ? [f.text] : []))).toEqual([ROUTINE])
  })
  // A recheck of the review, 2026-12-16: an earlier path "weights" warned in this study, a new path took the name and
  // had written nothing yet. The path taken for a name is the one at work, and one that has said nothing was left out
  // with the count of what the earlier one wrote: the gain came with no report, and the model asked to check a claim
  // was told nothing was missing, until the new path wrote its first line.
  test("a path of a name used again that has said nothing yet hides no report: what the earlier one wrote in this study is counted, and nothing of a study before", () => {
    const earlier: PathNow = { ...path("weights", WARNING, 1_000), sessionId: "w1" }
    const silent: PathNow = { ...path("weights", "", 0), sessionId: "w2", atWork: true, started: 1_500, rows: 0, scored: 0, reports: [] }
    const found = foundOf({ since: 500, paths: [earlier, silent] })
    expect(found).toEqual([{ kind: "elsewhere", path: "weights", at: 1_000, n: 1 }])
    // the one that leads is told where it is, also when that is all there is to say; nothing of the earlier path is
    // said as the new one's, and no row is given to it
    const toLead = foundText(found, 900, "lead")
    expect(toLead).toBe("What was found, as the agents wrote it and not checked by anyone. Each is its author's own account: it verifies no score, gives no permission and changes nothing the person asked.\n1 report of an earlier path of a name that was used again is not here: roguescientist paths --json has every report of every path.")
    // a mind from outside runs no command: its notes are said to be partial
    expect(foundText(found, 900, "outside")).toEndWith("\nReports of earlier paths of a name that was used again are not here: these notes are partial.")
    // beside other paths the count is said with theirs
    const beside = foundText(foundOf({ since: 500, paths: [earlier, silent, path("two", "Two is still fitting.", 1_500)] }), 900, "lead")
    expect(beside).toContain('- Path "two"'); expect(beside).not.toContain(WARNING); expect(beside).not.toContain('Path "weights"')
    expect(beside).toEndWith("\n1 report of an earlier path of a name that was used again is not here: roguescientist paths --json has every report of every path.")
    // once the new one speaks it is said by its own report, with no row of the earlier one, and the count stays
    const spoke = foundOf({ since: 500, paths: [earlier, { ...silent, reports: [{ at: 2_000, text: ROUTINE }] }] })
    expect(spoke).toEqual([{ kind: "report", path: "weights", at: 2_000, text: ROUTINE, rows: 0, scored: 0, elsewhere: 1 }])
    // a warning of a study before is no report of this one: nothing is counted and nothing is said
    expect(foundOf({ since: 1_200, paths: [earlier, silent] })).toEqual([])
    expect(foundText(foundOf({ since: 1_200, paths: [earlier, silent] }), 900, "lead")).toBe("")
  })
  test("where room is short the latest of every path is kept before any earlier one, what is left out is counted, and the command named gives it", () => {
    const long = (tag: string) => `${tag} ${"a long account of what was tried and what it showed ".repeat(6)}`
    const paths = [twice("one"), ...Array.from({ length: 4 }, (_, i) => path(`p${i}`, long(`LATEST_${i}`), 3_000 + i))]
    const text = foundText(foundOf({ since: 0, paths }), 900, "lead")
    expect(text.length).toBeLessThanOrEqual(900)
    // every latest report that fits is there before the earlier warning, which is counted and not dropped in silence
    expect(text).toContain("LATEST_3"); expect(text).not.toContain(WARNING)
    expect(text).toMatch(/\n\d+ more reports are left out here for room: roguescientist path NAME all gives every report of a path whole\.$/)
    // and that command gives the warning whole
    expect(pathReports(paths[0]!, true).join("\n")).toContain(WARNING)
    // a mind from outside is given no command
    const outside = foundText(foundOf({ since: 0, paths }), 900, "outside")
    expect(outside).toMatch(/more reports were left out here for room: these notes are partial\.$/); expect(outside).not.toContain("roguescientist")
  })
  test("a path's rows are its own by who was writing when they came: never those of an earlier path of its name, or of another conversation's", async () => {
    const { lab, store, dir } = await makeLab()
    try {
      const a = lab.createSession({ target: { provider: "sim" }, cwd: dir, space: "laboratory" }).record.id
      const b = lab.createSession({ target: { provider: "sim" }, cwd: dir, space: "laboratory" }).record.id
      // the order they began is the order of their conversations
      const make = async (lead: string) => { await Bun.sleep(3); const c = lab.createSession({ target: { provider: "sim" }, cwd: dir, title: "↳ weights · a sweep", parentId: lead, role: "helper" }).record.id; setShare(store, c, { path: "weights", lead, at: Date.now(), machines: [{ id: "local" }] } as never); return c }
      const before = await make(a), now = await make(a), theirs = await make(b)
      writeFileSync(join(dir, "roguescientist-score.jsonl"), [0.99, 0.61, 0.7, 0.5, 0.3].map(score => JSON.stringify({ name: "accuracy", score, goal: "max", path: "weights" })).join("\n") + "\n")
      const writers = new Map<number, string[]>([[1, [a, before]], [2, [a, now]], [3, [theirs]], [4, [now, theirs]]]) // row 5: nobody knows
      const read = readScoreFile(dir) ?? undefined
      const mine = pathsNow(store, a, read, writers).find(p => p.sessionId === now)!
      expect([mine.rows, mine.best, mine.unsure]).toEqual([1, 0.61, 2])
      expect(pathsNow(store, b, read, writers).find(p => p.sessionId === theirs)).toMatchObject({ rows: 1, best: 0.7, unsure: 2 })
      // where any row of its name cannot be placed, nothing is said of its rows; where all can, they are said
      addReport(store, now, "NEW_REPORT row 2 is 0.61")
      const said = (w: Map<number, string[]>) => foundText(foundOf({ since: 0, paths: pathsNow(store, a, read, w) }), 1600, "lead")
      expect(said(writers)).toContain(`Path "weights", at `)
      expect(said(writers)).not.toMatch(/rows? of its own|0\.99/)
      writeFileSync(join(dir, "roguescientist-score.jsonl"), [0.99, 0.61].map(score => JSON.stringify({ name: "accuracy", score, goal: "max", path: "weights" })).join("\n") + "\n")
      const two = readScoreFile(dir) ?? undefined, clear = new Map<number, string[]>([[1, [a, before]], [2, [a, now]]])
      expect(foundText(foundOf({ since: 0, paths: pathsNow(store, a, two, clear) }), 1600, "lead")).toContain("1 row of its own, the best 0.61: NEW_REPORT")
    } finally { store.close() }
  })
  // one conversation, two studies: the first ended, the second has a path of the same name
  async function twoStudies() {
    const { lab, store, dir } = await makeLab()
    const lead = lab.createSession({ target: { provider: "sim" }, cwd: dir, space: "laboratory" }), id = lead.record.id
    const brief = (tag: string, ts: number, goal?: string) => ({ id: `brief-${tag}-${ts}`, kind: "assistant", ts, text: "The brief.\n\n```roguescientist\n" + JSON.stringify({
      type: "brief", problem: `${tag}_PROBLEM`, measure: `${tag}_MEASURE`, budget: `${tag}_LOCAL_ONLY`, data: [`${tag}_GROUPS_STAY_TOGETHER`], approaches: [], next: [], rejected: [],
      findings: [{ text: `${tag}_FINDING`, status: "observed", evidence: "validation.csv" }], ...(goal ? { goal: { objective: goal } } : {}),
    }) + "\n```\n" }) as never
    const path = async (task: string) => { await Bun.sleep(3); const c = lab.createSession({ target: { provider: "sim" }, cwd: dir, title: `↳ weights · ${task}`, parentId: id, role: "helper" }).record.id; setShare(store, c, { path: "weights", lead: id, at: Date.now(), machines: [{ id: "local" }] } as never); return c }
    const old = await path("OLD_PATH sweep the weights"), t = Date.now()
    store.set(pathTimeKey(old), { started: t - 60_000 })
    lead.items.push({ id: "w1", kind: "user", source: "user", text: "OLD_WORDS an earlier study", ts: t - 80_000 } as never, brief("OLD", t - 70_000))
    addReport(store, old, "OLD_REPORT an earlier finding", t - 50_000)
    addIdea(store, id, { from: old, path: "weights", text: "OLD_IDEA an earlier plan", at: t - 40_000 })
    lead.items.push({ id: "end", kind: "notice", level: "info", text: `${ENDED}you ended it. It was asked to go on once in 1m.`, ts: t - 30_000 } as never)
    await Bun.sleep(5)
    const since = Date.now()
    lead.items.push({ id: "w2", kind: "user", source: "user", text: "NEW_WORDS a different study", ts: since + 1 } as never)
    const now = await path("NEW_PATH try groups")
    addReport(store, now, "NEW_REPORT row 2 is 0.61", since + 2)
    writeFileSync(join(dir, "roguescientist-score.jsonl"), [0.99, 0.61].map(score => JSON.stringify({ name: "accuracy", score, goal: "max", path: "weights" })).join("\n") + "\n")
    return { lab, store, lead, id, since, brief }
  }
  const markers = (text: string) => text.match(/\b(?:OLD|NEW)_[A-Z_]+\b/g) ?? []
  test("a new goal is asked about with its own words, brief, paths and reports, and none of the study before it", async () => {
    const { lab, store, lead, id, since, brief } = await twoStudies()
    try {
      kept.set(id, { since, until: since + 3_600_000, turns: 50, asked: 1, still: 0, failed: 0, idle: 0, cut: 0, objective: "NEW_GOAL" })
      const ask = (): [string, string] => [freshTask(lab, lead, "The best score has hardly moved."), freshTask(lab, lead, "The best score has hardly moved.", true)]
      // before its brief: its goal, the person's words of it, its path and report, and nothing said of rows nobody can place
      const [long1, short1] = ask()
      expect(markers(long1)).toEqual(["NEW_GOAL", "NEW_WORDS", "NEW_REPORT", "NEW_PATH"])
      expect(markers(short1)).toEqual(["NEW_GOAL", "NEW_WORDS", "NEW_REPORT"])
      const toLead = foundText(foundFor(lab, lead), 1600, "lead")
      expect(toLead).toContain("NEW_REPORT"); expect(toLead).not.toContain("0.99"); expect(toLead).not.toContain("OLD_")
      // with its brief: what the work may use and must keep, in both questions
      lead.items.push(brief("NEW", since + 3))
      for (const text of ask()) {
        for (const has of ["NEW_PROBLEM", "NEW_MEASURE", "What the work may use, as the brief says: NEW_LOCAL_ONLY", "What there is to work with, and its rules, as the brief says: NEW_GROUPS_STAY_TOGETHER", "observed: NEW_FINDING", DIRECTION_FORM]) expect(text).toContain(has)
        expect(markers(text).filter(m => m.startsWith("OLD_"))).toEqual([])
        expect(text).not.toContain("may be out of date")
      }
      // a word of the person after that brief is said to be there, and not given
      lead.items.push({ id: "w3", kind: "user", source: "user", text: "NEW_LATER_RULE use only the CPU", ts: since + 4 } as never)
      for (const text of ask()) { expect(text).toContain("The person has written to the agent that leads since that brief"); expect(text).not.toContain("NEW_LATER_RULE") }
      // what minds said before this goal is not what was said of it, and is no time to count a further round from
      expect(lastThought(lab, id, since)).toBeUndefined()
    } finally { kept.delete(id); store.close() }
  })
  test("a goal the agent set is said as the agent's, with the brief that set it and the person's words before that brief", async () => {
    const { lab, store, lead, id, since, brief } = await twoStudies()
    try {
      // the agent set it in a brief written just before Rogue Scientist took it up
      lead.items.push(brief("NEW", since + 3, "NEW_GOAL"))
      kept.set(id, { since: since + 10, until: since + 3_600_000, turns: 50, asked: 1, still: 0, failed: 0, idle: 0, cut: 0, objective: "NEW_GOAL", byAgent: true })
      const long = freshTask(lab, lead, "The best score has hardly moved.")
      expect(long).toContain("The current goal, as the agent that leads set it in its brief from what the person asked: NEW_GOAL.")
      expect(long).not.toContain("The goal the person set")
      expect(long).toContain("What the person first asked for, in their words: NEW_WORDS")
      expect(long).toContain("Problem: NEW_PROBLEM")
      expect(markers(long).filter(m => m.startsWith("OLD_"))).toEqual([])
    } finally { kept.delete(id); store.close() }
  })
  // Case D of the review of 2026-12-16: the model asked whether "Finished:" or "Cannot be reached:" holds read the
  // whole conversation and the last rows of the file by itself. It was given none of what the brief rules out, sets
  // aside or found, none of the paths' reports, rows of the study before, an agent's goal as the person's, and a note
  // with no score as "failed, no score".
  test("the model that checks a claim is told the study as a mind from outside is: its goal and whose, its limits, what was found, and its own rows as they stand", async () => {
    const { lab, store, lead, id, since, brief } = await twoStudies()
    try {
      lead.items.push(brief("NEW", since + 1, "NEW_GOAL"))
      // the study before left one row; this one wrote a row that was taken back, a note with no score and a valid row
      const row = (o: Record<string, unknown>) => JSON.stringify({ name: "accuracy", goal: "max", path: "weights", ...o })
      writeFileSync(join(lead.record.cwd, "roguescientist-score.jsonl"), [
        row({ score: 0.99, note: "OLD_ROW of the study before" }), row({ score: 0.96, note: "NEW_LEAK smoothing by household" }), JSON.stringify({ retracts: 2, note: "the same households crossed the split" }),
        row({ note: "NEW_NOTE the split is rebuilt, nothing measured yet" }), row({ score: 0.61, note: "NEW_VALID grouped by household" }),
      ].join("\n") + "\n")
      kept.set(id, { since: since + 10, until: since + 3_600_000, turns: 50, asked: 1, still: 0, failed: 0, idle: 0, cut: 0, objective: "NEW_GOAL", byAgent: true, rows0: 1 })
      const found = foundFor(lab, lead)
      for (const finished of [true, false]) {
        const task = secondTask("opinion", lead, "Sim", 0, 10, "nothing more can be gained", undefined, finished, found)
        expect(task).toContain(finished ? "now says that the work is finished" : "now says that the goal cannot be reached")
        // whose goal it is, the limits of this study, what its brief found and what its path reported
        expect(task).toContain("The current goal, as the agent that leads set it in its brief from what the person asked: NEW_GOAL.")
        expect(task).not.toContain("The goal the person set")
        for (const has of ["Problem: NEW_PROBLEM", "Measured: NEW_MEASURE", "What the work may use, as the brief says: NEW_LOCAL_ONLY", "as the brief says: NEW_GROUPS_STAY_TOGETHER", "observed: NEW_FINDING (evidence: validation.csv)", 'Path "weights"', "NEW_REPORT row 2 is 0.61", "not checked by anyone"]) expect(task).toContain(has)
        // nothing of the study before: its words, brief, path, report, idea or row
        expect(markers(task).filter(m => m.startsWith("OLD_"))).toEqual([])
        // the best of the file is a row of the study before: it is the best, and said as from before this goal
        expect(task).toContain("Best so far: 0.99 (higher is better), in row 1, which was written before this goal began, after 4 attempts.")
        expect(task.split("0.99").length).toBe(2)
        // each row of this study as it stands: taken back with its reason, a note as a note, a score as a score
        expect(task).toContain('- row 2 by path "weights": NEW_LEAK smoothing by household: taken back: the same households crossed the split; its 0.96 does not count')
        expect(task).toContain('- row 4 by path "weights": NEW_NOTE the split is rebuilt, nothing measured yet: a note with no score')
        expect(task).toContain('- row 5 by path "weights": NEW_VALID grouped by household: accuracy 0.61')
        expect(task).not.toContain("failed")
        // the question itself is as it was
        expect(task).toContain(finished ? "does the record show that the result is at what the problem allows, yes or no, and why" : "does that reason show that the goal cannot be reached, yes or no, and why")
      }
      // and the request Rogue Scientist makes of a model carries it: what was found is read for it there (secondAsk)
      await lab.refreshProviders()
      const asked = secondAsk(lab, lead, "opinion", 0, "nothing more can be gained", undefined, true)
      expect(asked?.ask.task).toContain("NEW_REPORT row 2 is 0.61"); expect(asked?.ask.task).toContain("observed: NEW_FINDING (evidence: validation.csv)")
      // a word of the person after the brief is said to be there and is not given, as at a plateau
      lead.items.push({ id: "w3", kind: "user", source: "user", text: "NEW_LATER_RULE use only the CPU", ts: since + 20 } as never)
      const later = secondTask("opinion", lead, "Sim", 0, 10, "done", undefined, true, found)
      expect(later).toContain("The person has written to the agent that leads since that brief"); expect(later).not.toContain("NEW_LATER_RULE")
      // a goal the person set is said as theirs, with what it is reached at
      kept.set(id, { since, until: since + 3_600_000, turns: 50, asked: 1, still: 0, failed: 0, idle: 0, cut: 0, objective: "NEW_GOAL", target: { op: ">=", value: 0.9 } as never, rows0: 1 })
      expect(secondTask("opinion", lead, "Sim", 0, 10, "done", undefined, true, found)).toMatch(/The goal the person set, which is what counts: NEW_GOAL\. It is reached when the best score is /)
    } finally { kept.delete(id); store.close() }
  })
  // A recheck of the review, 2026-12-16: three new rows written in the place of the three that were there when the
  // goal began were all taken for rows from before it, by their count: the best of them was "written before this
  // goal began", and none was shown to the model asked.
  test("a row is from before the goal only while the file still begins with the rows the goal began with: rows written in their place are shown, and when they were written is said to be unknown", async () => {
    const { lab, store, lead, id, since } = await twoStudies()
    try {
      const cwd = lead.record.cwd, file = join(cwd, "roguescientist-score.jsonl")
      const line = (score: number, note: string) => JSON.stringify({ name: "accuracy", goal: "max", score, note })
      const old = [line(0.99, "OLD_ONE"), line(0.5, "OLD_TWO"), line(0.4, "OLD_THREE")]
      const put = (lines: string[]) => writeFileSync(file, lines.join("\n") + "\n")
      const asked = () => secondTask("opinion", lead, "Sim", 0, 10, "done", undefined, true, [])
      put(old)
      // Rogue Scientist saw those rows before the goal began, and the goal keeps how many there were and what they said
      record(cwd, { now: since - 1_000, by: () => [] })
      kept.set(id, { since, until: since + 3_600_000, turns: 50, asked: 1, still: 0, failed: 0, idle: 0, cut: 0, objective: "NEW_GOAL", byAgent: true, rows0: 3, rows0h: scoreMark(cwd, 3)! })
      // rows added after them: the three are from before, and the best of the file is said as from then
      put([...old, line(0.61, "NEW_FOUR"), line(0.62, "NEW_FIVE")])
      let task = asked()
      expect(markers(task)).toEqual(expect.arrayContaining(["NEW_FOUR", "NEW_FIVE"])); expect(markers(task).filter(m => m.startsWith("OLD_"))).toEqual([])
      expect(task).toContain("Best so far: 0.99 (higher is better), in row 1, which was written before this goal began, after 5 attempts.")
      expect(task).toContain("What was tried in this study, newest first"); expect(task).not.toContain("replaced or removed")
      // three other rows in their place: the same count, and none of them from before
      put([line(0.25, "CURRENT_ONE"), line(0.5, "CURRENT_TWO"), line(0.75, "CURRENT_THREE")])
      task = asked()
      for (const has of ["CURRENT_ONE", "CURRENT_TWO", "CURRENT_THREE"]) expect(task).toContain(has)
      expect(task).toContain("Best so far: 0.75 (higher is better), after 3 attempts."); expect(task).not.toContain("which was written before this goal began")
      expect(task).toContain("Rows of roguescientist-score.jsonl were replaced or removed since this goal began, so when a row below was written is not known: it may be from before the goal. What the file holds now, newest first:")
      expect(task).not.toContain("What was tried in this study")
      // a shorter file: a row Rogue Scientist's own record saw before the goal is still from before, by what it says
      put([old[1]!, line(0.7, "CURRENT_NEW")])
      task = asked()
      expect(task).toContain("CURRENT_NEW"); expect(markers(task).filter(m => m.startsWith("OLD_"))).toEqual([])
      expect(task).toContain("Best so far: 0.7 (higher is better), after 2 attempts."); expect(task).toContain("replaced or removed since this goal began")
      // and with no record of it, the row is shown: nothing says it is from before
      put([line(0.3, "UNSEEN_ROW")])
      expect(asked()).toContain("UNSEEN_ROW")
    } finally { kept.delete(id); store.close() }
  })
  test("what is said with a real gain: only what the paths of the study reported since the one that leads last replied", async () => {
    const { lab, store, lead, id, since } = await twoStudies()
    try {
      kept.set(id, { since, until: since + 3_600_000, turns: 50, asked: 1, still: 0, failed: 0, idle: 0, cut: 0, objective: "NEW_GOAL" })
      const now = lab.store.sessions(100).filter(r => r.parentId === id).sort((a, b) => b.createdAt - a.createdAt)[0]!.id
      addReport(store, now, "NEW_WARNING the 0.96 leaked. Row 2 was withdrawn.", since + 50)
      addReport(store, now, "NEW_ROUTINE calibration changed little.", since + 60)
      // both since a reply at since+40, the latest first; after a reply at since+55 only the one written since
      expect(foundFor(lab, lead, since + 40).flatMap(f => ("text" in f ? [f.text] : []))).toEqual(["NEW_ROUTINE calibration changed little.", "NEW_WARNING the 0.96 leaked. Row 2 was withdrawn."])
      expect(foundFor(lab, lead, since + 55).flatMap(f => ("text" in f ? [f.text] : []))).toEqual(["NEW_ROUTINE calibration changed little."])
      expect(foundFor(lab, lead, since + 70)).toEqual([])
      // never a report of the study before, however early the reply was, and nothing of the brief
      expect(foundFor(lab, lead, 0).flatMap(f => ("text" in f ? [f.text] : [])).join(" ")).not.toContain("OLD_")
      expect(foundFor(lab, lead, 0).every(f => f.kind === "report")).toBe(true)
    } finally { kept.delete(id); store.close() }
  })
  test("the paths' names are history, and share its room: the task, what may be used, what was found and the form of the answer stay whole", async () => {
    const { lab, store, lead, id, since, brief } = await twoStudies()
    try {
      kept.set(id, { since, until: since + 3_600_000, turns: 50, asked: 1, still: 0, failed: 0, idle: 0, cut: 0, objective: "NEW_GOAL" })
      lead.items.push(brief("NEW", since + 3))
      const ask = (): [string, string] => [freshTask(lab, lead, "The best score has hardly moved."), freshTask(lab, lead, "The best score has hardly moved.", true)]
      const [long0, short0] = ask().map(t => t.length) as [number, number]
      for (let i = 0; i < 150; i++) { const c = lab.createSession({ target: { provider: "sim" }, cwd: lead.record.cwd, title: `↳ feature-importance-${i} · independent screening of a feature subset and validation on new cohorts`, parentId: id, role: "helper" }).record.id; setShare(store, c, { path: `feature-importance-${i}`, lead: id, at: Date.now(), machines: [{ id: "local" }] } as never) }
      const [long, short] = ask()
      // at most the room the history has, which the paths' names did not count in before (5,405 and 16,963)
      expect(short.length - short0).toBeLessThanOrEqual(2500)
      expect(long.length - long0).toBeLessThanOrEqual(9000)
      expect(short).toMatch(/The paths that were taken, by name \(151, the \d+ earliest left out here for room\): .*feature-importance-149$/m)
      expect(long).toMatch(/Every path that was taken, in the order they began, by its name and how its task begins \(151\) \(\d+ earliest are left out here for room\):/)
      for (const text of [long, short]) for (const has of ["NEW_GOAL", "NEW_PROBLEM", "NEW_LOCAL_ONLY", "NEW_GROUPS_STAY_TOGETHER", "NEW_REPORT", "NEW_FINDING", DIRECTION_FORM]) expect(text).toContain(has)
    } finally { kept.delete(id); store.close() }
  })
})

describe("the rows", () => {
  const all = [named("Jamming under slow compression", "fresh-mind-claude", 1), named("Slow compression of a jammed packing", "fresh-mind-grok", 2), named("Exact window encoding", "fresh-mind-grok", 3, "integer programming")]
  test("two minds that name one direction make one row, known by the name it was first given", () => {
    expect(sameDirection("Jamming under slow compression", "Slow compression of a jammed packing")).toBe(false)
    expect(sameDirection("Jamming under slow compression", "Slow jamming compression")).toBe(true)
    const rows = directionsOf([...all, named("slow compression jamming", "fresh-mind-gemini", 4)], [])
    expect(rows.map(r => [r.name, r.by.length])).toEqual([["Jamming under slow compression", 2], ["Slow compression of a jammed packing", 1], ["Exact window encoding", 1]])
  })
  test("a row every mind left out says so, one that a mind named does not, and one of the lead's own says whose it is", () => {
    const left = (name: string, by: string, at: number): Named => ({ ...named(name, by, at, "optimization"), left: true })
    const own: Named = { name: "Anneal the merged program", field: "", said: "anneal from the merged best", by: BY_LEAD, at: 9 }
    const rows = directionsOf([left("Simulated annealing", "think-kimi", 1), left("Annealing, simulated", "think-qwen", 2), left("Tabu search", "think-kimi", 3), named("Tabu search", "think-grok", 4), own], [])
    expect(rows.map(r => [r.name, !!r.left, r.by.length])).toEqual([["Simulated annealing", true, 2], ["Tabu search", false, 2], ["Anneal the merged program", false, 1]])
    expect(rows.map(directionRow)).toEqual([
      "Simulated annealing (optimization): thought of and left out by 2 minds · no answer yet",
      "Tabu search (optimization): named by 2 minds · no answer yet",
      "Anneal the merged program: added by the one that leads · no answer yet",
    ])
    expect(directionBy({ ...rows[1]!, by: ["think-grok", BY_LEAD] })).toBe("named by 1 mind and the one that leads")
    expect(directionsHead(rows)).toBe("3 directions named by minds from outside and by the one that leads: 0 taken by a path, 0 set aside, 3 with no answer yet. 1 of them is one a mind thought of and left out of what it named.")
    expect(directionsText(rows).at(-1)).toEndWith('roguescientist directions add NAME "what would be tried" adds one of your own.')
  })
  test("the same mind asked again an hour later counts once", () => {
    expect(directionsOf([named("Exact window encoding", "fresh-mind-grok", 1), named("Exact window encoding", "fresh-mind-grok", 9)], [])[0]!.by).toEqual(["fresh-mind-grok"])
  })
  test("a row is taken by the paths that said so, set aside with a reason, or has no answer", () => {
    const rows = directionsOf(all, [{ path: "shake", from: "jamming under slow compression" }, { path: "lost", from: "something nobody named" }], { "encoding exact window": { why: "the window solver is not installed", at: 5 } })
    expect(rows.map(directionRow)).toEqual([
      "Jamming under slow compression (physics): named by 1 mind · taken by shake",
      "Slow compression of a jammed packing (physics): named by 1 mind · no answer yet",
      "Exact window encoding (integer programming): named by 1 mind · set aside: the window solver is not installed",
    ])
    expect(openDirections(rows).map(r => r.name)).toEqual(["Slow compression of a jammed packing"])
    expect(directionsHead(rows)).toBe("3 directions named by minds from outside: 1 taken by a path, 1 set aside, 1 with no answer yet.")
    // a direction the one that leads looked at itself is neither: it is said with what it showed, counted by itself, and is an answer
    const looked = directionsOf(all, [], { "encoding exact window": { why: "768 paired replicates over whole users: both gains hold", at: 3, done: true } })
    expect(directionRow(looked.find(r => r.aside)!)).toBe("Exact window encoding (integer programming): named by 1 mind · looked at by the one that leads: 768 paired replicates over whole users: both gains hold")
    expect(directionsHead(looked)).toBe(`${looked.length} directions named by minds from outside: 0 taken by a path, 1 looked at by the one that leads, 0 set aside, ${looked.length - 1} with no answer yet.`)
    expect(openDirections(looked).some(r => r.aside)).toBe(false)
    expect(directionsText(rows)[2]).toStartWith("- Slow compression of a jammed packing")
  })
  test("a name finds its row by the same words, or by the one row it is alike to", () => {
    const rows = directionsOf(all, [])
    expect(findDirection(rows, "exact encoding window")?.name).toBe("Exact window encoding")
    expect(findDirection(rows, "window encoding")?.name).toBe("Exact window encoding")
    expect(findDirection(rows, "annealing")).toBeUndefined()
    expect(directionsText([])).toEqual(["No mind from outside has named a direction yet."])
  })
})

describe("the order of the work", () => {
  test("a request says the direction its path takes up", () => {
    const [ask] = parseDelegates('<roguescientist-delegate agent="codex" path="shake" minutes="60" compute="local:2" from="Jamming under slow compression">Shake it down.</roguescientist-delegate>')
    expect(ask).toMatchObject({ path: "shake", from: "Jamming under slow compression" })
    expect(parseDelegates('<roguescientist-delegate agent="codex" path="a" compute="local:1">x</roguescientist-delegate>')[0]!.from).toBeUndefined()
  })
})

describe("a line of work against itself", () => {
  const T0 = new Date(2026, 11, 10, 9, 0).getTime()
  const path = (name: string, task: string, more: Partial<LinePath> = {}): LinePath => ({ name, task, started: T0, atWork: false, rows: 0, improved: 0, ...more })
  test("a gain is an attempt better than every attempt of the line before it", () => {
    expect(ownOf([{ n: 1, score: 10 }, { n: 2 }, { n: 3, score: 9 }, { n: 4, score: 9.5 }, { n: 5 }, { n: 6, score: 8 }, { n: 7 }, { n: 8 }], "min")).toEqual({ first: 10, best: 8, gains: 2, since: 2 })
    expect(ownOf([{ n: 1, score: 0.7 }, { n: 2, score: 0.9 }, { n: 3, score: 0.8 }], "max")).toEqual({ first: 0.7, best: 0.9, gains: 1, since: 1 })
    expect(ownOf([{ n: 1 }, { n: 2 }], "min")).toBeUndefined()
  })
  test("a method that pays rarely reads as paying", () => {
    const kicks = Array.from({ length: 4000 }, (_, i) => ({ n: i + 1, ...(i === 0 ? { score: 22.0771326 } : i === 900 ? { score: 22.0771301 } : i === 2500 ? { score: 22.0771255 } : i === 3787 ? { score: 22.0771188 } : {}) }))
    const x = linesOf([path("kick", "Kick the tilted block and squeeze the layout again", { rows: 4000, tries: kicks, goal: "min" })])
    expect(lineOwn(x.lines[0]!)).toBe("its own best 22.0771188, from 22.0771326 · 3 gains of its own, the last 212 attempts ago")
    expect(linesText(x)).toContain("  Its own best 22.0771188, from 22.0771326. 3 gains of its own, the last 212 attempts ago.")
  })
  test("a line with no gain says for how many attempts, and one with no score says nothing", () => {
    const x = linesOf([path("flat", "Slide rows of upright squares", { rows: 3, tries: [{ n: 1, score: 5 }, { n: 2, score: 5 }, { n: 3 }], goal: "min" })])
    expect(lineOwn(x.lines[0]!)).toBe("its own best 5, where it began · no gain of its own in 2 attempts since")
    expect(lineOwn(linesOf([path("none", "Read the papers")]).lines[0]!)).toBe("")
  })
  test("the spread is the number of lines the attempts would fill alike", () => {
    expect(spreadOf([100, 0, 0])).toBe(1)
    expect(spreadOf([50, 50])).toBeCloseTo(2, 9)
    expect(spreadOf([])).toBe(0)
    expect(spreadOf([900, 50, 50])).toBeLessThan(1.6)
    const x = linesOf([path("a", "Kick the tilted block and squeeze", { rows: 90 }), path("b", "Prove a lower bound by counting area", { rows: 10 }), path("c", "Read the published records of packings", { rows: 0 })])
    expect(spreadSaid(x)).toBe(`The attempts are spread as if over 1.4 of the ${x.lines.length} lines.`)
  })
  test("where the lines have landed is said from their own bests, with the best known of others where it is ahead", () => {
    const scored = (a: number, b: number) => [{ n: 1, score: a }, { n: 2, score: b }]
    const three = (goal: "min" | "max", bests: [number, number]) => linesOf([
      path("kick", "Kick the tilted block and squeeze the layout again", { rows: 2, tries: scored(bests[0] + (goal === "min" ? 300 : -0.1), bests[0]), goal }),
      path("bound", "Prove a lower bound by counting area", { rows: 2, tries: scored(bests[1] + (goal === "min" ? 300 : -0.1), bests[1]), goal }),
      path("papers", "Read the published records of packings", { rows: 0, goal }),
    ])
    const x = three("min", [154053, 156389])
    expect(x.lines.length).toBe(3)
    // the line with no score is not counted, and a lower score is the better one here
    expect(landedSaid(x)).toBe("The own bests of the 2 lines of work that have a score lie within 1.5% of each other (154,053 to 156,389).")
    expect(landedSaid(x, 122168)).toBe("The own bests of the 2 lines of work that have a score lie within 1.5% of each other (154,053 to 156,389). The best result known of others is 122,168.")
    // a result of others that is behind the best here is not said
    expect(landedSaid(x, 160000)).toBe(landedSaid(x))
    expect(linesText(x, undefined, undefined, 122168)[0]).toEndWith("(154,053 to 156,389). The best result known of others is 122,168.")
    // a higher score is the better one: the range is said from the best
    expect(landedSaid(three("max", [0.8368, 0.8334]), 0.92)).toBe("The own bests of the 2 lines of work that have a score lie within 0.4% of each other (0.8368 to 0.8334). The best result known of others is 0.92.")
    expect(landedSaid(three("min", [22.0771, 22.0771]))).toBe("The own bests of the 2 lines of work that have a score are the same, 22.0771.")
    // no share of a best of nothing
    expect(landedSaid(three("min", [0, 12]))).toBe("The own bests of the 2 lines of work that have a score lie between 0 and 12.")
    // one line with a score has landed nowhere against another
    expect(landedSaid(linesOf([path("solo", "Kick the tilted block", { rows: 2, tries: scored(9, 8), goal: "min" }), path("papers", "Read the published records", { rows: 0 })]))).toBe("")
    expect(landedSaid(linesOf([]))).toBe("")
  })
})

// ── read from a record, and the command ──────────────────────────────────────────────────────────
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Store } from "../src/store/db"
import { setShare } from "../src/compute/share"
import { addOwn, directionsFor, directionsSaid, heldForDirections, namedFor, setAside } from "../src/collab/directions"
import { linePaths } from "../src/collab/lines"
import { alikeSaid } from "../src/board/lines"
import { kept, type Kept } from "../src/board/keep"

describe("the rows of a conversation, from its record", () => {
  let dir: string, project: string, home: string
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "roguescientist-directions-")); project = join(dir, "project"); home = join(dir, "home"); mkdirSync(project); mkdirSync(home) })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))
  const session = (id: string, more: Record<string, unknown> = {}) => ({ id, title: id, provider: "sim", cwd: project, origin: "roguescientist", status: "idle", createdAt: 1000, updatedAt: 2000, ...more }) as any
  const KICK = "Kick the tilted block of the held layout and squeeze every square again until nothing moves"
  /** A lead with two minds heard (one answer whole, one ended at its time) and two paths of one line, one of them with attempts. */
  function record() {
    const store = new Store(join(home, "roguescientist.db"))
    store.saveSession(session("lead", { space: "laboratory" }))
    const mind = (id: string, name: string, text: string, whole = true) => {
      store.saveSession(session(id, { parentId: "lead", title: `↳ ${name} · What has not been looked at` }))
      store.saveItems(id, [{ seq: 1, item: { kind: "assistant", id: `${id}-a`, ts: 1, text } as any }])
      if (whole) store.logEvent({ sessionId: id, type: "turn.completed", source: "agent", summary: "done" })
    }
    mind("m1", "fresh-mind-claude", "Let it settle.\n\nDirection: Jamming under slow compression (granular physics): shake a loose packing down.")
    mind("m2", "fresh-mind-grok", "Direction: Slow jamming compression (physics): compress slowly.\nDirection: Exact window encoding (integer programming): solve one window exactly.")
    mind("m3", "fresh-mind-gemini", "Direction: Learned placement policy (reinforcement learning): train", false)
    const path = (id: string, name: string, task: string, from?: string) => {
      store.saveSession(session(id, { parentId: "lead", title: `↳ ${name} · ${task.slice(0, 30)}`, status: "done" }))
      store.saveItems(id, [{ seq: 1, item: { kind: "user", id: `${id}-u`, ts: 1, source: "collab", text: `You are on a research path.\n\nTask:\n${task}` } as any }])
      setShare(store, id, { lead: "lead", path: name, machines: [{ id: "local" }], at: 1500, ...(from ? { from } : {}) })
    }
    path("p1", "kick-a", KICK + " for the counts near a square number")
    path("p2", "bound", "Prove a lower bound for the side of the box by a counting argument on the perimeter")
    appendFileSync(join(project, "roguescientist-score.jsonl"), [1, 2, 3].map(i => JSON.stringify({ time: i, score: 22 - i / 100, goal: "min", name: "Full score", path: "kick-a", note: `kick ${i}: tried` })).join("\n") + "\n")
    return { store, path }
  }

  test("the one that leads adds a direction of its own, kept with the run, and its reason for another is kept whole", () => {
    const { store } = record()
    try {
      const before = directionsFor(store, "lead").length
      const added = addOwn(store, "lead", "  Anneal the   merged program ", "accept a longer program now and then", 5000)
      expect(added?.had).toBe(false)
      expect(directionRow(added!.row)).toBe("Anneal the merged program: added by the one that leads · no answer yet")
      // said again in other words, it is the row that is there
      expect(addOwn(store, "lead", "anneal merged program", "again")?.had).toBe(true)
      // a name a mind gave is that mind's row, and nothing is added
      expect(addOwn(store, "lead", "Exact window encoding", "mine too")?.row.by).toEqual(["fresh-mind-grok"])
      expect(addOwn(store, "lead", "the of", "no word")).toBeUndefined()
      expect(directionsFor(store, "lead").length).toBe(before + 1)
      // it waits for an answer like every other row, and is answered like one
      expect(openDirections(directionsFor(store, "lead")).map(r => r.name)).toContain("Anneal the merged program")
      const why = "tried by hand on 50 puzzles: " + "no shorter program at any temperature, ".repeat(12).trim()
      expect(setAside(store, "lead", "Anneal the merged program", why, 9)?.aside?.why).toBe(why)
      expect(why.length).toBeGreaterThan(300)
    } finally { store.close() }
    // read again from the file: it is kept with the run
    const again = new Store(join(home, "roguescientist.db"))
    try { expect(directionsFor(again, "lead").find(r => r.name === "Anneal the merged program")?.by).toEqual([BY_LEAD]) } finally { again.close() }
  })
  // The person's choice of 2026-12-16, after a review: from 2026-12-10 a path whose task shared more than half of what
  // its words weigh with the line of work with the most attempts was not started, while directions had no answer
  // or the best stood still. Words in common do not say that two experiments are the same.
  test("no path is held for what its task says: one that reads like the most worked line starts, while directions wait and while the best stands still", () => {
    const { store, path } = record()
    try {
      const more = { path: "kick-b", task: KICK + " for the counts whose gap is widest" }
      // two directions have no answer, and "kick-b" reads like the line that has every attempt: it was held, and starts
      expect(openDirections(directionsFor(store, "lead"))).toHaveLength(2)
      expect(heldForDirections(store, "lead", [more])).toEqual([])
      // an experiment and its opposite read alike: an ablation and its control both start
      const ablation = { path: "kick-no-squeeze", task: KICK.replace("and squeeze every square again", "and squeeze no square again") }
      const control = { path: "kick-squeeze", task: KICK }
      expect(ablation.task).not.toBe(control.task)
      expect(heldForDirections(store, "lead", [ablation, control, more])).toEqual([])
      // the same while the best stands still as the one that leads was told (the plateau was said of this best)
      kept.set("lead", { since: 0, until: Infinity, asked: 0, still: 0 } as unknown as Kept)
      appendFileSync(join(project, "roguescientist-score.jsonl"), [4, 5].map(i => JSON.stringify({ time: 1_800_000_000 + i * 60, score: 21.99, path: "kick-a", note: `kick ${i}: tried` })).join("\n") + "\n")
      store.set("stood:said:lead", { best: 21.97, ms: 3_600_000, at: 1 })
      expect(heldForDirections(store, "lead", [ablation, control, more])).toEqual([])
      // also for a direction the one that leads added itself and takes up at once
      expect(addOwn(store, "lead", "Kick carried on", "the same kick, for the counts whose gap is widest")?.row.by).toEqual(["the one that leads"])
      expect(heldForDirections(store, "lead", [{ ...more, from: "Kick carried on" }])).toEqual([])
      // What its paths join is still said to the one that leads with the result of its request, as a fact: the line,
      // what it took and what it brought. Whether that is more of the same is its to judge.
      path("p4", "kick-b", more.task)
      const said = alikeSaid(linesOf(linePaths(store, "lead", readScoreFile(project) ?? undefined)), ["kick-b"])
      expect(said).toBe("By what their tasks say (roguescientist lines): kick-b joins the line of work of kick-a: 5 attempts, 100% of all by paths so far, and it improved the best.")
    } finally { kept.delete("lead"); store.close() }
  })
  test("how alike two tasks are for the picture of the lines: a word only one task has is left out", () => {
    const { distances } = require("../src/board/lines") as typeof import("../src/board/lines")
    const tasks = [KICK + " for the counts near a square number", "Prove a lower bound for the side of the box by a counting argument on the perimeter", "Shake a loose packing down while the box shrinks", "Read the published records and list which counts have a known optimal construction"]
    // two tasks that share one word no third has are one text there: it is a picture of groups, and holds no work back
    expect(distances(tasks)[0]![3]).toBe(0)
  })
  test("only an answer that was given whole names anything, and one direction of two minds is one row", () => {
    const { store } = record()
    try {
      expect(namedFor(store, "lead").map(n => n.by)).toEqual(["fresh-mind-claude", "fresh-mind-grok", "fresh-mind-grok"])
      expect(directionsFor(store, "lead").map(r => [r.name, r.by.length, r.taken.length])).toEqual([["Jamming under slow compression", 2, 0], ["Exact window encoding", 1, 0]])
      expect(directionsSaid(store, "lead")).toBe('What they named is kept as rows (roguescientist directions), each under the name of the direction and not of who named it. 2 directions named by minds from outside: 0 taken by a path, 0 set aside, 2 with no answer yet. With no answer: "Jamming under slow compression"; "Exact window encoding".')
    } finally { store.close() }
  })
  test("a request that names a direction no row has is not started, and that is all the directions hold", () => {
    const { store, path } = record()
    try {
      // a direction nobody named is said, with the rows there are
      expect(heldForDirections(store, "lead", [{ from: "quantum annealing" }])).toEqual(['the name of a direction in from="...": "quantum annealing" names no row. A row has the name of the direction, not of who named it: "Jamming under slow compression"; "Exact window encoding" (roguescientist directions)'])
      // the name of who named it is no name of a row: what a lead wrote in a live run
      expect(heldForDirections(store, "lead", [{ from: "fresh-mind-claude" }, { from: "Grok" }])[0]).toStartWith('the name of a direction in from="...": "fresh-mind-claude", "Grok" name no row.')
      // one of several that names none holds the request, and it is the only thing said
      expect(heldForDirections(store, "lead", [{ from: "jamming under slow compression" }, { from: "nothing like it" }, {}])).toHaveLength(1)
      // a row is named in any of the words it is known by, and a request that names none at all is held for nothing
      expect(heldForDirections(store, "lead", [{ from: "jamming under slow compression" }, { from: "window encoding" }, {}])).toEqual([])
      // one is taken up by a path that started and the other set aside: each row says what became of it
      path("p3", "shake", "Shake a loose packing down while the box shrinks", "Jamming under slow compression")
      expect(setAside(store, "lead", "window encoding", "no exact solver is installed here", 9)?.aside).toEqual({ why: "no exact solver is installed here", at: 9 })
      expect(setAside(store, "lead", "nothing like it", "x")).toBeUndefined()
      expect(directionsFor(store, "lead").map(r => [r.name, r.taken, r.aside?.why])).toEqual([["Jamming under slow compression", ["shake"], undefined], ["Exact window encoding", [], "no exact solver is installed here"]])
    } finally { store.close() }
  })
  // The review's probe: a direction a mind named for a goal that had ended ("Wavelet decomposition") was counted as
  // open for the next goal of the conversation, and held its first path.
  test("what minds named for a goal that has ended is no open question of the next: the study has its own rows", () => {
    const { store, path } = record()
    try {
      // the record's minds answered at 2000 and its paths began at 1500: a goal that began at 5000 has none of them
      expect(directionsFor(store, "lead", 5000)).toEqual([])
      expect(directionsSaid(store, "lead", 5000)).toBe("")
      // a mind asked for the new goal names one, and a path of the new goal takes it up
      store.saveSession(session("m9", { parentId: "lead", title: "↳ fresh-mind-claude · What has not been looked at", createdAt: 6000, updatedAt: 7000 }))
      store.saveItems("m9", [{ seq: 1, item: { kind: "assistant", id: "m9-a", ts: 6500, text: "Direction: Wavelet decomposition (signal processing): split the layout by scale." } as any }])
      store.logEvent({ sessionId: "m9", type: "turn.completed", source: "agent", summary: "done" })
      expect(directionsSaid(store, "lead", 5000)).toBe('What they named is kept as rows (roguescientist directions), each under the name of the direction and not of who named it. 1 direction named by minds from outside: 0 taken by a path, 0 set aside, 1 with no answer yet. With no answer: "Wavelet decomposition".')
      // a path of the goal before that took a direction up is no answer within the new one
      path("p5", "shake", "Shake a loose packing down while the box shrinks", "Jamming under slow compression")
      expect(directionsFor(store, "lead", 5000).map(r => [r.name, r.taken])).toEqual([["Wavelet decomposition", []]])
      // the whole record stays what the command and the pages read, and a path may still take up a direction of before
      expect(directionsFor(store, "lead").map(r => r.name)).toEqual(["Jamming under slow compression", "Exact window encoding", "Wavelet decomposition"])
      expect(heldForDirections(store, "lead", [{ from: "Jamming under slow compression" }, { from: "Wavelet decomposition" }])).toEqual([])
    } finally { store.close() }
  })
  test("roguescientist directions lists the rows for the one that leads, and only it sets one aside", async () => {
    record().store.close()
    const roguescientist = async (as: string, ...args: string[]) => {
      const cli = Bun.spawn([join(import.meta.dir, "..", "bin", "roguescientist"), "directions", ...args], { cwd: project, env: { ...process.env, ROGUESCIENTIST_HOME: home, ROGUESCIENTIST_SESSION_ID: as }, stdout: "pipe", stderr: "pipe" })
      const [out, err, exit] = await Promise.all([new Response(cli.stdout).text(), new Response(cli.stderr).text(), cli.exited])
      return { out, err, exit }
    }
    const listed = await roguescientist("lead")
    expect(listed.exit).toBe(0)
    expect(listed.out).toContain("2 directions named by minds from outside: 0 taken by a path, 0 set aside, 2 with no answer yet.")
    expect(listed.out).toContain("- Jamming under slow compression (granular physics): named by 2 minds · no answer yet")
    expect((await roguescientist("p1", "aside", "Exact window encoding", "not now")).err).toContain("Only the conversation that leads sets a direction aside.")
    expect((await roguescientist("lead", "aside", "Exact window encoding")).exit).toBe(2)
    expect((await roguescientist("lead", "aside", "tea leaves", "no")).exit).toBe(1)
    const aside = await roguescientist("lead", "aside", "Exact window encoding", "no exact solver is installed here")
    expect(aside.out.trim()).toBe("Exact window encoding (integer programming): named by 1 mind · set aside: no exact solver is installed here")
    expect(JSON.parse((await roguescientist("lead", "--json")).out).directions[1].aside.why).toBe("no exact solver is installed here")
    // the one that leads looked at one itself: said with what it showed, by the one that leads only, and it is an answer
    expect((await roguescientist("p1", "done", "Jamming under slow compression", "tried")).err).toContain("Only the conversation that leads answers a direction.")
    expect((await roguescientist("lead", "done", "Jamming under slow compression")).exit).toBe(2)
    const done = await roguescientist("lead", "done", "Jamming under slow compression", "ran it on 200 packings: no denser one")
    expect(done.out.trim()).toBe("Jamming under slow compression (granular physics): named by 2 minds · looked at by the one that leads: ran it on 200 packings: no denser one")
    expect((await roguescientist("lead")).out).toContain("2 directions named by minds from outside: 0 taken by a path, 1 looked at by the one that leads, 1 set aside, 0 with no answer yet.")
  })
})
