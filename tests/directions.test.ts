import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { BY_LEAD, DIRECTION_FORM, directionBy, directionRow, directionsHead, directionsIn, directionsMissing, directionsOf, directionsText, findDirection, openDirections, sameDirection, standingMissing, type Named } from "../src/board/directions"
import { landedSaid, lineOwn, linesOf, linesText, ownOf, spreadOf, spreadSaid, type LinePath } from "../src/board/lines"
import { parseDelegates } from "../src/core/handoff"
import { foundFor, freshTask, lastThought } from "../src/collab/second"
import { addReport, foundOf, foundText, pathTimeKey, pathsNow, type PathNow } from "../src/collab/reports"
import { ENDED } from "../src/board/goal"
import { readScoreFile } from "../src/board/judge"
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
        expect(found).toMatch(/\n\d+ more were left out here for room\.$/)
        for (const has of ["BRIEF_PROBLEM", "MEASURE_TEXT", "REJECTED_OPTION", DIRECTION_FORM]) expect(text).toContain(has)
      }
      // the short question is the short one, and its room for the ideas is what is left
      expect(short.length).toBeLessThan(long.length)
      expect(foundText(foundFor(lab, lead), 1600, "lead")).toMatch(/more are left out here for room: roguescientist paths and roguescientist path NAME all give every report whole\.$/)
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
    expect(tight).toMatch(/\n\d+ more were left out here for room\.$/)
    // only the same record twice is said once: the same words with another status are two
    expect(foundOf({ since: 0, paths: [], brief: briefWith([{ text: claim, status: "refuted", evidence: "g" }, { text: claim, status: "refuted", evidence: "g" }, { text: claim, status: "observed", evidence: "g" }], []) })).toHaveLength(2)
  })
  test("a heading on a line of its own is no report: what follows it is", () => {
    const found = foundOf({ since: 0, paths: [path("a", "## Findings\n\nA improves."), path("b", "**Report from path b (seventh round, final)**\n\nB fails."), path("c", "# Findings")] })
    expect(found.map(f => f.text)).toEqual(["A improves.", "B fails."])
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
  const open = directionsOf([named("Jamming under slow compression", "a", 1), named("Exact window encoding", "b", 2)], [])
  test("nothing is held back when every row has an answer, or no path joins the most worked line", () => {
    expect(directionsMissing([], ["tile-d"], "tile-c and 2 before it: 100 attempts")).toBe("")
    expect(directionsMissing(open, [], "tile-c and 2 before it: 100 attempts")).toBe("")
  })
  test("what is missing names the rows, the path and the line, and how a row is answered", () => {
    const said = directionsMissing(open, ["tile-d"], "tile-c and 2 before it: 100 attempts, 91% of all")
    expect(said).toContain("the 2 directions minds from outside named")
    expect(said).toContain("Jamming under slow compression; Exact window encoding")
    expect(said).toContain('"tile-d" joins the line of work with the most attempts (tile-c and 2 before it: 100 attempts, 91% of all)')
    expect(said).toContain('from="NAME"')
    expect(said).toContain('roguescientist directions aside NAME "why"')
  })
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
import { addOwn, directionsFor, directionsSaid, heldForDirections, namedFor, setAside, standing } from "../src/collab/directions"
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
  test("while the best stands still, a path that joins the most worked line is not started, whatever the directions say", () => {
    const { store, path } = record()
    try {
      const more = { path: "kick-b", task: KICK + " for the counts whose gap is widest", compute: "local:1" }
      // every direction has its answer: nothing of them holds the request back
      path("p3", "shake", "Shake a loose packing down while the box shrinks", "Jamming under slow compression")
      setAside(store, "lead", "window encoding", "no exact solver is installed here", 9)
      expect(heldForDirections(store, "lead", project, [more])).toEqual([])
      // a goal is kept, and the best of the file (21.97, row 3) has attempts after it that were no better
      kept.set("lead", { since: 0, until: Infinity, asked: 0, still: 0 } as unknown as Kept)
      appendFileSync(join(project, "roguescientist-score.jsonl"), [4, 5].map(i => JSON.stringify({ time: 1_800_000_000 + i * 60, score: 21.99, path: "kick-a", note: `kick ${i}: tried` })).join("\n") + "\n")
      // nothing was said of a plateau yet: nothing is held
      expect(standing(store, "lead", project)).toBeUndefined()
      expect(heldForDirections(store, "lead", project, [more])).toEqual([])
      // the plateau was said of this best: the request is not started, and what comes back says the record
      store.set("stood:said:lead", { best: 21.97, ms: 3_600_000, at: 1 })
      expect(standing(store, "lead", project)).toMatchObject({ best: "21.97", tries: 2, moved: false })
      const held = heldForDirections(store, "lead", project, [more])
      expect(held).toHaveLength(1)
      expect(held[0]).toStartWith("a real gain of the best score, or a task of another line of work: the best score, 21.97, has stood since ")
      expect(held[0]).toContain(', after 2 attempts, and "kick-b" joins the line of work with the most attempts (kick-a, alone so far: 5 attempts, 100% of all')
      expect(held[0]).toEndWith('While the best stands there, a path that joins that line is not started, also where it takes up a direction you added yourself; a path that takes up a direction a mind from outside named, with from="NAME", is')
      expect(held[0]).not.toContain("—")
      // a path of another line starts, and so does one that takes a direction up
      expect(heldForDirections(store, "lead", project, [{ path: "read", task: "Read the published records and list which counts have a known optimal construction" }])).toEqual([])
      expect(heldForDirections(store, "lead", project, [{ path: "shake-2", task: KICK + " from a loose random packing", from: "jamming under slow compression" }])).toEqual([])
      // a real gain ends it: the mark that was said is no longer where the best stands
      appendFileSync(join(project, "roguescientist-score.jsonl"), JSON.stringify({ time: 1_800_000_900, score: 21.5, path: "kick-a", note: "kick 6: found one" }) + "\n")
      expect(standing(store, "lead", project)).toBeUndefined()
      expect(heldForDirections(store, "lead", project, [more])).toEqual([])
    } finally { kept.delete("lead"); store.close() }
  })
  test("the same while the best is slow by its pace: held from when that was said until the pace is back", () => {
    // A live run (a competition, 2026-12-12): the best gained 4,244 in 180 steps over ten hours and forty minutes,
    // each step a "new best", and every hundredth of the way began the count of a standstill anew. Nothing was held.
    const { store, path } = record()
    try {
      const more = { path: "kick-b", task: KICK + " for the counts whose gap is widest", compute: "local:1" }
      // every direction has its answer: nothing of them holds the request back
      path("p3", "shake", "Shake a loose packing down while the box shrinks", "Jamming under slow compression")
      setAside(store, "lead", "window encoding", "no exact solver is installed here", 9)
      const m = 60_000, since = Date.now() - 185 * m
      // the file of that record is put aside: a first hour from 1,000 to 210, then one point every ten minutes, with 100 known of others
      const rows: Array<[number, number]> = [[0, 1000], [10, 400], [20, 300], [30, 250], [40, 220], [50, 210], ...Array.from({ length: 13 }, (_, i): [number, number] => [60 + i * 10, 209 - i])]
      writeFileSync(join(project, "roguescientist-score.jsonl"), rows.map(([min, score], i) => JSON.stringify({ time: new Date(since + min * m).toISOString(), score, path: "kick-a", ...(i ? {} : { goal: "min" }) })).join("\n") + "\n")
      kept.set("lead", { since, until: Infinity, asked: 0, still: 0, known: 100 } as unknown as Kept)
      // the slow stretch stands, and nothing was said of it yet: nothing is held
      expect(standing(store, "lead", project)).toBeUndefined()
      expect(heldForDirections(store, "lead", project, [more])).toEqual([])
      // said: a path that joins the most worked line is not started, and what comes back names the pace
      store.set("stood:said:lead", { best: 197, slow: Date.now(), ms: 2 * 155 * m, at: Date.now() })
      expect(standing(store, "lead", project)).toMatchObject({ best: "197", tries: 15, moved: true, slow: true })
      const held = heldForDirections(store, "lead", project, [more])
      expect(held).toHaveLength(1)
      expect(held[0]).toStartWith("the pace of the best score back at what the way still to go needs (roguescientist goal says both), or a task of another line of work: the best score has been slow since ")
      expect(held[0]).toContain(' and is 197, after 15 attempts, and "kick-b" joins the line of work with the most attempts (kick-a')
      expect(held[0]).not.toMatch(/[\u2013\u2014]/)
      expect(heldForDirections(store, "lead", project, [{ path: "read", task: "Read the published records and list which counts have a known optimal construction" }])).toEqual([])
      // A direction the one that leads adds itself is no way past it (a live run, 2026-12-12: four of its own, each
      // taken up the same minute, all four in the most worked line). One a mind from outside named still is.
      expect(addOwn(store, "lead", "Kick carried on", "the same kick, for the counts whose gap is widest")?.row.by).toEqual(["the one that leads"])
      const own = heldForDirections(store, "lead", project, [{ ...more, from: "Kick carried on" }])
      expect(own).toHaveLength(1)
      expect(own[0]).toContain('"kick-b" joins the line of work with the most attempts (kick-a')
      expect(own[0]).toEndWith('a path that joins that line is not started, also where it takes up a direction you added yourself; a path that takes up a direction a mind from outside named, with from="NAME", is')
      expect(own[0]).not.toMatch(/[\u2013\u2014]/)
      expect(heldForDirections(store, "lead", project, [{ ...more, from: "Exact window encoding" }])).toEqual([])
      // of its own and of another line of work: started
      expect(addOwn(store, "lead", "Published records read", "list which counts have a known optimal construction")).toBeDefined()
      expect(heldForDirections(store, "lead", project, [{ path: "read", from: "Published records read", task: "Read the published records and list which counts have a known optimal construction" }])).toEqual([])
      // both have their answer again, so that what follows is held by the best alone
      setAside(store, "lead", "Kick carried on", "held while the best is slow", 10); setAside(store, "lead", "Published records read", "not started here", 11)
      // one more point does not end it, and a step that brings the stretch back to the pace does
      appendFileSync(join(project, "roguescientist-score.jsonl"), JSON.stringify({ time: new Date().toISOString(), score: 196, path: "kick-a" }) + "\n")
      expect(standing(store, "lead", project)).toMatchObject({ best: "196", slow: true })
      appendFileSync(join(project, "roguescientist-score.jsonl"), JSON.stringify({ time: new Date().toISOString(), score: 150, path: "kick-a" }) + "\n")
      expect(standing(store, "lead", project)).toBeUndefined()
      expect(heldForDirections(store, "lead", project, [more])).toEqual([])
      // a standstill said by the measure of before is not one of the pace, and the other way round
      store.set("stood:said:lead", { best: 150, ms: 3_600_000, at: 1 })
      expect(standing(store, "lead", project)).toBeUndefined()
    } finally { kept.delete("lead"); store.close() }
  })
  test("how alike two tasks are, with every word of each counted", () => {
    const { distances } = require("../src/board/lines") as typeof import("../src/board/lines")
    const tasks = [KICK + " for the counts near a square number", "Prove a lower bound for the side of the box by a counting argument on the perimeter", "Shake a loose packing down while the box shrinks", "Read the published records and list which counts have a known optimal construction"]
    // for the picture a word only one task has is left out, and two tasks that share one word no third has are one text
    expect(distances(tasks)[0]![3]).toBe(0)
    // for holding work back every word counts: one word in common of a dozen is far apart
    expect(distances(tasks, true)[0]![3]).toBeGreaterThan(0.9)
    expect(distances([...tasks, KICK + " for the counts whose gap is widest"], true)[0]![4]).toBeLessThan(0.5)
  })
  test("what a request is told of a best that stands, in each of its two forms", () => {
    expect(standingMissing(undefined, ["a"], "x")).toBe(""); expect(standingMissing({ best: "1", since: "10:00", tries: 3, moved: false }, [], "x")).toBe("")
    expect(standingMissing({ best: "0.8427095", since: "21:14", tries: 1089, moved: true }, ["astra-independent", "sol-next"], "boosted trees: 141 attempts, 47% of all")).toBe('a real gain of the best score, or a task of another line of work: the best score has hardly moved since 21:14 and is 0.8427095, after 1,089 attempts, and "astra-independent", "sol-next" join the line of work with the most attempts (boosted trees: 141 attempts, 47% of all). While the best stands there, a path that joins that line is not started, also where it takes up a direction you added yourself; a path that takes up a direction a mind from outside named, with from="NAME", is')
  })
  test("only an answer that was given whole names anything, and one direction of two minds is one row", () => {
    const { store } = record()
    try {
      expect(namedFor(store, "lead").map(n => n.by)).toEqual(["fresh-mind-claude", "fresh-mind-grok", "fresh-mind-grok"])
      expect(directionsFor(store, "lead").map(r => [r.name, r.by.length, r.taken.length])).toEqual([["Jamming under slow compression", 2, 0], ["Exact window encoding", 1, 0]])
      expect(directionsSaid(store, "lead")).toBe('What they named is kept as rows (roguescientist directions), each under the name of the direction and not of who named it. 2 directions named by minds from outside: 0 taken by a path, 0 set aside, 2 with no answer yet. With no answer: "Jamming under slow compression"; "Exact window encoding".')
    } finally { store.close() }
  })
  test("a path that joins the most worked line is held back until every row has an answer, and another kind of path is not", () => {
    const { store, path } = record()
    try {
      const more = { path: "kick-b", task: KICK + " for the counts whose gap is widest", compute: "local:1" }
      const held = heldForDirections(store, "lead", project, [more])
      expect(held).toHaveLength(1)
      expect(held[0]).toContain('"kick-b" joins the line of work with the most attempts (kick-a, alone so far: 3 attempts, 100% of all')
      expect(held[0]).toContain("Jamming under slow compression; Exact window encoding")
      // work of another kind is not held back, and neither is a path that takes a direction up
      expect(heldForDirections(store, "lead", project, [{ path: "read", task: "Read the published records and list which counts have a known optimal construction" }])).toEqual([])
      expect(heldForDirections(store, "lead", project, [{ path: "shake", task: KICK + " from a loose random packing", from: "jamming under slow compression" }])).toEqual([])
      // a request answers a row itself, and what it leaves open still holds its other path back
      expect(heldForDirections(store, "lead", project, [more, { path: "shake", task: "Shake a loose packing down", from: "Jamming under slow compression" }])[0]).toContain("the direction minds from outside named that no path has taken up and none has set aside (Exact window encoding)")
      // a direction nobody named is said
      expect(heldForDirections(store, "lead", project, [{ path: "x", task: "anything", from: "quantum annealing" }])[0]).toBe('the name of a direction in from="...": "quantum annealing" names no row. A row has the name of the direction, not of who named it: "Jamming under slow compression"; "Exact window encoding" (roguescientist directions)')
      // the name of who named it is no name of a row: what a lead wrote in a live run
      expect(heldForDirections(store, "lead", project, [{ path: "x", task: "anything", from: "fresh-mind-claude" }, { path: "y", task: "another", from: "Grok" }])[0]).toStartWith('the name of a direction in from="...": "fresh-mind-claude", "Grok" name no row.')
      // once one is taken up by a path that started and the other set aside, nothing is held
      path("p3", "shake", "Shake a loose packing down while the box shrinks", "Jamming under slow compression")
      expect(setAside(store, "lead", "window encoding", "no exact solver is installed here", 9)?.aside).toEqual({ why: "no exact solver is installed here", at: 9 })
      expect(setAside(store, "lead", "nothing like it", "x")).toBeUndefined()
      expect(directionsFor(store, "lead").map(r => [r.name, r.taken, r.aside?.why])).toEqual([["Jamming under slow compression", ["shake"], undefined], ["Exact window encoding", [], "no exact solver is installed here"]])
      expect(heldForDirections(store, "lead", project, [more])).toEqual([])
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
