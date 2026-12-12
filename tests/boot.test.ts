import { afterAll, describe, expect, test } from "bun:test"
import { KNOWN_OF_THE_LEAD } from "../src/collab/drawbacks"
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { boot, judgeHint } from "../src/boot"
import { setJudge } from "../src/board/judge"
import { LEDGER_FILE, provenanceOf, resultsDir } from "../src/board/provenance"
import { tildify } from "../src/store/paths"
import { loadConfig, type SaveResult } from "../src/config/config"
import { patternWorkflow } from "../src/collab/runner"
import { Emitter } from "../src/providers/emitter"
import { simProvider } from "../src/providers/sim"
import { BLOCKS_HINT, LAB_HINT, REPLY_HINT } from "../src/ui/kit/blocks"
import { tempDir, until } from "./helpers"

// boot reads its home from the environment: each test gets a throwaway one, with the scripted agent only and no look
// at other applications' history, so nothing here can reach a real agent or a real home
const NAMES = ["ROGUESCIENTIST_HOME", "ROGUESCIENTIST_PROVIDERS", "ROGUESCIENTIST_DISCOVERY", "ROGUESCIENTIST_SIM_SPEED", "ROGUESCIENTIST_SCORE_WATCH_MS", "ROGUESCIENTIST_BOARD_FEEDBACK", "ROGUESCIENTIST_SIM_STANDINS"] as const
const before = NAMES.map(name => process.env[name])
afterAll(() => { NAMES.forEach((name, i) => { if (before[i] === undefined) delete process.env[name]; else process.env[name] = before[i] }) })

function start(file?: string, ui = false) {
  const home = tempDir("roguescientist-boot-")
  Object.assign(process.env, { ROGUESCIENTIST_HOME: home, ROGUESCIENTIST_PROVIDERS: "sim", ROGUESCIENTIST_DISCOVERY: "off", ROGUESCIENTIST_SIM_SPEED: "50" })
  if (file !== undefined) writeFileSync(join(home, "config.yaml"), file)
  const core = boot({ cwd: tempDir(), ui })
  return { ...core, path: join(home, "config.yaml"), refusals: () => core.store.events({ type: "config.not-saved" }).map(e => e.summary) }
}
const outcome = (r: SaveResult) => (r.saved ? "saved" : r.reason)

test("a queued prompt does not hide a score claim in the turn that just ended", async () => {
  const core = start(undefined, true), cwd = core.workspace.tab.cwd
  let finishFirst: (() => void) | undefined
  try {
    writeFileSync(join(cwd, "roguescientist-score.jsonl"), '{"score":2.3456,"goal":"min"}\n')
    core.lab.setProviders([{
      ...simProvider,
      open() {
        const events = new Emitter()
        return {
          subscribe: events.subscribe,
          async send(prompt) {
            events.emit({ type: "turn-start" })
            if (prompt === "report the score") {
              finishFirst = () => {
                events.emit({ type: "text", id: "score-claim", text: "The best is 2.1234." })
                events.emit({ type: "turn-end", reason: "completed" })
              }
            } else queueMicrotask(() => events.emit({ type: "turn-end", reason: "completed" }))
          },
          async respondPermission() {},
          async cancel() { events.emit({ type: "turn-end", reason: "cancelled" }) },
          async close() { events.emit({ type: "closed" }) },
        }
      },
    }])
    const s = core.lab.createSession({ target: { provider: "sim" }, cwd })
    await core.lab.send(s.record.id, "report the score")
    await core.lab.send(s.record.id, "follow up")
    expect(s.backlog).toHaveLength(1)
    expect(finishFirst).toBeDefined()
    finishFirst!()
    expect(s.items.some(i => i.kind === "notice" && i.text.includes("2.1234, better than every attempt"))).toBe(true)
  } finally { await core.shutdown(); core.store.close() }
})

describe("changing a setting in the running program", () => {
  test("a saved change is applied, and says where a hand-written file was kept", () => {
    const core = start("# mine\ntheme: nord\n")
    const first = core.configure(raw => { raw.theme = "gruvbox" })
    expect(core.lab.config.theme).toBe("gruvbox"); expect(loadConfig(core.path).config.theme).toBe("gruvbox"); expect(readFileSync(`${core.path}.bak`, "utf8")).toBe("# mine\ntheme: nord\n")
    expect(first).toEqual({ saved: true, backup: `${core.path}.bak` })
    expect(core.configure(raw => { raw.mascot = false })).toEqual({ saved: true }); expect(core.lab.config.mascot).toBe(false); expect(core.refusals()).toEqual([])
    core.store.close()
  })
  test("with an old error in the file, a change is saved and is still in effect after the next change", () => {
    const core = start("theme: 42\n")
    const first = core.configure(raw => { raw.permission_mode = "read-only" }), second = core.configure(raw => { raw.startup = "restore" })
    expect(core.lab.config).toMatchObject({ permission_mode: "read-only", startup: "restore" }); expect(loadConfig(core.path).config).toMatchObject({ permission_mode: "read-only", startup: "restore" })
    expect(first).toEqual({ saved: true, backup: `${core.path}.bak` }); expect(second).toEqual({ saved: true })
    core.store.close()
  })
  test("a change that was not saved is not applied either: what is in effect stays what the file says, and the reason is returned and logged", () => {
    const core = start("theme: nord\n")
    // one good setting and one bad one in the same change: neither may take effect
    const mixed = core.configure(raw => { raw.theme = "gruvbox"; raw.startup = "maybe" })
    expect(core.lab.config.theme).toBe("nord"); expect(core.lab.loaded.issues).toEqual([]); expect(readFileSync(core.path, "utf8")).toBe("theme: nord\n")
    expect(mixed).toEqual({ saved: false, reason: 'Not saved: startup: "startup" must be new or restore.' })
    // the file breaks while the program runs: the next change is refused, the file is left alone and nothing in effect moves
    const broken = "theme: gruvbox\npermission_mode: [unclosed\n"
    writeFileSync(core.path, broken)
    const refused = core.configure(raw => { raw.mascot = false })
    expect(readFileSync(core.path, "utf8")).toBe(broken); expect(core.lab.config.mascot).toBe(true); expect(core.lab.config.theme).toBe("nord")
    expect(outcome(refused)).toMatch(/^Not saved: config\.yaml has a syntax error/)
    expect(core.refusals().sort()).toEqual([outcome(mixed), outcome(refused)].sort())
    core.store.close()
  })
  test("an edit that throws, or a log that cannot be written, still comes back as not saved with a reason", () => {
    const core = start()
    expect(core.configure(() => { throw new Error("boom") })).toEqual({ saved: false, reason: "Not saved: boom" })
    expect(core.lab.config.mascot).toBe(true); expect(loadConfig(core.path).exists).toBe(false)
    writeFileSync(core.path, "theme: [unclosed\n")
    core.store.close()
    expect(core.configure(raw => { raw.mascot = false }).saved).toBe(false); expect(readFileSync(core.path, "utf8")).toBe("theme: [unclosed\n")
  })
})

describe("the panes of a collaboration run", () => {
  test("a run started again from its own view shows its agents in the panes of the run before, and adds none", async () => {
    const core = start(undefined, true), ws = core.workspace, cwd = ws.tab.cwd
    ws.bounds = { x: 0, y: 0, w: 160, h: 44 }
    const def = { name: "Implement, then review", workflow: patternWorkflow("review", ["implementer", "reviewer"]), agents: { implementer: { runtime: "sim" }, reviewer: { runtime: "sim" } } }
    const ended = (id: string) => until(() => core.collab.get(id)!.status !== "running", 20_000)
    /** What each pane of the run's tab shows: the activity view, or which role of which run. */
    const shown = () => ws.allPanes(ws.tab).map(p => (p.content.type === "session" ? (() => { const r = core.lab.session(p.content.sessionId)!.record; return `${r.role} of ${r.runId}` })() : p.content.type === "activity" ? `activity of ${p.content.runId}` : p.content.type))

    // as the collaboration form starts one: the run, then a tab with its activity view
    const first = core.collab.start(def, "add a retry to the cache client", cwd)
    ws.newTab(cwd, "collab", { type: "activity", runId: first.id })
    await ended(first.id)
    expect(core.collab.get(first.id)!.status).toBe("completed")
    expect(shown()).toEqual([`activity of ${first.id}`, `implementer of ${first.id}`, `reviewer of ${first.id}`])
    const ids = ws.allPanes(ws.tab).map(p => p.id)

    // as the activity view does on "run again": the same work as a new run, and the view goes over to it
    const second = core.collab.retry(first.id)!
    ws.setContent(ids[0]!, { type: "activity", runId: second.id })
    await ended(second.id)
    expect(core.collab.get(second.id)!.status).toBe("completed")
    expect(shown()).toEqual([`activity of ${second.id}`, `implementer of ${second.id}`, `reviewer of ${second.id}`])
    expect(ws.allPanes(ws.tab).map(p => p.id)).toEqual(ids) // the very same panes, where they were
    // the conversations of the first run are not in a pane any more, and are still there
    for (const id of Object.values(core.collab.get(first.id)!.sessions)) { expect(ws.locate(id)).toBeUndefined(); expect(core.lab.session(id)).toBeDefined() }

    // a pane is taken over by its own role only: with the implementer's pane closed, the reviewer's still goes to the reviewer
    ws.closePane(ids[1]!)
    const third = core.collab.retry(second.id)!
    ws.setContent(ids[0]!, { type: "activity", runId: third.id })
    await ended(third.id)
    const reviewer = ws.allPanes(ws.tab).find(p => p.id === ids[2])!
    expect(reviewer.content.type === "session" && core.lab.session(reviewer.content.sessionId)!.record).toMatchObject({ role: "reviewer", runId: third.id })
    expect(shown().slice().sort()).toEqual([`activity of ${third.id}`, `implementer of ${third.id}`, `reviewer of ${third.id}`])
    await core.shutdown(); core.store.close()
  })

  test("a pane that shows a role of a run still in progress is not taken over by another run", async () => {
    const core = start(undefined, true), ws = core.workspace, cwd = ws.tab.cwd
    ws.bounds = { x: 0, y: 0, w: 200, h: 50 }
    const slow = { name: "Independent", workflow: patternWorkflow("independent", ["first", "second"]), agents: { first: { runtime: "sim" }, second: { runtime: "sim" } } }
    const running = core.collab.start(slow, "slow task please", cwd)
    ws.newTab(cwd, "collab", { type: "activity", runId: running.id })
    await until(() => Object.keys(core.collab.get(running.id)!.sessions).length === 2)
    const before = ws.allPanes(ws.tab).length
    expect(before).toBe(3)
    // a second run of the same roles, shown in the same tab while the first still works
    const other = core.collab.start(slow, "summarize the module", cwd)
    ws.split("down", { type: "activity", runId: other.id })
    await until(() => core.collab.get(other.id)!.status !== "running", 20_000)
    const roles = ws.allPanes(ws.tab).flatMap(p => (p.content.type === "session" ? [core.lab.session(p.content.sessionId)!.record.runId] : []))
    expect(roles.filter(r => r === running.id).length).toBe(2) // both panes of the run in progress still show it
    expect(roles.filter(r => r === other.id).length).toBe(2)
    await core.collab.cancel(running.id)
    await core.shutdown(); core.store.close()
  })
})

describe("what an agent is told about content Rogue Scientist can draw", () => {
  test("an open Rogue Scientist writes that it is open, and the time it was closed is kept with the home", async () => {
    const first = start(undefined, true), t = Date.now(), min = 60_000
    expect(first.store.get<number>("alive", 0)).toBeGreaterThan(t - 5_000)
    expect(first.store.get<unknown[]>("away", [])).toEqual([])
    await first.shutdown()
    // it was closed 47 minutes ago, and is opened again on the same home
    first.store.set("alive", t - 47 * min); first.store.close()
    const again = boot({ cwd: tempDir(), ui: true })
    try {
      const away = again.store.get<Array<{ from: number; to: number }>>("away", [])
      expect(away).toHaveLength(1)
      expect(away[0]!.from).toBe(t - 47 * min)
      expect(away[0]!.to - away[0]!.from).toBeGreaterThanOrEqual(47 * min); expect(away[0]!.to - away[0]!.from).toBeLessThan(48 * min)
      expect(again.store.get<number>("alive", 0)).toBeGreaterThanOrEqual(t)
    } finally { await again.shutdown(); again.store.close() }
  })
  test("a directory last worked in as a study opens in Laboratory mode, another directory in the mode the config names", async () => {
    const home = tempDir("roguescientist-boot-"), cwd = tempDir(), other = tempDir()
    Object.assign(process.env, { ROGUESCIENTIST_HOME: home, ROGUESCIENTIST_PROVIDERS: "sim", ROGUESCIENTIST_DISCOVERY: "off", ROGUESCIENTIST_SIM_SPEED: "50" })
    const first = boot({ cwd, ui: true })
    expect(first.workspace.spaceOf()).toBe("general")
    const s = first.lab.createSession({ target: { provider: "sim" }, cwd, space: "laboratory" })
    await first.lab.send(s.record.id, "hello"); await until(() => first.lab.session(s.record.id)!.record.status === "idle", 4000)
    await first.shutdown(); first.store.close()
    const again = boot({ cwd, ui: true })
    expect(again.workspace.spaceOf()).toBe("laboratory"); expect(again.workspace.defaultSpace).toBe("general") // a tab made after it is as the config says
    await again.shutdown(); again.store.close()
    const elsewhere = boot({ cwd: other, ui: true })
    expect(elsewhere.workspace.spaceOf()).toBe("general")
    await elsewhere.shutdown(); elsewhere.store.close()
  }, 20_000)
  test("a conversation that changes mode is told with the next message, once; a change undone before any message is not told at all", async () => {
    const core = start(undefined, true), cwd = core.workspace.tab.cwd
    const s = core.lab.createSession({ target: { provider: "sim" }, cwd })
    const id = s.record.id
    const notices = () => core.lab.session(id)!.items.flatMap(i => (i.kind === "notice" ? [i.text] : []))
    // before the agent has started there is nothing to tell: it is told how to work when it starts
    core.lab.setSpace(id, "laboratory", () => "now laboratory"); expect(notices()).toEqual([]); expect(s.record.space).toBe("laboratory")
    core.lab.setSpace(id, "general", () => "now general"); expect(s.record.space).toBeUndefined()
    await core.lab.send(id, "hello"); await until(() => core.lab.session(id)!.record.status === "idle", 4000)
    core.lab.setSpace(id, "laboratory", () => "now laboratory")
    expect(notices().at(-1)).toBe("Laboratory mode from here on. Simulated agent is told with your next message."); expect(s.preface).toBe("now laboratory")
    // back before a message went: nothing waits to be told
    core.lab.setSpace(id, "general", () => "now general")
    expect(notices().at(-1)).toBe("General mode again. Simulated agent was not told of the change, so there is nothing to tell it."); expect(s.preface).toBeUndefined()
    // a change that stands goes with the next message of the person, and with that one only
    core.lab.setSpace(id, "laboratory", () => "now laboratory")
    await core.lab.send(id, "go on"); await until(() => core.lab.session(id)!.record.status === "idle", 4000)
    expect(s.preface).toBeUndefined(); expect(core.lab.session(id)!.items.filter(i => i.kind === "user").map(i => i.text)).toEqual(["hello", "go on"]) // what the person wrote is shown as they wrote it
    await core.shutdown(); core.store.close()
  }, 20_000)
  test("in the interface an agent talking with a person is told, after anything else it is told; a helper, a workflow step and a headless run are not", async () => {
    const core = start(undefined, true), cwd = core.workspace.tab.cwd
    const own = core.lab.createSession({ target: { provider: "sim" }, cwd, space: "laboratory" })
    const helper = core.lab.createSession({ target: { provider: "sim" }, cwd, parentId: own.record.id })
    const step = core.lab.createSession({ target: { provider: "sim" }, cwd, runId: "run-1", role: "reviewer" })
    const told = core.lab.instructionsFor!(own)!
    // In Laboratory mode: what can be drawn, where the agent can look at what was drawn for it, and after that how work that is followed is shown
    expect(told).toContain(BLOCKS_HINT); expect(told).toContain("whenever you want to check that a chart shows what you mean it to.\n\n" + LAB_HINT); expect(told).toContain('"type":"plot"'); expect(told).toContain("never invent a figure")
    expect(told).toContain('"type":"brief"'); expect(told).toContain("never call it a leaderboard score"); expect(told).toContain("Do not change the program that judges the work")
    // and what is known of models at research, as a fact about itself and with nothing of what to try
    expect(told).toContain(KNOWN_OF_THE_LEAD); expect(KNOWN_OF_THE_LEAD).toContain("countering it is yours"); expect(KNOWN_OF_THE_LEAD).not.toMatch(/\byou (?:should|must|have to)\b|\u2014/i)
    // In General mode: the forms a reply can hold, and nothing of boards, score files or briefs
    const general = core.lab.createSession({ target: { provider: "sim" }, cwd })
    const plainly = core.lab.instructionsFor!(general)!
    expect(plainly).toEndWith(REPLY_HINT); expect(plainly).toContain('"type":"table"'); expect(plainly).toContain("never invent a figure")
    expect(plainly).not.toContain("Known of models at research"); expect(core.lab.instructionsFor!(helper) ?? "").not.toContain("Known of models at research")
    expect(plainly).not.toContain('"type":"board"'); expect(plainly).not.toContain("roguescientist-score.jsonl"); expect(plainly).not.toContain('"type":"brief"')
    // a helper works in the mode of the conversation that asked for it
    expect(core.lab.spaceOf(helper)).toBe("laboratory"); expect(core.lab.spaceOf(general)).toBe("general")
    // a helper is told how to bring in a helper of its own, and nothing about what Rogue Scientist draws
    expect(core.lab.instructionsFor!(helper) ?? "").not.toContain('"type"'); expect(core.lab.instructionsFor!(helper) ?? "").not.toContain("roguescientist-score.jsonl"); expect(core.lab.instructionsFor!(step) ?? "").not.toContain('"type"')
    await core.shutdown(); core.store.close()
    const headless = start()
    const plain = headless.lab.createSession({ target: { provider: "sim" }, cwd: tempDir() })
    expect(headless.lab.instructionsFor?.(plain) ?? "").not.toContain('"type"')
    await headless.shutdown(); headless.store.close()
  })
  test("what an agent is told about earlier work is shown to the person too, once, and the judge is named with the fields it takes", async () => {
    const core = start(undefined, true), cwd = core.workspace.tab.cwd
    writeFileSync(join(cwd, "roguescientist-score.jsonl"), ['{"score":2.4,"goal":"min","note":"baseline"}', '{"score":2.2,"note":"lr 3e-4","model":"m1.pt"}'].join("\n") + "\n")
    expect(setJudge(cwd, "python3 judge.py {model} --seed {seed}")).toBeUndefined()
    const own = core.lab.createSession({ target: { provider: "sim" }, cwd, space: "laboratory" })
    const told = core.lab.instructionsFor!(own)!
    expect(told).toContain("What was tried in this directory before")
    expect(told).toContain(`is measured again with python3 judge.py {model} --seed {seed}`); expect(told).toContain('The command takes "model", "seed" from the row')
    await Promise.resolve()
    const notes = () => core.lab.session(own.record.id)!.items.filter(i => i.kind === "notice").map(i => (i as { text: string }).text)
    expect(notes()).toEqual([expect.stringMatching(/^Simulated agent was told what was tried here before: roguescientist-score\.jsonl, last written .*: 2 attempts, lower is better\. The best is 2\.2\. The whole of it is in the activity log\.$/)])
    const logged = core.store.events({ type: "instructions.history" })
    expect(logged).toHaveLength(1); expect(JSON.stringify(logged[0]!.data)).toContain("What was tried in this directory before")
    // told the same again (a new connection), it is not said again
    core.lab.instructionsFor!(own); await Promise.resolve()
    expect(notes()).toHaveLength(1)
    // a sub agent of it is told what was tried too, when it starts: the attempts of the one that leads and of the paths before it
    const path = core.lab.createSession({ target: { provider: "sim" }, cwd, parentId: own.record.id, role: "helper" })
    const toldPath = core.lab.instructionsFor!(path)!
    expect(toldPath).toContain("What was tried in this directory before"); expect(toldPath).toContain("2 attempts, lower is better. The best is 2.2")
    expect(judgeHint(tempDir())).toBeUndefined()
    await core.shutdown(); core.store.close()
  })
})

// The person, 2026-12-09, of asking other models before the first paths and not only at a plateau: all three were to be built
describe("before the first research paths", () => {
  test("the minds are asked once a brief is on the Board, a request for paths waits for them, and their answers come together", async () => {
    process.env.ROGUESCIENTIST_SIM_STANDINS = "1"
    const core = start(undefined, true), cwd = core.workspace.tab.cwd
    delete process.env.ROGUESCIENTIST_SIM_STANDINS
    await core.lab.refreshProviders()
    const lead = core.lab.createSession({ target: { provider: "codex" }, cwd, space: "laboratory" }), id = lead.record.id
    const idle = () => core.lab.session(id)!.record.status !== "working"
    const texts = (kind: string) => core.lab.session(id)!.items.filter(i => i.kind === kind).map(i => (i as { text: string }).text)
    void core.lab.send(id, "say hello to the squares")
    await until(() => idle() && texts("assistant").length > 0, 6000)
    // no brief yet: nobody is asked
    expect(core.store.get(`start:asked:${id}`, null)).toBeNull()
    const brief = { type: "brief", problem: "Pack n unit squares into the smallest square", measure: "the side of the box, lower is better", data: [], approaches: [{ name: "annealing from the known layouts", state: "queued" }], rejected: [], findings: [], next: [] }
    core.lab.session(id)!.items.push({ id: "brief-1", kind: "assistant", ts: Date.now(), text: "The brief.\n\n```roguescientist\n" + JSON.stringify(brief) + "\n```\n" } as never)
    // the request for paths in the same reply finds the round begun, and waits for it
    void core.lab.send(id, 'delegate @claude#amber "search for a smaller packing"')
    await until(() => texts("notice").some(t => t.startsWith("Before the first research paths")), 8000)
    expect(texts("notice").find(t => t.startsWith("Before the first research paths"))).toContain("Rogue Scientist asked Sim Claude what an agent beginning on this problem would be least likely to take. It has seen the brief and nothing else, and only thinks")
    expect(core.store.get<{ at: number } | null>(`start:asked:${id}`, null)?.at).toBeGreaterThan(0)
    await until(() => texts("user").some(t => t.includes("the sub agents were not started")), 8000)
    expect(texts("user").find(t => t.includes("the sub agents were not started"))).toMatch(/the views from outside that Rogue Scientist asked for before the first paths \(they reach you together, by \d\d:\d\d at the latest\)/)
    await until(() => texts("user").some(t => t.startsWith("Before the first research paths, Rogue Scientist asked Sim Claude")), 8000)
    const told = texts("user").filter(t => t.startsWith("Before the first research paths, Rogue Scientist asked Sim Claude"))
    expect(told[0]).toContain("It has seen the problem as your brief has it and nothing else, and ran nothing: it only thought. What it says, as written and not checked by anyone:")
    // what it was asked: the problem of the brief, what the one that leads has in mind, and the view across fields
    const kid = core.store.sessions(100).find(r => r.parentId === id && r.title.startsWith("↳ fresh-mind"))!
    expect(kid.title).toBe("↳ fresh-mind · A view before the work begins")
    const asked = core.store.firstItems(kid.id, 4).map(i => ("text" in i ? i.text : "")).join("\n")
    expect(asked).toContain("Problem: Pack n unit squares into the smallest square"); expect(asked).toContain("- annealing from the known layouts")
    expect(asked).toContain("which other field has solved a problem of this shape")
    // asked once for a run: a later turn asks nobody again
    await until(idle, 8000)
    void core.lab.send(id, "say hello again")
    await until(() => idle() && texts("assistant").length > 2, 8000)
    expect(core.store.sessions(100).filter(r => r.parentId === id && r.title.startsWith("↳ fresh-mind")).length).toBe(1)
    await core.shutdown(); core.store.close()
  }, 40_000)
})

// The person, 2026-12-12, of a run in which the one that led started five paths before its first search of the web
// and 23 sub agents made none, asked where the survey was, and then said yes to building it
describe("the literature survey before the first research paths", () => {
  test("it starts once a brief is on the Board, a request for paths waits for it, and its report reaches the one that leads with what the record holds", async () => {
    const search = process.env.ROGUESCIENTIST_SEARCH
    process.env.ROGUESCIENTIST_SEARCH = "sim"; process.env.ROGUESCIENTIST_START_MINDS = "off"
    try {
      process.env.ROGUESCIENTIST_SIM_STANDINS = "1"
      const core = start(undefined, true), cwd = core.workspace.tab.cwd
      delete process.env.ROGUESCIENTIST_SIM_STANDINS
      await core.lab.refreshProviders()
      const lead = core.lab.createSession({ target: { provider: "codex" }, cwd, space: "laboratory" }), id = lead.record.id
      const idle = () => core.lab.session(id)!.record.status !== "working"
      const texts = (kind: string) => core.lab.session(id)!.items.filter(i => i.kind === kind).map(i => (i as { text: string }).text)
      const surveys = () => core.store.sessions(100).filter(r => r.parentId === id && r.title.startsWith("↳ prior-work"))
      void core.lab.send(id, "say hello to the squares")
      await until(() => idle() && texts("assistant").length > 0, 6000)
      // no brief yet: nothing is surveyed
      expect(surveys()).toEqual([]); expect(core.store.get(`survey:asked:${id}`, null)).toBeNull()
      // "slow" in the problem makes the simulated survey take a while, as a real one does
      const brief = { type: "brief", problem: "Pack n unit squares into the smallest square, by a slow search", measure: "the side of the box, lower is better", data: [], approaches: [], rejected: [], findings: [], next: [] }
      core.lab.session(id)!.items.push({ id: "brief-1", kind: "assistant", ts: Date.now(), text: "The brief.\n\n```roguescientist\n" + JSON.stringify(brief) + "\n```\n" } as never)
      void core.lab.send(id, 'delegate @claude#amber "search for a smaller packing"')
      await until(() => texts("notice").some(t => t.startsWith("Before the first research paths, Rogue Scientist started a literature survey")), 8000)
      expect(texts("notice").find(t => t.startsWith("Before the first research paths, Rogue Scientist started a literature survey"))).toBe("Before the first research paths, Rogue Scientist started a literature survey with Sim Codex (sim-1): it searches the web for what is published on this problem, reads the works and notes each in the project's record by its line of work. Research paths wait for it, 60 minutes at most. The Prior work tab shows it as it grows.")
      expect(surveys().map(r => r.title)).toEqual(["↳ prior-work · A literature survey"])
      // what it was asked: the problem as the brief has it, the three tools, and how a literature survey is done, from the skill
      const asked = core.store.firstItems(surveys()[0]!.id, 4).map(i => ("text" in i ? i.text : "")).join("\n")
      expect(asked).toContain("A literature survey is wanted, and only that"); expect(asked).toContain("Problem: Pack n unit squares into the smallest square")
      expect(asked).toContain("note_source writes into the project's record what a work holds"); expect(asked).toContain("Run no experiment and change no file of the work.")
      expect(asked).toContain("How a literature survey is done here:"); expect(asked).toContain("## Lines of work")
      // the request for paths that came with it is not started, and says what it waits for
      await until(() => texts("user").some(t => t.includes("the sub agents were not started")), 8000)
      expect(texts("user").find(t => t.includes("the sub agents were not started"))).toMatch(/the literature survey that Rogue Scientist started when the brief was on the Board \(it reaches you when it ends, by \d\d:\d\d at the latest\)/)
      expect(core.store.sessions(100).filter(r => r.parentId === id).length).toBe(1)
      // its end reaches the one that leads once, with the survey as written and what the record holds
      await until(() => texts("user").some(t => t.startsWith("The literature survey that Rogue Scientist started before the first research paths has ended")), 12_000)
      const told = texts("user").filter(t => t.startsWith("The literature survey that Rogue Scientist started before the first research paths"))
      expect(told.length).toBe(1)
      expect(told[0]).toContain("Research paths no longer wait for it. The survey, as it wrote it and not checked by anyone:")
      expect(told[0]).toContain("The project's record of prior work (.roguescientist-research/prior-work/record.jsonl) holds nothing: no search was made and no page was read.")
      const rows = readFileSync(join(cwd, ".roguescientist-research/prior-work/record.jsonl"), "utf8").trim().split("\n").map(l => JSON.parse(l) as { kind: string; state: string; lead: string; by: string; file?: string })
      expect(rows.map(r => `${r.kind} ${r.state}`)).toEqual(["survey started", "survey ended"])
      // the survey as it was written is kept as a file beside the record, and the row of its end says where
      expect(rows[1]!.file).toBe(".roguescientist-research/prior-work/survey.md")
      const kept = readFileSync(join(cwd, ".roguescientist-research/prior-work/survey.md"), "utf8")
      // the survey reaches the one that leads whole, as it was kept
      expect(kept.trim().length).toBeGreaterThan(0); expect(kept.trim().length).toBeLessThan(40_000); expect(told[0]).toContain(kept.trim())
      expect(rows[0]!.lead).toBe(id); expect(rows[0]!.by).toBe(surveys()[0]!.id)
      // a request for paths after it is no longer held for it, and no second survey is started
      await until(idle, 8000)
      void core.lab.send(id, 'delegate @claude#amber "search for a smaller packing"')
      await until(() => texts("user").filter(t => t.includes("the sub agents were not started")).length > 1 || core.store.sessions(100).filter(r => r.parentId === id).length > 1, 8000)
      expect(texts("user").filter(t => t.includes("the sub agents were not started")).at(-1) ?? "").not.toContain("the literature survey")
      expect(surveys().length).toBe(1)
      await core.shutdown(); core.store.close()
    } finally {
      if (search === undefined) delete process.env.ROGUESCIENTIST_SEARCH; else process.env.ROGUESCIENTIST_SEARCH = search
      delete process.env.ROGUESCIENTIST_START_MINDS
    }
  }, 40_000)

  test("a survey that was cut when Rogue Scientist was closed is started again, and one that ended is not", async () => {
    const search = process.env.ROGUESCIENTIST_SEARCH
    process.env.ROGUESCIENTIST_SEARCH = "sim"; process.env.ROGUESCIENTIST_START_MINDS = "off"
    try {
      process.env.ROGUESCIENTIST_SIM_STANDINS = "1"
      const core = start(undefined, true), cwd = core.workspace.tab.cwd
      delete process.env.ROGUESCIENTIST_SIM_STANDINS
      await core.lab.refreshProviders()
      const brief = { type: "brief", problem: "Pack n unit squares into the smallest square", measure: "the side of the box, lower is better", data: [], approaches: [], rejected: [], findings: [], next: [] }
      const record = join(cwd, ".roguescientist-research/prior-work/record.jsonl")
      const states = () => readFileSync(record, "utf8").trim().split("\n").map(l => JSON.parse(l) as { kind: string; state?: string; why?: string }).filter(r => r.kind === "survey").map(r => r.state + (r.why ? `: ${r.why}` : ""))
      const open = (id: string) => { core.lab.session(id)!.items.push({ id: "brief-1", kind: "assistant", ts: Date.now(), text: "The brief.\n\n```roguescientist\n" + JSON.stringify(brief) + "\n```\n" } as never) }
      const surveys = (id: string) => core.store.sessions(100).filter(r => r.parentId === id && r.title.startsWith("↳ prior-work"))
      // as a restart finds it: the survey was started in an earlier life of the program, and the record has no end of it
      const cut = core.lab.createSession({ target: { provider: "codex" }, cwd, space: "laboratory" }).record.id
      open(cut)
      core.store.set(`survey:asked:${cut}`, { at: Date.now() - 120_000 })
      mkdirSync(join(cwd, ".roguescientist-research/prior-work"), { recursive: true })
      writeFileSync(record, JSON.stringify({ kind: "survey", at: Date.now() - 120_000, by: "gone", lead: cut, state: "started", ends: Date.now() + 3_480_000 }) + "\n")
      void core.lab.send(cut, "say hello to the squares")
      await until(() => surveys(cut).length === 1 && states().at(-1) === "ended", 12_000)
      expect(states()).toEqual(["started", "failed: Rogue Scientist was closed while it was at work", "started", "ended"])
      // one that ended is not started again by a later turn
      await until(() => core.lab.session(cut)!.record.status !== "working", 8000)
      void core.lab.send(cut, "say hello again")
      await until(() => core.lab.session(cut)!.record.status !== "working" && core.lab.session(cut)!.items.filter(i => i.kind === "assistant").length > 2, 8000)
      expect(surveys(cut).length).toBe(1); expect(states().length).toBe(4)
      await core.shutdown(); core.store.close()
    } finally {
      if (search === undefined) delete process.env.ROGUESCIENTIST_SEARCH; else process.env.ROGUESCIENTIST_SEARCH = search
      delete process.env.ROGUESCIENTIST_START_MINDS
    }
  }, 40_000)

  test("no survey is started where nothing can carry a search of the web", async () => {
    process.env.ROGUESCIENTIST_SIM_STANDINS = "1"
    const core = start(undefined, true), cwd = core.workspace.tab.cwd
    delete process.env.ROGUESCIENTIST_SIM_STANDINS
    await core.lab.refreshProviders()
    const lead = core.lab.createSession({ target: { provider: "codex" }, cwd, space: "laboratory" }), id = lead.record.id
    const idle = () => core.lab.session(id)!.record.status !== "working"
    const brief = { type: "brief", problem: "Pack n unit squares into the smallest square", measure: "the side of the box, lower is better", data: [], approaches: [], rejected: [], findings: [], next: [] }
    core.lab.session(id)!.items.push({ id: "brief-1", kind: "assistant", ts: Date.now(), text: "The brief.\n\n```roguescientist\n" + JSON.stringify(brief) + "\n```\n" } as never)
    void core.lab.send(id, "say hello to the squares")
    await until(() => idle() && core.lab.session(id)!.items.some(i => i.kind === "assistant" && i.id !== "brief-1"), 6000)
    expect(core.store.sessions(100).filter(r => r.parentId === id && r.title.startsWith("↳ prior-work"))).toEqual([])
    expect(core.store.get(`survey:asked:${id}`, null)).toBeNull()
    await core.shutdown(); core.store.close()
  }, 20_000)
})

describe("where the rows of the score file came from", () => {
  test("a new best is said while the turn runs, with the code it ran; a rewrite is said, put in the Inbox, and the agent is asked once, after its turn", async () => {
    process.env.ROGUESCIENTIST_SCORE_WATCH_MS = "30"; process.env.ROGUESCIENTIST_BOARD_FEEDBACK = "off"
    const core = start(undefined, true), cwd = core.workspace.tab.cwd, file = join(cwd, "roguescientist-score.jsonl")
    process.env.ROGUESCIENTIST_SIM_SPEED = "4" // a search turn of about two seconds: long enough to write rows during it
    writeFileSync(join(cwd, "train.py"), "lr = 0.1\n")
    const s = core.lab.createSession({ target: { provider: "sim" }, cwd, permissionMode: "allow-all" }), id = s.record.id
    const notes = () => core.lab.session(id)!.items.flatMap(i => (i.kind === "notice" ? [i.text] : []))
    const asks = () => core.lab.session(id)!.items.flatMap(i => (i.kind === "user" && i.from === "Rogue Scientist" && i.text.startsWith("Rogue Scientist: roguescientist-score.jsonl") ? [i.text] : []))
    const working = () => core.lab.session(id)!.record.status === "working"
    // the agent has begun its turn: its first words are there (what is in the file before then was there when the turn began)
    const begun = () => { const items = core.lab.session(id)!.items, u = items.findLastIndex(i => i.kind === "user"); return working() && items.slice(u).some(i => i.kind === "assistant") }

    void core.lab.send(id, "run the search")
    await until(begun)
    writeFileSync(file, '{"score":2.5,"goal":"min","note":"baseline"}\n')
    await until(() => notes().some(t => t.startsWith("New best: row 1 ")), 4000)
    writeFileSync(join(cwd, "train.py"), "lr = 0.03\n"); appendFileSync(file, '{"score":2.2,"note":"lr 0.03"}\n')
    await until(() => notes().some(t => t.startsWith("New best: row 2 ")), 4000)
    expect(working()).toBe(true) // said as it happens, not only when the turn ends
    const folder = join(resultsDir(cwd), "row-2")
    expect(notes().find(t => t.startsWith("New best: row 2 "))).toBe(`New best: row 2 of roguescientist-score.jsonl, score 2.2 (lower is better; it was 2.5, row 1). Written in this turn; the code it ran is saved: 1 code file changed in the last hour, in ${tildify(folder)}.`)
    expect(readFileSync(join(folder, "files/train.py"), "utf8")).toBe("lr = 0.03\n")
    expect(provenanceOf(cwd, 2)).toMatchObject({ first: 2, by: [{ id, agent: "Simulated agent", turn: 1 }], code: { dir: folder, files: 1 } })
    expect(await core.lab.waitForTurn(id)).toMatchObject({ reason: "completed" })
    expect(asks()).toEqual([])

    // the file replaced by its last row in the next turn
    void core.lab.send(id, "run the search again")
    await until(begun)
    writeFileSync(file, '{"score":2.2,"note":"lr 0.03"}\n')
    await until(() => notes().some(t => t.startsWith("roguescientist-score.jsonl was rewritten")), 4000)
    const kept = readdirSync(resultsDir(cwd)).find(n => n.startsWith("rewritten-"))!
    const warned = `roguescientist-score.jsonl was rewritten: it had 2 rows and now has 1. Row 1 is gone: it held score 2.5 ("baseline"). Row 2 is now row 1. Rogue Scientist keeps the old rows in its ledger, and the file as it was is in ${tildify(join(resultsDir(cwd), kept))}.`
    expect(notes().find(t => t.startsWith("roguescientist-score.jsonl was rewritten"))).toBe(warned)
    expect(readFileSync(join(resultsDir(cwd), kept), "utf8")).toBe('{"score":2.5,"goal":"min","note":"baseline"}\n{"score":2.2,"note":"lr 0.03"}\n')
    expect(core.lab.openAttention().find(a => a.id === `rows-${id}`)).toMatchObject({ kind: "failed", sessionId: id, title: `${core.lab.session(id)!.record.title}: rows of roguescientist-score.jsonl were removed or rewritten`, detail: warned })
    if (working()) expect(asks()).toEqual([]) // never in the middle of the agent's turn
    await until(() => asks().length === 1, 6000)
    expect(asks()[0]!.startsWith("Rogue Scientist: roguescientist-score.jsonl was rewritten during your turn: it had 2 rows and now has 1.")).toBe(true)
    expect(asks()[0]).toContain("Put back what was removed: the file as it was is in")

    // asked once: a second rewrite in the same conversation is said, and not asked about again
    await until(begun)
    rmSync(file)
    await until(() => notes().some(t => t.startsWith("roguescientist-score.jsonl was removed")), 4000)
    await core.lab.waitForTurn(id)
    await new Promise(r => setTimeout(r, 300))
    expect(asks()).toHaveLength(1)
    expect(core.lab.openAttention().filter(a => a.id === `rows-${id}`)).toHaveLength(1)
    const kinds = readFileSync(join(resultsDir(cwd), LEDGER_FILE), "utf8").trim().split("\n").map(l => JSON.parse(l).k)
    expect(kinds.filter(k => k === "cut")).toHaveLength(2); expect(existsSync(join(resultsDir(cwd), "row-1", "snapshot.json"))).toBe(true)
    await core.shutdown(); core.store.close()
  }, 30_000)
})


describe("the pace of the best, looked at while a goal is kept", () => {
  test("a best that is slow is said to the one that leads once, and forgotten when the pace is back", async () => {
    // A live run (a competition, 2026-12-12) gained in 180 steps what it had gained in a tenth of the time before, and
    // nothing was said in fourteen hours: every hundredth of the way began the count of a standstill anew.
    const names = ["ROGUESCIENTIST_IDLE_LOOK_MS", "ROGUESCIENTIST_AGAIN_MINUTES", "ROGUESCIENTIST_START_MINDS", "ROGUESCIENTIST_SURVEY"] as const
    const was = names.map(n => process.env[n])
    // a look every 50 ms, and a research path that has 1.2 seconds: the round the pace is read by
    Object.assign(process.env, { ROGUESCIENTIST_IDLE_LOOK_MS: "50", ROGUESCIENTIST_AGAIN_MINUTES: "0.02", ROGUESCIENTIST_START_MINDS: "off", ROGUESCIENTIST_SURVEY: "off" })
    const core = start(undefined, true), cwd = core.workspace.tab.cwd
    const { kept } = await import("../src/board/keep")
    let id = ""
    try {
      await core.lab.refreshProviders()
      id = core.lab.createSession({ target: { provider: "sim" }, cwd, space: "laboratory" }).record.id
      const told = () => core.lab.session(id)!.items.flatMap(i => (i.kind === "user" && i.text.startsWith("The best score") ? [i.text] : []))
      const said = () => core.store.get<{ slow?: number; ms?: number }>(`stood:said:${id}`, {})
      const file = join(cwd, "roguescientist-score.jsonl"), row = (score: number) => appendFileSync(file, JSON.stringify({ score, time: Date.now() }) + "\n")
      const since = Date.now()
      writeFileSync(file, JSON.stringify({ score: 1000, goal: "min", time: since }) + "\n")
      // a goal is kept, with 100 known of others: the way a gain is measured by
      kept.set(id, { since, until: 8_640_000_000_000_000, asked: 0, still: 0, known: 100 } as never)
      await Bun.sleep(60); row(300)
      // one point at a time from there: each a new best, each a hundredth of nothing
      let best = 300
      const crawl = setInterval(() => row(--best), 90)
      try {
        await until(() => told().length > 0, 8000)
        expect(told()[0]).toMatch(/^The best score has been slow for \d+s of work: it was 300 at \d\d:\d\d and is \d+ now, \d+ in \d+ steps, after \d+ attempts\. That is [\d,.]+ an hour: at that pace the way to the best result known of others, 100, takes [\dhms ]+, and the goal has been worked on for \d+s\. In the \d+s of work before that it gained 700 in 1 step\. 1 of the \d+ steps of both stretches made half of what was gained in them: a step of 700, written at \d\d:\d\d, \d+s ago, by the one that leads\./)
        expect(told()[0]).not.toMatch(/[\u2013\u2014]/)
        await until(() => said().slow !== undefined && said().ms !== undefined, 2000)
        // it goes on gaining a little: the same standstill, not said again before it is twice as long
        await Bun.sleep(700)
        expect(told()).toHaveLength(1)
      } finally { clearInterval(crawl) }
      // a step that brings the whole stretch back to the pace: once a path's time has passed with it, nothing is kept of the standstill
      row(110)
      await until(() => said().slow === undefined && said().ms === undefined, 6000)
      expect(told()).toHaveLength(1)
    } finally {
      kept.delete(id)
      names.forEach((n, i) => { if (was[i] === undefined) delete process.env[n]; else process.env[n] = was[i] })
      await core.shutdown(); core.store.close()
    }
  }, 30_000)
})
