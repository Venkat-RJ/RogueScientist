import { afterAll, describe, expect, test } from "bun:test"
import { MANAGER_TITLE } from "../src/core/name"
import { KNOWN_OF_THE_LEAD } from "../src/collab/drawbacks"
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { boot, judgeHint, leadsNow } from "../src/boot"
import { setJudge } from "../src/board/judge"
import { LEDGER_FILE, provenanceOf, record, resultsDir } from "../src/board/provenance"
import { tildify } from "../src/store/paths"
import { loadConfig, type SaveResult } from "../src/config/config"
import { patternWorkflow } from "../src/collab/runner"
import { Emitter } from "../src/providers/emitter"
import { simProvider } from "../src/providers/sim"
import { BLOCKS_HINT, LAB_HINT, REPLY_HINT } from "../src/core/blocks"
import { tempDir, until, untimed } from "./helpers"
import { surveyKey, surveyWantedKey } from "../src/prior/survey"
import { keeping, kept } from "../src/board/keep"
import { bestScore } from "../src/board/goal"
import { paceWith } from "../src/board/plateau"
import { addReport } from "../src/collab/reports"
import { setShare } from "../src/compute/share"
import { toldIs, type StoodTold } from "../src/board/stood"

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
            if (untimed(prompt) === "report the score") {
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
  test("a conversation moved into the Laboratory is told what a lead is told with the next message, as things stand then, and the person sees it was told what was tried here", async () => {
    const core = start(undefined, true), cwd = core.workspace.tab.cwd
    const prompts: string[] = []
    try {
      const { lab, workspace: ws } = core
      lab.setProviders([{ ...simProvider, open(opts) {
        const agent = simProvider.open(opts), send = agent.send.bind(agent)
        agent.send = async p => { prompts.push(untimed(p)); await send(p) }
        return agent
      } }])
      const s = lab.createSession({ target: { provider: "sim" }, cwd }), id = s.record.id
      ws.openSession(id, "current")
      await lab.send(id, "hello"); await until(() => lab.session(id)!.record.status === "idle", 4000)
      writeFileSync(join(cwd, "roguescientist-score.jsonl"), '{"score":2.4,"goal":"min","note":"baseline"}\n')
      ws.setSpace(ws.tab.id, "laboratory")
      await until(() => lab.session(id)!.record.space === "laboratory", 2000)
      // a try written after the move and before the next message is in what the agent is told
      appendFileSync(join(cwd, "roguescientist-score.jsonl"), '{"score":2.1,"note":"written after the move"}\n')
      await lab.send(id, "go on"); await until(() => lab.session(id)!.record.status === "idle", 4000)
      const told = prompts.at(-1)!
      expect(told).toStartWith("Rogue Scientist: the person has put this conversation in Laboratory mode.")
      expect(told).toContain(LAB_HINT); expect(told).toEndWith("go on")
      expect(told).toContain("written after the move")
      // at its start it was told the rules of General mode for helpers; it is told which rules hold now
      expect(told).toContain("Where what follows about sub agents and research paths differs from what this conversation was told before, what follows holds.")
      const notices = lab.session(id)!.items.flatMap(i => (i.kind === "notice" ? [i.text] : []))
      expect(notices.filter(n => n.includes("was told what was tried here before"))).toHaveLength(1)
      expect(core.store.events({ sessionId: id, type: "instructions.history" })).toHaveLength(1)
    } finally { await core.shutdown(); core.store.close() }
  }, 20_000)
  test("in the interface an agent talking with a person is told, after anything else it is told; a helper, a workflow step and a headless run are not", async () => {
    const core = start(undefined, true), cwd = core.workspace.tab.cwd
    const own = core.lab.createSession({ target: { provider: "sim" }, cwd, space: "laboratory" })
    const helper = core.lab.createSession({ target: { provider: "sim" }, cwd, parentId: own.record.id })
    const step = core.lab.createSession({ target: { provider: "sim" }, cwd, runId: "run-1", role: "reviewer" })
    const told = core.lab.instructionsFor!(own)!
    // The lead sees a working brief and the command that returns every optional chart example.
    expect(told).toContain(LAB_HINT)
    expect(told).toContain("board.txt"); expect(told).toContain("panel-N.png")
    expect(told).toContain("roguescientist help blocks"); expect(told).toContain("never invent a figure")
    expect(told).not.toContain(BLOCKS_HINT); expect(told).not.toContain('"type":"plot"')
    expect(told).not.toContain("Kaggle Titanic")
    expect(told).toContain("roguescientist score add")
    expect(told).toContain("paired difference"); expect(told).toContain("exact, unsampled measures")
    expect(told).toContain("--origin outside"); expect(told).toContain("--origin reference")
    expect(told).toContain("verified_local"); expect(told).toContain("subjectFile")
    expect(told).toContain("roguescientist research verify"); expect(told).toContain('"coverage"')
    expect(told).toContain("delegate_paths"); expect(told).toContain("<roguescientist-delegate")
    expect(told).not.toContain("Most requests need no helper")
    expect(told.length).toBeLessThan(13_000)
    expect(told).toContain('"type":"brief"'); expect(told).toContain("never call it a leaderboard score"); expect(told).toContain("Do not change the program that judges the work")
    // and what is known of models at research, as a fact about itself and with nothing of what to try
    expect(told).toContain(KNOWN_OF_THE_LEAD); expect(KNOWN_OF_THE_LEAD).toContain("countering it is yours"); expect(KNOWN_OF_THE_LEAD).toContain("It knows far more than it uses"); expect(KNOWN_OF_THE_LEAD).not.toMatch(/\byou (?:should|must|have to)\b|\u2014/i)
    // In General mode: the forms a reply can hold, and nothing of boards, score files or briefs
    const general = core.lab.createSession({ target: { provider: "sim" }, cwd })
    const plainly = core.lab.instructionsFor!(general)!
    expect(plainly).toEndWith(REPLY_HINT); expect(plainly).toContain('"type":"table"'); expect(plainly).toContain("never invent a figure")
    expect(plainly).not.toContain(KNOWN_OF_THE_LEAD); expect(core.lab.instructionsFor!(helper) ?? "").not.toContain(KNOWN_OF_THE_LEAD)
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
  test("the lead and its path both receive the compute tools and ledger guidance once", async () => {
    const core = start(undefined, true), cwd = core.workspace.tab.cwd
    const prompts: string[] = []
    try {
      const { lab } = core
      lab.setProviders([{ ...simProvider, open(opts) {
        prompts.push(opts.instructions ?? "")
        return simProvider.open(opts)
      } }])
      const lead = lab.createSession({ target: { provider: "sim" }, cwd, space: "laboratory" })
      const path = lab.createSession({ target: { provider: "sim" }, cwd, parentId: lead.record.id, role: "helper" })
      writeFileSync(join(cwd, "roguescientist-score.jsonl"), '{"score":2,"goal":"min","note":"baseline"}\n')
      for (const s of [lead, path]) {
        await lab.send(s.record.id, "hello")
        await until(() => s.record.status === "idle", 4000)
      }
      expect(prompts).toHaveLength(2)
      for (const text of prompts) {
        for (const cmd of ["wait_for_job", "compute wait", "compute batch", "roguescientist score add"]) {
          expect(text.split(cmd)).toHaveLength(2)
        }
        expect(text).not.toContain(BLOCKS_HINT)
      }
      expect(prompts[0]).toContain(LAB_HINT)
      expect(prompts[1]).not.toContain(LAB_HINT)
    } finally { await core.shutdown(); core.store.close() }
  }, 12_000)
  // In a run of 2026-12-18 (Santa, r12) the one that leads sent two jobs to Kaggle itself, with public datasets, as the
  // list of machines it was given at its start showed how (--dataset OWNER/NAME); both failed and it read their logs.
  // The person: "lead shouldnt run jobs". Where research paths ask a compute manager for machines, the one that leads
  // is told to start none and is given no list of machines.
  test("in the Laboratory with research paths, the one that leads is told to start no compute job and is given no list of machines", async () => {
    const core = start(undefined, true), cwd = core.workspace.tab.cwd
    try {
      const lead = core.lab.createSession({ target: { provider: "sim" }, cwd, space: "laboratory" })
      // the machines are looked at once at the start, and the list was written from what was found
      await new Promise(r => setTimeout(r, 400))
      const told = core.lab.instructionsFor!(lead)!
      expect(told).toContain("Start no compute job yourself (roguescientist compute submit or batch), on this computer or another: work that needs machines goes to a path, which asks the manager for them.")
      expect(told).not.toContain("--runtime local")
      expect(told).not.toContain("processor cores")
      // the list goes to the compute manager, which gives the machines and knew the others by name only (r12)
      const list = core.helpers.manager.machines?.() ?? ""
      expect(list).toStartWith("Compute there is to plan with")
      expect(list).toContain("(the default, or --runtime local)")
    } finally { await core.shutdown(); core.store.close() }
  })
  test("switching into the Laboratory gives the same brief, scoring and verification rules, with delegation only if enabled", async () => {
    for (const enabled of [true, false]) {
      const core = start(enabled ? undefined : 'helpers: "off"\n', true)
      try {
        const { lab, workspace } = core
        const s = lab.createSession({ target: { provider: "sim" }, cwd: workspace.tab.cwd })
        workspace.openSession(s.record.id, "current")
        await lab.send(s.record.id, "hello")
        await until(() => s.record.status === "idle", 4000)
        workspace.setSpace(workspace.tab.id, "laboratory")
        await until(() => !!s.preface, 4000)
        // what was kept at the change is written out when the next message goes (Lab.modeNoteNow)
        for (const text of [lab.modeNoteNow!(s, s.preface!), lab.instructionsFor!(s)!]) {
          expect(text).toContain(LAB_HINT)
          expect(text).toContain("roguescientist score add")
          expect(text).toContain("verified_local")
          expect(text.includes("delegate_paths")).toBe(enabled)
          expect(text.includes("<roguescientist-delegate")).toBe(enabled)
          expect(text).not.toContain(BLOCKS_HINT)
        }
      } finally { await core.shutdown(); core.store.close() }
    }
  }, 15_000)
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
    expect(toldPath).toContain("roguescientist score add")
    expect(toldPath).toContain("--origin outside"); expect(toldPath).toContain("--origin reference")
    expect(toldPath).not.toContain(LAB_HINT)
    expect(toldPath).not.toContain("give each to a sub agent")
    expect(toldPath).toContain("What was tried in this directory before"); expect(toldPath).toContain("2 attempts, lower is better. The best is 2.2")
    // the compute manager of it gives machines: it is told nothing of the score file or of what was tried
    const manager = core.lab.createSession({ target: { provider: "sim" }, cwd, parentId: own.record.id, role: "helper", title: MANAGER_TITLE })
    const toldManager = core.lab.instructionsFor!(manager) ?? ""
    expect(toldManager).not.toContain("roguescientist score add"); expect(toldManager).not.toContain("What was tried in this directory before")
    await Promise.resolve()
    expect(core.lab.session(manager.record.id)!.items.filter(i => i.kind === "notice")).toEqual([])
    expect(judgeHint(tempDir())).toBeUndefined()
    await core.shutdown(); core.store.close()
  })
})

// The person, 2026-12-09, of asking other models before the first paths and not only at a plateau: all three were to
// be built, and the first paths waited for their answers. On 2026-12-15, after a race on Kaggle Titanic: there is a
// time to seek an opinion from others, and the one that leads knows it. It asks with roguescientist think.
describe("before the first research paths", () => {
  test("nobody is asked for a view of itself, no request for paths waits for one, and the one that leads is told how to ask", async () => {
    process.env.ROGUESCIENTIST_SIM_STANDINS = "1"
    const core = start(undefined, true), cwd = core.workspace.tab.cwd
    delete process.env.ROGUESCIENTIST_SIM_STANDINS
    await core.lab.refreshProviders()
    const lead = core.lab.createSession({ target: { provider: "codex" }, cwd, space: "laboratory" }), id = lead.record.id
    const idle = () => core.lab.session(id)!.record.status !== "working"
    const texts = (kind: string) => core.lab.session(id)!.items.filter(i => i.kind === kind).map(i => (i as { text: string }).text)
    void core.lab.send(id, "say hello to the squares")
    await until(() => idle() && texts("assistant").length > 0, 6000)
    const brief = { type: "brief", problem: "Pack n unit squares into the smallest square", measure: "the side of the box, lower is better", data: [], approaches: [{ name: "annealing from the known layouts", state: "queued" }], rejected: [], findings: [], next: [] }
    core.lab.session(id)!.items.push({ id: "brief-1", kind: "assistant", ts: Date.now(), text: "The brief.\n\n```roguescientist\n" + JSON.stringify(brief) + "\n```\n" } as never)
    void core.lab.send(id, 'delegate @claude#amber "search for a smaller packing"')
    // the request is held back for what the order asks for, and for nothing else
    await until(() => texts("user").some(t => t.includes("the sub agents were not started")), 8000)
    expect(texts("user").find(t => t.includes("the sub agents were not started"))).not.toContain("views from outside")
    await until(idle, 8000)
    expect(texts("notice").some(t => t.startsWith("Before the first research paths"))).toBe(false)
    expect(core.store.sessions(100).filter(r => r.parentId === id && r.title.startsWith("↳ fresh-mind"))).toHaveLength(0)
    expect(core.lab.instructionsFor!(core.lab.session(id)!)).toContain('roguescientist think AGENT "question" puts one question to an agent that only thinks')
    await core.shutdown(); core.store.close()
  }, 40_000)
})

// The person, 2026-12-15, after "Finished:" ten minutes into an hour on Kaggle Titanic with no path started: what stood
// then is said, as facts, with what the model asked to look at the record answers
describe("a claim that the work is finished", () => {
  test("the answer of the model that looked comes with the time left and the paths started", async () => {
    process.env.ROGUESCIENTIST_SIM_STANDINS = "1"
    const core = start(undefined, true), cwd = core.workspace.tab.cwd
    delete process.env.ROGUESCIENTIST_SIM_STANDINS
    await core.lab.refreshProviders()
    const lead = core.lab.createSession({ target: { provider: "codex" }, cwd, space: "laboratory" }), id = lead.record.id
    const texts = () => core.lab.session(id)!.items.filter(i => i.kind === "user").map(i => untimed((i as { text: string }).text))
    // the goal as the keeper holds it, without a turn begun by it: a check is not started while a turn runs
    kept.set(id, { objective: "Lower the loss", since: Date.now(), until: Date.now() + 50 * 60_000 } as never)
    expect(keeping.keeper!.second!(id, "opinion", 0, "the gains are inside the noise", undefined, true)).toBeDefined()
    await until(() => texts().some(t => t.includes("the record was put to it to look at")), 15000)
    expect(texts().find(t => t.includes("the record was put to it to look at"))).toMatch(/the agent said the work is finished, and the record was put to it to look at\. When it said so, (49|50) minutes of the time the person gave were left \(until \d\d:\d\d\) and no research path had been started\./)
    kept.delete(id)
    await core.shutdown(); core.store.close()
  }, 40_000)
})

// The person, 2026-12-12, of a run in which the one that led started five paths before its first search of the web
// and 23 sub agents made none, asked where the survey was, and then said yes to building it. On 2026-12-15, after a race
// on Kaggle Titanic in which the one that led finished three minutes in with the survey still reading: the agents know
// enough, they try things themselves first, and the literature is pulled in when they need it. So the one that leads
// asks for it (roguescientist survey), and nothing waits for it.
describe("the literature survey, when the one that leads asks for it", () => {
  const brief = (problem: string) => ({ type: "brief", problem, measure: "the side of the box, lower is better", data: [], approaches: [], rejected: [], findings: [], next: [] })
  test("none starts by itself and no path waits for one; asked, it starts with what was asked, and its report reaches the one that leads", async () => {
    const search = process.env.ROGUESCIENTIST_SEARCH
    process.env.ROGUESCIENTIST_SEARCH = "sim"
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
      // "slow" in the problem makes the simulated survey take a while, as a real one does
      core.lab.session(id)!.items.push({ id: "brief-1", kind: "assistant", ts: Date.now(), text: "The brief.\n\n```roguescientist\n" + JSON.stringify(brief("Pack n unit squares into the smallest square, by a slow search")) + "\n```\n" } as never)
      // a brief on the Board and a request for paths: no survey is started, and the request is not held for one
      void core.lab.send(id, 'delegate @claude#amber "search for a smaller packing"')
      await until(() => idle() && texts("assistant").length > 1, 8000)
      expect(surveys()).toEqual([]); expect(core.store.get(surveyKey(id), null)).toBeNull()
      expect(texts("user").join("\n")).not.toContain("literature survey")
      // the one that leads asks (roguescientist survey "..." writes this), and it starts as its turn goes on
      core.store.set(surveyWantedKey(id), { at: Date.now(), focus: "packings of squares proved optimal, and the bounds on the side" })
      void core.lab.send(id, "say hello again")
      const started = "Rogue Scientist started the literature survey the agent asked for, with Sim Codex (sim-1): it searches the web for what is published on this problem, reads the works and notes each in the project's record by its line of work, 60 minutes at most. Nothing waits for it. The Prior work tab shows it as it grows."
      await until(() => texts("notice").includes(started), 8000)
      expect(surveys().map(r => r.title)).toEqual(["↳ prior-work · A literature survey"])
      // what it was asked: what the one that leads wants looked at, the problem as the brief has it, the three tools, and the skill
      const asked = core.store.firstItems(surveys()[0]!.id, 4).map(i => ("text" in i ? i.text : "")).join("\n")
      expect(asked).toContain("A literature survey is wanted, and only that"); expect(asked).toContain("The agent that leads the work asked for it, and goes on working while you read.")
      expect(asked).toContain("What the agent that leads wants looked at, in its words: packings of squares proved optimal, and the bounds on the side")
      expect(asked).toContain("Problem: Pack n unit squares into the smallest square")
      expect(asked).toContain("note_source writes into the project's record what a work holds"); expect(asked).toContain("Run no experiment and change no file of the work.")
      expect(asked).toContain("How a literature survey is done here:"); expect(asked).toContain("## Lines of work")
      // its end reaches the one that leads once, with the survey as written and what the record holds
      await until(() => texts("user").some(t => t.startsWith("The literature survey you asked for has ended")), 12_000)
      const told = texts("user").filter(t => t.startsWith("The literature survey you asked for"))
      expect(told.length).toBe(1)
      expect(told[0]).toContain("The survey, as it wrote it and not checked by anyone:")
      expect(told[0]).not.toContain("wait")
      expect(told[0]).toContain("The project's record of prior work (.roguescientist-research/prior-work/record.jsonl) holds nothing: no search was made and no page was read.")
      const rows = readFileSync(join(cwd, ".roguescientist-research/prior-work/record.jsonl"), "utf8").trim().split("\n").map(l => JSON.parse(l) as { kind: string; state: string; lead: string; by: string; file?: string })
      expect(rows.map(r => `${r.kind} ${r.state}`)).toEqual(["survey started", "survey ended"])
      // the survey as it was written is kept as a file beside the record, and the row of its end says where
      expect(rows[1]!.file).toMatch(/^\.roguescientist-research\/prior-work\/survey-\d{8}-\d{6}\.md$/)
      const kept = readFileSync(join(cwd, ".roguescientist-research/prior-work/survey.md"), "utf8")
      expect(readFileSync(join(cwd, rows[1]!.file!), "utf8")).toBe(kept)
      expect(kept.trim().length).toBeGreaterThan(0); expect(told[0]).toContain(kept.trim())
      expect(rows[0]!.lead).toBe(id); expect(rows[0]!.by).toBe(surveys()[0]!.id)
      // a later turn starts no second survey for the same ask; a new ask, later in the work, does
      await until(idle, 8000)
      void core.lab.send(id, "say hello once more")
      await until(() => idle() && texts("assistant").length > 4, 8000)
      expect(surveys().length).toBe(1)
      core.store.set(surveyWantedKey(id), { at: Date.now(), focus: "what else" })
      void core.lab.send(id, "and again")
      await until(() => surveys().length === 2, 8000)
      await core.shutdown(); core.store.close()
    } finally {
      if (search === undefined) delete process.env.ROGUESCIENTIST_SEARCH; else process.env.ROGUESCIENTIST_SEARCH = search
    }
  }, 40_000)

  test("a survey that was cut when Rogue Scientist was closed is started again, and one that ended is not", async () => {
    const search = process.env.ROGUESCIENTIST_SEARCH
    process.env.ROGUESCIENTIST_SEARCH = "sim"
    try {
      process.env.ROGUESCIENTIST_SIM_STANDINS = "1"
      const core = start(undefined, true), cwd = core.workspace.tab.cwd
      delete process.env.ROGUESCIENTIST_SIM_STANDINS
      await core.lab.refreshProviders()
      const record = join(cwd, ".roguescientist-research/prior-work/record.jsonl")
      const states = () => readFileSync(record, "utf8").trim().split("\n").map(l => JSON.parse(l) as { kind: string; state?: string; why?: string }).filter(r => r.kind === "survey").map(r => r.state + (r.why ? `: ${r.why}` : ""))
      const surveys = (id: string) => core.store.sessions(100).filter(r => r.parentId === id && r.title.startsWith("↳ prior-work"))
      // as a restart finds it: the survey was asked for and started in an earlier life of the program, and the record has no end of it
      const cut = core.lab.createSession({ target: { provider: "codex" }, cwd, space: "laboratory" }).record.id
      core.lab.session(cut)!.items.push({ id: "brief-1", kind: "assistant", ts: Date.now(), text: "The brief.\n\n```roguescientist\n" + JSON.stringify(brief("Pack n unit squares into the smallest square")) + "\n```\n" } as never)
      core.store.set(surveyWantedKey(cut), { at: Date.now() - 121_000, focus: "the bounds" })
      core.store.set(surveyKey(cut), { at: Date.now() - 120_000 })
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
    }
  }, 40_000)

  test("asked where nothing can carry a search of the web, none is started, and the one that leads is told why", async () => {
    process.env.ROGUESCIENTIST_SIM_STANDINS = "1"
    const core = start(undefined, true), cwd = core.workspace.tab.cwd
    delete process.env.ROGUESCIENTIST_SIM_STANDINS
    await core.lab.refreshProviders()
    const lead = core.lab.createSession({ target: { provider: "codex" }, cwd, space: "laboratory" }), id = lead.record.id
    const texts = (kind: string) => core.lab.session(id)!.items.filter(i => i.kind === kind).map(i => (i as { text: string }).text)
    core.store.set(surveyWantedKey(id), { at: Date.now(), focus: "the bounds" })
    void core.lab.send(id, "say hello to the squares")
    await until(() => texts("notice").includes("No literature survey was started: no signed-in service here can carry a search of the web."), 6000)
    expect(core.store.sessions(100).filter(r => r.parentId === id && r.title.startsWith("↳ prior-work"))).toEqual([])
    await until(() => texts("user").some(t => t.startsWith("The literature survey you asked for was not started: no signed-in service here can carry a search of the web.")), 6000)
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


// A review of the research loop, 2026-12-15: at a plateau the one that leads was told how long the best had stood and
// what the work was made of, as counts, and nothing of what was found; and a plateau was said, and kept as said, while
// it waited for the person. What reaches it now, and when.
describe("what was found, said at a plateau", () => {
  test("the one that leads hears what its brief and its paths found, a report alone begins no turn, and a goal that waits for the person is not spent", async () => {
    const names = ["ROGUESCIENTIST_IDLE_LOOK_MS", "ROGUESCIENTIST_AGAIN_MINUTES", "ROGUESCIENTIST_SURVEY"] as const
    const was = names.map(n => process.env[n])
    Object.assign(process.env, { ROGUESCIENTIST_IDLE_LOOK_MS: "50", ROGUESCIENTIST_AGAIN_MINUTES: "0.02", ROGUESCIENTIST_SURVEY: "off" })
    const core = start(undefined, true), cwd = core.workspace.tab.cwd
    let id = ""
    try {
      await core.lab.refreshProviders()
      const lead = core.lab.createSession({ target: { provider: "sim" }, cwd, space: "laboratory" })
      id = lead.record.id
      const toLead = () => lead.items.flatMap(i => (i.kind === "user" && i.source === "collab" ? [i.text] : []))
      const said = () => core.store.get<{ slow?: number; ms?: number }>(`stood:said:${id}`, {})
      const file = join(cwd, "roguescientist-score.jsonl"), row = (score: number) => appendFileSync(file, JSON.stringify({ score, time: Date.now() }) + "\n")
      const since = Date.now()
      writeFileSync(file, JSON.stringify({ score: 1000, goal: "min", time: since }) + "\n")
      // a path of this conversation that reported, and the brief of the one that leads
      const path = core.lab.createSession({ target: { provider: "sim" }, cwd, title: "↳ weights · weight sweep", parentId: id, role: "helper" }).record.id
      setShare(core.store, path, { path: "weights", lead: id, at: since, machines: [{ id: "local" }] } as never)
      lead.items.push({ id: "brief", kind: "assistant", ts: since, text: "The brief.\n\n```roguescientist\n" + JSON.stringify({ type: "brief", problem: "pack the squares", data: [], approaches: [], findings: [{ text: "BRIEF_RESULT errors cluster by family", status: "observed", evidence: "validation.csv" }], rejected: [{ option: "REJECTED_OPTION record identifier", why: "Not available at prediction time" }], next: [] }) + "\n```\n" } as never)
      // the goal waits for the person: kept, with 100 known of others
      const k = { since, until: 8_640_000_000_000_000, asked: 0, still: 0, known: 100, waiting: "the person: which split counts" }
      kept.set(id, k as never)
      // a report is kept in the record and begins no turn, however many looks go by
      addReport(core.store, path, "PATH_RESULT the same cases failed across all weights tested. See rows 2 to 9.", Date.now())
      await Bun.sleep(400)
      expect(toLead()).toEqual([])
      await Bun.sleep(60); row(300)
      let best = 300
      const crawl = setInterval(() => row(--best), 90)
      try {
        // the best is slow by its pace, as boot reads it: while the goal waits for the person nothing is said, and nothing is kept as said
        const stands = () => !!bestScore(cwd, paceWith(k, 0.02 * 60_000))?.pace?.stands
        await until(stands, 8000)
        await Bun.sleep(400)
        expect(toLead()).toEqual([]); expect(said()).toEqual({})
        // the person answers: said once, with what was found, each with whose it is
        delete (k as { waiting?: string }).waiting
        await until(() => toLead().length > 0, 3000)
        const plateau = toLead()[0]!
        expect(plateau).toStartWith("The best score has been slow for ")
        for (const has of ["What was found, as the agents wrote it and not checked by anyone.", 'Path "weights"', "PATH_RESULT the same cases failed", "From your brief of ", "observed: BRIEF_RESULT errors cluster by family (evidence: validation.csv)", "set aside: REJECTED_OPTION record identifier (why: Not available at prediction time)"]) expect(plateau).toContain(has)
        // what was found comes after the sentence and its counts, and with no path at work nobody is asked of itself
        expect(plateau.indexOf("What was found")).toBeGreaterThan(plateau.indexOf("The best score"))
        expect(plateau).toEndWith('Rogue Scientist asked no model from outside, since no research path is at work: roguescientist think AGENT "question" puts a question to one.')
        expect(plateau).not.toMatch(/[\u2013\u2014]/)
        await until(() => said().slow !== undefined, 2000)
        await Bun.sleep(500)
        expect(toLead()).toHaveLength(1)
        expect(core.lab.session(id)!.items.filter(i => i.kind === "user" && i.source === "collab")).toHaveLength(1)
      } finally { clearInterval(crawl) }
    } finally {
      kept.delete(id)
      names.forEach((n, i) => { if (was[i] === undefined) delete process.env[n]; else process.env[n] = was[i] })
      await core.shutdown(); core.store.close()
    }
  }, 40_000)
})

describe("what is said of the score waits until the one that leads can take it, and is its goal's own", () => {
  const names = ["ROGUESCIENTIST_IDLE_LOOK_MS", "ROGUESCIENTIST_SURVEY"] as const
  async function lab() {
    const was = names.map(n => process.env[n])
    Object.assign(process.env, { ROGUESCIENTIST_IDLE_LOOK_MS: "50", ROGUESCIENTIST_SURVEY: "off" })
    const core = start(undefined, true), cwd = core.workspace.tab.cwd
    await core.lab.refreshProviders()
    const lead = core.lab.createSession({ target: { provider: "sim" }, cwd, space: "laboratory" }), id = lead.record.id
    const toLead = () => lead.items.flatMap(i => (i.kind === "user" && i.source === "collab" ? [i.text] : []))
    const done = async () => { kept.delete(id); names.forEach((n, i) => { if (was[i] === undefined) delete process.env[n]; else process.env[n] = was[i] }); await core.shutdown(); core.store.close() }
    return { core, cwd, lead, id, toLead, done, file: join(cwd, "roguescientist-score.jsonl") }
  }
  test("a real gain a path writes while a judge runs is said once the judge has answered, and not before", async () => {
    const { core, cwd, id, toLead, done, file } = await lab()
    try {
      const since = Date.now()
      writeFileSync(file, JSON.stringify({ score: 1000, goal: "min", time: since }) + "\n")
      const path = core.lab.createSession({ target: { provider: "sim" }, cwd, title: "↳ weights · weight sweep", parentId: id, role: "helper" }).record.id
      setShare(core.store, path, { path: "weights", lead: id, at: since, machines: [{ id: "local" }] } as never)
      const k = { since, until: 8_640_000_000_000_000, asked: 0, still: 0 } as { judging?: number }
      kept.set(id, k as never)
      // the first looks note where the score stands; then a judge runs on a row and the agent is not asked to go on
      await Bun.sleep(700)
      k.judging = 1
      appendFileSync(file, JSON.stringify({ score: 300, path: "weights", time: Date.now() }) + "\n")
      await Bun.sleep(800)
      expect(toLead()).toEqual([])
      delete k.judging
      await until(() => toLead().length > 0, 3000)
      expect(toLead()[0]).toStartWith('A real gain: path "weights" wrote a score of 300')
      await Bun.sleep(600)
      expect(toLead()).toHaveLength(1)
    } finally { await done() }
  }, 20_000)
  // Case C of the review of 2026-12-16: a gain begins a turn of the one that leads, and that turn began with the number
  // alone while a path's warning of the same minutes stayed in the record until it was asked for.
  test("with a real gain comes what the paths reported since the one that leads last replied, in the one message, and nothing where none reported since", async () => {
    for (const repliedAfter of [false, true]) {
      const { core, cwd, lead, id, toLead, done, file } = await lab()
      try {
        const since = Date.now()
        writeFileSync(file, JSON.stringify({ score: 1000, goal: "min", time: since }) + "\n")
        const path = core.lab.createSession({ target: { provider: "sim" }, cwd, title: "↳ weights · weight sweep", parentId: id, role: "helper" }).record.id
        setShare(core.store, path, { path: "weights", lead: id, at: since, machines: [{ id: "local" }] } as never)
        addReport(core.store, path, "WARNING the 300 leaked household membership. Its row is to be taken back.", since + 20)
        addReport(core.store, path, "ROUTINE calibration changed little.", since + 30)
        lead.items.push({ id: "reply", kind: "assistant", text: "The path is started.", ts: repliedAfter ? since + 40 : since + 10 } as never)
        kept.set(id, { since, until: 8_640_000_000_000_000, asked: 0, still: 0 } as never)
        await Bun.sleep(700)
        appendFileSync(file, JSON.stringify({ score: 300, path: "weights", time: Date.now() }) + "\n")
        await until(() => toLead().length > 0, 3000)
        const told = toLead()[0]!
        expect(told).toStartWith('A real gain: path "weights" wrote a score of 300')
        if (repliedAfter) expect(told).toEndWith("roguescientist path weights gives what that path reported.")
        else {
          expect(told).toMatch(/gives what that path reported\.\n\nSince your last reply, at \d\d:\d\d, the paths of this goal reported:\nWhat was found, as the agents wrote it and not checked by anyone\./)
          // the latest first, and the warning it wrote before that is there too
          expect(told.indexOf("ROUTINE calibration changed little.")).toBeGreaterThan(0)
          expect(told.indexOf("WARNING the 300 leaked household membership.")).toBeGreaterThan(told.indexOf("What those paths reported before that, newest first:"))
          expect(told).not.toMatch(/[\u2013\u2014]/)
        }
        // one message and no more: a report begins no turn, with a gain or without
        await Bun.sleep(600)
        expect(toLead()).toHaveLength(1)
      } finally { await done() }
    }
  }, 30_000)
  test("a real gain written after minds from outside were asked is said with their answers; one from before is not", async () => {
    // answers were said under "has hardly moved ... is 0.8100558659 now" three minutes after a real gain to 0.8212 (a live run, 2026-12-16)
    const { core, cwd, id, done, file } = await lab()
    try {
      const now = Date.now(), m = 60_000
      writeFileSync(file, [[0.7877, now - 20 * m, undefined], [0.8101, now - 19 * m, undefined], [0.8212, now - 5 * m, "explore-sonnet-a"]].map(([score, time, path]) => JSON.stringify({ score, goal: "max", noise: 0.025, time, ...(path ? { path } : {}) })).join("\n") + "\n")
      kept.set(id, { since: now - 21 * m, until: 8_640_000_000_000_000, asked: 0, still: 0 } as never)
      const at = (ms: number) => new Date(ms).toTimeString().slice(0, 5)
      expect(core.helpers.since!(id, now - 10 * m)).toBe(`Since then a real gain ended that standstill: path "explore-sonnet-a" wrote 0.8212 at ${at(now - 5 * m)} (row 3).`)
      expect(core.helpers.since!(id, now - 4 * m)).toBeUndefined()
    } finally { await done() }
  }, 20_000)
  test("a new goal whose best is by chance the number of the last one's has its own plateau: not standing at its start, and said when it is due", async () => {
    const { core, cwd, id, toLead, done, file } = await lab()
    try {
      const h = 3_600_000, now = Date.now()
      // a goal of three hours whose best, 0.71, came after one: the plateau is due at the first look
      // each row is in Rogue Scientist's own record at the time it says: a best has stood since it was seen there
      // (seenTimes), and rows written here in one moment would all be of that moment
      const study = (name: string) => {
        const rows = [[0.71, now - 2 * h], [0.7, now - h]].map(([score, time]) => ({ at: time!, line: JSON.stringify({ score, name, goal: "max", time }) }))
        rows.forEach((r, i) => { writeFileSync(file, rows.slice(0, i + 1).map(x => x.line).join("\n") + "\n"); record(cwd, { now: r.at, by: () => [] }) })
      }
      const goal = (since: number) => kept.set(id, { since, until: 8_640_000_000_000_000, asked: 0, still: 0 } as never)
      study("accuracy"); goal(now - 3 * h)
      await until(() => toLead().length === 1, 4000)
      expect(toLead()[0]).toStartWith("The best score, 0.71, has stood for 2h")
      expect(toldIs(core.store.get<StoodTold>(`stood:said:${id}`, {}), kept.get(id)!.since, "accuracy")).toBe(true)
      // that goal ends; another begins, measured another way, and its best is 0.71 as well
      kept.delete(id)
      study("precision"); goal(now - 3 * h + 1000)
      expect(toldIs(core.store.get<StoodTold>(`stood:said:${id}`, {}), kept.get(id)!.since, "precision")).toBe(false)
      await until(() => toLead().length === 2, 4000)
      expect(toLead()[1]).toStartWith("The best score, 0.71, has stood for 2h")
      expect(core.store.get<{ goal?: number; name?: string }>(`stood:said:${id}`, {})).toMatchObject({ goal: now - 3 * h + 1000, name: "precision" })
    } finally { await done() }
  }, 20_000)
})

describe("the pace of the best, looked at while a goal is kept", () => {
  test("a best that is slow is said to the one that leads once, and forgotten when the pace is back", async () => {
    // A live run (a competition, 2026-12-12) gained in 180 steps what it had gained in a tenth of the time before, and
    // nothing was said in fourteen hours: every hundredth of the way began the count of a standstill anew.
    const names = ["ROGUESCIENTIST_IDLE_LOOK_MS", "ROGUESCIENTIST_AGAIN_MINUTES", "ROGUESCIENTIST_SURVEY"] as const
    const was = names.map(n => process.env[n])
    // a look every 50 ms, and a research path that has 1.2 seconds: the round the pace is read by
    Object.assign(process.env, { ROGUESCIENTIST_IDLE_LOOK_MS: "50", ROGUESCIENTIST_AGAIN_MINUTES: "0.02", ROGUESCIENTIST_SURVEY: "off" })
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

test("what paths ask for compute is passed on for their lead whether or not a pane shows its chat", () => {
  // the live run: the santa tab showed the lead's Board and Ideas and no chat, and two paths' asks reached no manager
  const panes = [{ content: { type: "board", sessionId: "lead" } }, { content: { type: "ideas", sessionId: "lead" } }, { content: { type: "compute" } }]
  expect(leadsNow(panes, [])).toEqual(["lead"])
  // nothing of the lead on screen at all: its paths at work name it
  expect(leadsNow([{ content: { type: "prior", sessionId: "other" } }], [{ record: { parentId: "lead" } }, { record: { parentId: "lead" } }, { record: {} }])).toEqual(["other", "lead"])
})

