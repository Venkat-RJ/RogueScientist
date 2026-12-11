/**
 * Every agent at one glance: the Agents pane, and the counts of subagents and background jobs in the tab bar and the
 * Inbox. The subagents and jobs are tool rows that carry `subagent` or `job` (the contract in src/core/types.ts), made
 * here by hand as the adapters will report them; the conversations and helpers are records as the store keeps them.
 */
import { afterEach, describe, expect, test } from "bun:test"
import { mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { Item, JobState, SessionRecord, SubagentState } from "../src/core/types"
import type { Run, StepState } from "../src/collab/runner"

const home = mkdtempSync(join(tmpdir(), "roguescientist-agents-test-"))
process.env.ROGUESCIENTIST_HOME = home
const { testRender } = await import("@opentui/react/test-utils")
const { act } = await import("react")
const { ActiveContext, AppContext } = await import("../src/ui/context")
const { AgentsPane, atWork, atWorkText, harness, harnessLines, headline, jobTail, scopeOf, stateText, totalOf } = await import("../src/ui/agents-pane")
const { Inbox } = await import("../src/ui/overlays/inbox")
const { TabBar } = await import("../src/ui/workspace-view")
const { stepLine } = await import("../src/ui/other-panes")

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
const open: Array<{ renderer: { destroy(): void } }> = []
afterEach(() => {
  for (const t of open.splice(0)) { try { (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true; act(() => t.renderer.destroy()) } catch { /* already gone */ } }
})
async function draw(node: React.ReactNode, width: number, height: number) {
  let t!: Awaited<ReturnType<typeof testRender>>
  ;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true
  await act(async () => { t = await testRender(node, { width, height }); await sleep(0) })
  open.push(t)
  const press = async (fn: () => void | Promise<void> = () => {}, ms = 20) => { await act(async () => { await fn(); await sleep(ms) }); await t.renderOnce() }
  await press()
  return { ...t, press, text: () => t.captureCharFrame(), lines: () => t.captureCharFrame().split("\n") }
}

// ── what a harness is made of ───────────────────────────────────────────────────────────────────────────────────

const MIN = 60_000
const record = (id: string, now: number, more: Partial<SessionRecord> = {}): SessionRecord =>
  ({ id, title: id, provider: "codex", cwd: "/work/app", origin: "roguescientist", status: "idle", createdAt: now - 30 * MIN, updatedAt: now - MIN, ...more })
const asked = (id: string, ts: number, text: string): Item => ({ kind: "user", id, ts, text, source: "user" })
const said = (id: string, ts: number, text: string): Item => ({ kind: "assistant", id, ts, text })
/** The call that started a subagent, as an adapter leaves it: the call itself has ended, the subagent works on. */
const subagent = (id: string, ts: number, sub: Partial<SubagentState> & { name: string }, more: Partial<Extract<Item, { kind: "tool" }>> = {}): Item =>
  ({ kind: "tool", id, ts, endedAt: ts + 200, tool: "spawn_agent", toolKind: "agent", title: `Start ${sub.name}`, status: "ok", subagent: { state: "running", ...sub }, ...more })
/** A command an agent left running in the background. */
const job = (id: string, ts: number, title: string, j: Partial<JobState> = {}): Item =>
  ({ kind: "tool", id, ts, endedAt: ts + 100, tool: "Bash", toolKind: "exec", title, status: "ok", job: { id: `job-${id}`, state: "running", startedAt: ts, ...j } })
const call = (id: string, ts: number, title: string, more: Partial<Extract<Item, { kind: "tool" }>> = {}): Item =>
  ({ kind: "tool", id, ts, tool: "Bash", toolKind: "exec", title, status: "running", ...more })

interface World {
  now: number
  records: SessionRecord[]
  items?: Record<string, Item[]>
  /** Conversations this process has attached, and with an agent connection. */
  live?: string[]
  runs?: Run[]
  helping?: Record<string, number>
  elsewhere?: string[]
}
const sessionsOf = (w: World) => new Map(w.records.map(r => [r.id, {
  record: r, items: w.items?.[r.id] ?? [], pending: [], backlog: [], elsewhere: w.elsewhere?.includes(r.id) || undefined,
  turnStartedAt: r.status === "working" ? w.now - 65_000 : undefined, heardAt: r.status === "working" ? w.now - 3000 : undefined,
}]))
const sourceOf = (w: World) => {
  const sessions = sessionsOf(w)
  const live = [...sessions.values()].filter(s => w.live?.includes(s.record.id) || s.record.status === "working" || s.record.status === "waiting")
  return {
    now: w.now, records: w.records, live, open: (id: string) => sessions.get(id), runs: w.runs ?? [],
    nameOf: (p: string) => ({ codex: "Codex", claude: "Claude Code" })[p] ?? p, attention: () => [],
    helping: (id: string) => ({ count: w.helping?.[id] ?? 0, since: w.helping?.[id] ? w.now - 30_000 : undefined }),
  }
}
/** The whole tree as plain text, one line per row, for a width. */
const shown = (w: World, width: number) => harnessLines(harness(sourceOf(w)), width, w.now).lines.map(l => l.segs.map(s => s.text).join(""))

/**
 * A lead conversation at work, the helper it asked Rogue Scientist for, a subagent its agent started and a command it left
 * running; beside them a conversation that finished ten minutes ago and one that has not changed for two hours.
 */
function busyHarness(now: number, provider = "codex"): World {
  const lead = record("lead", now, { title: "Fix the flaky build", provider, model: "gpt-5", status: "working", usage: { outputTokens: 1424, contextTokens: 34_000, contextWindow: 200_000 } })
  const helper = record("helper", now, { title: "↳ Run sleep 20 and then echo done", parentId: "lead", status: "working", createdAt: now - 25_000, updatedAt: now - 5000, usage: { outputTokens: 600 } })
  const finished = record("finished", now, { title: "Tidy the docs", status: "idle", updatedAt: now - 10 * MIN })
  const old = record("old", now, { title: "Last week's sweep", updatedAt: now - 2 * 60 * MIN, createdAt: now - 3 * 60 * MIN })
  return {
    now, records: [helper, lead, finished, old],
    items: {
      lead: [asked("u1", now - 65_000, "Find out why the build fails now and then"),
        subagent("s1", now - 50_000, { name: "sweep_a", task: "Scan the build logs for the failing test", tokens: 171_969, lastAt: now - 4000, said: "Reading build.log, 3 failures so far" }),
        job("j1", now - 20_000, "sleep 20 && echo done", { outputFile: "out/sleep.log" }),
        call("c1", now - 8000, "bun test")],
      finished: [asked("u2", now - 12 * MIN, "Tidy the docs"), said("a2", now - 10 * MIN, "All pages now build.\n\nNothing else changed.")],
    },
  }
}

describe("what is at work, counted apart", () => {
  test("a subagent counts while its row says it runs, in a conversation of this process; another Rogue Scientist's are counted there", () => {
    const now = Date.now()
    const items = [subagent("s1", now, { name: "a" }), subagent("s2", now, { name: "b", state: "completed" }), job("j1", now, "train.py"), job("j2", now, "eval.py", { state: "killed" })]
    expect(atWork([{ items }])).toEqual({ subagents: 1, jobs: 1 })
    expect(atWork([{ items, elsewhere: true }])).toEqual({ subagents: 0, jobs: 0 })
  })
  test("the tab bar's words: conversations first, then subagents, then jobs, and the jobs give way first in a narrow bar", () => {
    expect(atWorkText(1, { subagents: 2, jobs: 1 })).toBe("◐ 1 running · 2 subagents · 1 job")
    expect(atWorkText(1, { subagents: 2, jobs: 1 }, 26)).toBe("◐ 1 running · 2 subagents")
    expect(atWorkText(1, { subagents: 1, jobs: 0 }, 5)).toBe("◐ 1 running")
    expect(atWorkText(0, { subagents: 1, jobs: 0 })).toBe("◐ 1 subagent") // between turns, only the subagent works
    expect(atWorkText(0, { subagents: 0, jobs: 0 })).toBe("")
  })
})

describe("the harness as a tree", () => {
  test("a lead has its helper, its subagent and its job under it; what is old is left out and what ended lately is said so", () => {
    const now = Date.now(), nodes = harness(sourceOf(busyHarness(now)))
    expect(nodes.map(n => n.name)).toEqual(["Fix the flaky build", "Tidy the docs"])
    const [lead, done] = nodes
    expect(lead!.children.map(c => [c.kind, c.name])).toEqual([
      ["conversation", "Run sleep 20 and then echo done"], // the arrow of a helper's title: its place in the tree says that
      ["subagent", "sweep_a: Scan the build logs for the failing test"], // a bare name is followed by what it was asked
      ["job", "sleep 20 && echo done"],
    ])
    expect(stateText(lead!, now)).toBe("working 1m 5s")
    expect(stateText(lead!.children[1]!, now)).toBe("working 50s")
    expect(lead!.children[1]!.doing).toBe("Reading build.log, 3 failures so far")
    expect(lead!.children[2]!.doing).toBe("output in /work/app/out/sleep.log") // relative to the conversation's directory
    expect(stateText(done!, now)).toBe("ended 10m ago")
    expect(done!.doing).toBe("All pages now build. Nothing else changed.") // what it said last, as one line
    expect(headline(nodes)).toEqual(["2 working", "1 subagent", "1 background job"])
  })
  test("a helper at work brings in the lead that asked for it, however long ago that one changed", () => {
    const now = Date.now()
    const lead = record("lead", now, { title: "Plan the release", updatedAt: now - 3 * 60 * MIN })
    const helper = record("helper", now, { title: "↳ Check the changelog", parentId: "lead", status: "working" })
    const nodes = harness(sourceOf({ now, records: [helper, lead] }))
    expect(nodes.map(n => n.name)).toEqual(["Plan the release"])
    expect(nodes[0]!.children.map(c => c.name)).toEqual(["Check the changelog"])
  })
  test("what a conversation that ended said last is shown, also when its reply was only a block of code", () => {
    // a Codex helper ended its turn with "```text\ndone\n```" and nothing else (Experiment 027)
    const now = Date.now()
    const helper = record("h", now, { title: "↳ Run sleep 20", updatedAt: now - 2000 })
    const [node] = harness(sourceOf({ now, records: [helper], items: { h: [asked("u", now - 30_000, "run it"), said("a", now - 2000, "```text\ndone\n```")] } }))
    expect(node!.doing).toBe("done")
  })
  test("a subagent that is over says when it ended only when that is known", () => {
    const now = Date.now()
    const lead = record("lead", now, { status: "idle", updatedAt: now - MIN })
    const spawned = subagent("s1", now - 10 * MIN, { name: "sweep_a", state: "completed" }) // Codex's spawn_agent returns at once
    const waited = subagent("s2", now - 10 * MIN, { name: "Read the parser", state: "completed" }, { endedAt: now - 2 * MIN }) // Claude Code's Task waits for it
    const told = subagent("s3", now - 10 * MIN, { name: "check", state: "failed", lastAt: now - 3 * MIN })
    const [node] = harness(sourceOf({ now, records: [lead], items: { lead: [spawned, waited, told] } }))
    expect(node!.children.map(c => stateText(c, now))).toEqual(["finished", "finished 2m ago", "failed 3m ago"])
  })
  test("records that name each other as their lead do not loop", () => {
    const now = Date.now()
    const a = record("a", now, { parentId: "b", status: "working" }), b = record("b", now, { parentId: "a", status: "working" })
    const nodes = harness(sourceOf({ now, records: [a, b] }))
    expect(nodes.length).toBeLessThanOrEqual(2)
  })
  test("a conversation whose turn ended works on while its subagent does, from when the subagent began", () => {
    const now = Date.now()
    const lead = record("lead", now, { title: "Survey the code", status: "idle", updatedAt: now - 2 * 60 * MIN })
    const w: World = { now, records: [lead], live: ["lead"], items: { lead: [asked("u", now - 3 * MIN, "survey"), subagent("s", now - 2 * MIN, { name: "Look through the parser", task: "Read src/parse" })] } }
    const [node] = harness(sourceOf(w))
    expect(node!.state).toBe("running"); expect(node!.word).toBe("between turns")
    expect(stateText(node!, now)).toBe("between turns 2m")
    expect(node!.doing).toBe("its subagents still at work")
    // a name with spaces is Claude Code's description of the task, which says enough by itself
    expect(node!.children[0]!.name).toBe("Look through the parser")
  })
  test("a collaboration run is listed with its steps, each with its agent's conversation under way", () => {
    const now = Date.now()
    const conv = record("c1", now, { title: "first", status: "working", runId: "r1" })
    const step = (id: string, status: StepState["status"], more: Partial<StepState> = {}): StepState => ({ id, agent: id, status, attempts: 1, rounds: 0, ...more })
    const run = { id: "r1", name: "Parallel, then compare", input: "compare", cwd: "/work/app", status: "running", startedAt: now - 3 * MIN, sessions: { first: "c1" }, worktrees: {}, messages: 0,
      steps: [step("first", "running", { sessionId: "c1", startedAt: now - 2 * MIN }), step("compare", "pending")] } as unknown as Run
    const nodes = harness(sourceOf({ now, records: [conv], runs: [run] }))
    expect(nodes.map(n => n.kind)).toEqual(["run"]) // the step's conversation is under its step, not listed twice
    expect(nodes[0]!.children.map(c => [c.name, stateText(c, now)])).toEqual([["first: first", "working 2m"], ["compare: compare", "not started"]])
  })
})

describe("what a token figure counts", () => {
  test("Claude Code counts a turn, Codex its whole conversation, and the lines say which", () => {
    expect(scopeOf("claude")).toBe("turn"); expect(scopeOf("codex")).toBe("all"); expect(scopeOf("openai")).toBe("all")
    const now = Date.now()
    const claude = harness(sourceOf(busyHarness(now, "claude")))[0]!
    expect(claude.tokens).toBe("1.4k out this turn")
    expect(claude.context).toBe("17%")
    const codex = harness(sourceOf(busyHarness(now, "codex")))[0]!
    expect(codex.tokens).toBe("1.4k out in all")
  })
  test("the line of totals puts a lead's figures beside its helpers' and its subagents', and says what each counts", () => {
    const now = Date.now()
    // a real Claude Code run: 1,424 output tokens for the conversation, 171,969 used by its subagent
    const claude = harness(sourceOf(busyHarness(now, "claude")))[0]!
    expect(claude.total).toBe("together 2.0k out as each agent counts it over 2 conversations, and 172k tokens used by 1 subagent")
    const alone = harness(sourceOf({ now, records: [record("solo", now, { provider: "claude", status: "working", usage: { outputTokens: 1424 } })], items: { solo: [subagent("s", now - 1000, { name: "Explore the repo", tokens: 171_969 })] } }))[0]!
    expect(totalOf(alone)).toBe("together 1.4k out this turn, and 172k tokens used by 1 subagent")
    expect(alone.children[0]!.tokens).toBe("172k tokens")
  })
})

describe("the tree laid out for a width", () => {
  const widths = [38, 60, 79, 119, 199]
  for (const width of widths) test(`at ${width} columns no row is wider than the pane, and nothing is cut without its mark`, () => {
    const now = Date.now(), rows = shown(busyHarness(now), width)
    expect(rows.length).toBeGreaterThan(4)
    for (const row of rows) { expect(Bun.stringWidth(row)).toBeLessThanOrEqual(width); expect(row).not.toContain("—") }
  })
  test("a wide pane has a row a node in columns under their names; a narrow one gives each node the room of two rows", () => {
    const now = Date.now(), w = busyHarness(now)
    const wide = harnessLines(harness(sourceOf(w)), 199, now)
    expect(wide.heads?.map(s => s.text).join("")).toMatch(/Agent\s+Who\s+State\s+Doing now\s+Last output\s+Tokens\s+Context/)
    expect(wide.lines.filter(l => l.first).length).toBe(5)
    const lead = wide.lines.find(l => l.node?.name === "Fix the flaky build")!.segs.map(s => s.text).join("")
    expect(lead).toMatch(/Fix the flaky build\s+Codex · gpt-5\s+working 1m 5s\s+running bun test for 8s; 1 subagent working\s+3s ago\s+1\.4k out in all\s+17%/)
    const narrow = harnessLines(harness(sourceOf(w)), 79, now)
    expect(narrow.heads).toBeUndefined()
    const rows = narrow.lines.map(l => l.segs.map(s => s.text).join(""))
    const at = rows.findIndex(r => r.includes("sweep_a"))
    expect(rows[at]).toMatch(/├─ ◐ sweep_a: Scan the build logs.*working 50s$/)
    expect(rows[at + 1]).toMatch(/│ +Reading build\.log, 3 failures so far · last output 4s ago\s+172k tokens$/)
    expect(rows.some(r => r.includes("Σ together"))).toBe(true)
  })
})

describe("a collaboration step's times", () => {
  const at = (h: number, m: number, s: number) => new Date(2026, 11, 5, h, m, s).getTime()
  const step = (more: Partial<StepState>): StepState => ({ id: "review", agent: "claude", status: "completed", attempts: 1, rounds: 0, ...more })
  test("a step that ended says how long it took, from when to when", () => {
    expect(stepLine(step({ startedAt: at(10, 2, 13), endedAt: at(10, 5, 25) }), 60)).toBe("completed · took 3m 12s · 10:02:13 to 10:05:25")
  })
  test("a step at work says how long so far and since when; one not begun says only that", () => {
    expect(stepLine(step({ status: "running", startedAt: at(10, 5, 0), endedAt: at(10, 1, 0) }), 60, at(10, 6, 2))).toBe("running · 1m 2s so far · since 10:05:00")
    expect(stepLine(step({ status: "pending" }), 60)).toBe("pending")
  })
  test("a time is whole or left out, and what went wrong is cut to the room that is left", () => {
    const failed = step({ status: "failed", startedAt: at(10, 2, 13), endedAt: at(10, 2, 40), attempts: 2, error: "the agent process ended before the turn finished" })
    // another attempt is worth more than the clock: the times give way first
    expect(stepLine(failed, 30)).toBe("failed · took 27s · attempt 2")
    expect(stepLine(failed, 90)).toBe("failed · took 27s · attempt 2 · 10:02:13 to 10:02:40 · the agent process ended before the…")
  })
})

test("a background job's last line of output is read from the end of its file, with when the file was last written", () => {
  const path = join(home, "train.log")
  writeFileSync(path, "epoch 1 loss 0.9\nepoch 2 loss 0.7\n\x1b[32mepoch 3 loss 0.5\x1b[0m\n")
  const tail = jobTail(path)!
  expect(tail.line).toBe("epoch 3 loss 0.5"); expect(tail.at).toBeGreaterThan(0)
  expect(jobTail(join(home, "no-such.log"))).toBeUndefined()
})

// ── on screen ───────────────────────────────────────────────────────────────────────────────────────────────────

/** Just enough of the application around a pane: a Lab of the world given, and a workspace that records what it was asked. */
function fakeApp(w: World) {
  const sessions = sessionsOf(w)
  const calls = { opened: [] as unknown[][], readable: [] as unknown[], toasts: [] as string[], inbox: 0 }
  const lab: any = {
    bus: { subscribe: () => () => {}, version: () => 0 },
    config: { limits: { max_quiet_minutes: 0 } },
    attention: [],
    recentSessions: () => w.records,
    activeSessions: () => [...sessions.values()].filter(s => w.live?.includes(s.record.id) || s.record.status === "working" || s.record.status === "waiting"),
    session: (id: string) => sessions.get(id),
    providers: new Map([["codex", { name: "Codex" }], ["claude", { name: "Claude Code" }]]),
    attentionFor: () => [], openAttention: () => [],
  }
  const tab = { id: "t1", name: "app", cwd: "/work/app" }
  const app: any = {
    lab, keys: {}, collab: { list: () => w.runs ?? [] },
    helpers: { active: () => undefined, running: () => [] },
    workspace: {
      state: { tabs: [tab], active: "t1" }, tab, focused: undefined, allPanes: () => [], sessionsIn: () => ["lead", "helper"],
      openSession: (...a: unknown[]) => { calls.opened.push(a); return undefined },
      openReadable: (content: unknown) => { calls.readable.push(content); return { id: "p9", content } },
      switchTab: () => {}, focus: () => {}, newTab: () => {}, moveTabTo: () => {},
    },
    did: (r: unknown) => !(r && typeof r === "object" && "refused" in r),
    toast: (text: string) => calls.toasts.push(text), open: () => { calls.inbox++ }, close: () => {},
  }
  return { app, calls }
}

describe("the Agents pane on screen", () => {
  async function pane(width: number, height: number, w = busyHarness(Date.now())) {
    const { app, calls } = fakeApp(w)
    const t = await draw(<AppContext.Provider value={app}><ActiveContext.Provider value={true}><box width={width} height={height}><AgentsPane width={width} height={height} /></box></ActiveContext.Provider></AppContext.Provider>, width, height)
    return { ...t, calls, down: () => t.press(() => t.mockInput.pressArrow("down")), enter: () => t.press(() => t.mockInput.pressEnter()) }
  }
  test("at 80x24 every agent can be read: who, its state and time, what it does, when it last said anything, its tokens", async () => {
    const t = await pane(80, 22)
    const screen = t.text()
    expect(screen).toContain("2 working · 1 subagent · 1 background job")
    expect(screen).toContain("the last hour")
    expect(screen).toMatch(/▸◐ Fix the flaky build · Codex · gpt-5\s+working 1m [5-6]s/)
    expect(screen).toContain("1.4k out in all · 17% of context")
    expect(screen).toMatch(/├─ ◐ sweep_a: Scan the build logs/)
    expect(screen).toMatch(/Reading build\.log, 3 failures so far · last output [4-5]s ago\s+172k tokens/)
    expect(screen).toMatch(/└─ ◐ sleep 20 && echo done · background job\s+running 2[0-1]s/)
    expect(screen).toContain("Σ together 2.0k out in all over 2 conversations")
    expect(screen).toContain("  and 172k tokens used by 1 subagent") // a total too long for one row is said in its parts
    expect(screen).toMatch(/✓|·/) // the conversation that ended is still listed
    expect(screen).toContain("⏎ open the conversation")
    for (const row of t.lines()) expect(row).not.toContain("—")
  })
  test("at 200x60 it is a table, read across", async () => {
    const t = await pane(200, 58)
    const screen = t.text()
    expect(screen).toMatch(/Agent\s+Who\s+State\s+Doing now\s+Last output\s+Tokens\s+Context/)
    expect(screen).toMatch(/sweep_a: Scan the build logs for the failing test\s+subagent\s+working 5[0-1]s\s+Reading build\.log, 3 failures so far\s+[4-5]s ago\s+172k tokens/)
  })
  test("Enter on a subagent opens the conversation whose agent started it, and on a run its collaboration pane", async () => {
    const t = await pane(100, 30)
    await t.down(); await t.down() // the helper, then the subagent
    expect(t.text()).toMatch(/▸.*sweep_a/)
    await t.enter()
    expect(t.calls.opened).toEqual([["lead", "split"]])
    const now = Date.now()
    const run = { id: "r1", name: "Parallel, then compare", input: "x", cwd: "/work/app", status: "running", startedAt: now - MIN, sessions: {}, worktrees: {}, messages: 0, steps: [] } as unknown as Run
    const r = await pane(100, 30, { now, records: [], runs: [run] })
    expect(r.text()).toContain("⏎ open the collaboration")
    await r.enter()
    expect(r.calls.readable).toEqual([{ type: "activity", runId: "r1" }])
  })
  test("with nothing in the last hour it says what it would show", async () => {
    const t = await pane(80, 22, { now: Date.now(), records: [] })
    expect(t.text()).toContain("nothing at work now")
    expect(t.text().replace(/\s+/g, " ")).toContain("Nothing has worked in the last hour.")
  })
})

describe("the tab bar and the Inbox", () => {
  test("the tab bar counts a conversation and its subagents apart", async () => {
    const { app, calls } = fakeApp(busyHarness(Date.now()))
    const t = await draw(<AppContext.Provider value={app}><TabBar width={120} /></AppContext.Provider>, 120, 1)
    expect(t.text()).toContain("◐ 2 running · 1 subagent · 1 job")
    const narrow = await draw(<AppContext.Provider value={app}><TabBar width={50} /></AppContext.Provider>, 50, 1)
    expect(narrow.text()).toContain("◐ 2 running")
    expect(narrow.text()).not.toContain("1 job")
    expect(calls.inbox).toBe(0)
  })
  async function inbox(W: number, H: number, w: World) {
    const { app } = fakeApp(w)
    return draw(<AppContext.Provider value={app}><Inbox W={W} H={H} /></AppContext.Provider>, W, H)
  }
  test("under a conversation in Working, its subagents and background jobs, with what each said and how long it has run", async () => {
    const now = Date.now()
    for (const [W, H] of [[80, 24], [120, 36]] as const) {
      const t = await inbox(W, H, busyHarness(now))
      const screen = t.text()
      expect(screen).toContain("2 working · 1 subagent · 1 background job")
      expect(screen).toMatch(/◐ Working\s+bun test\s+Fix the flaky build/)
      expect(screen).toMatch(/├─ ◐ sweep_a: Scan the build logs/)
      expect(screen).toContain("last said: Reading build.log")
      expect(screen).toContain("172k tokens")
      expect(screen).toMatch(/└─ \$ sleep 20 && echo done/)
      expect(screen).toContain("output in /work/app/out/sleep.log")
      for (const row of t.lines()) expect(row).not.toContain("—")
    }
  })
  test("a conversation whose turn ended is in Working while its subagent works, and says so", async () => {
    const now = Date.now()
    const lead = record("lead", now, { title: "Survey the code", status: "idle" })
    const t = await inbox(100, 30, { now, records: [lead], live: ["lead"], items: { lead: [asked("u", now - 3 * MIN, "survey"), subagent("s", now - 2 * MIN, { name: "Look through the parser" })] } })
    expect(t.text()).toMatch(/◐ Working\s+Between turns, 1 subagent at work\s+Survey the code\s+2m/)
    expect(t.text()).toContain("1 subagent")
  })
})
