// Functional tests of the compute manager's flow, without models: Rogue Scientist's own loop (src/boot.ts), its
// record and its command line run as they do in a live run, and the two places where a model would read something
// are recorded instead: what the compute manager is told (helpers.manager.tell) and what any other agent is told
// (lab.tell). The manager's and the paths' commands are run as the real command line, under their conversation ids.
// Each case is a fault a live run showed (Santa, 2026-12-18), written as what is expected to happen.
import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test"
import { mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { boot } from "../src/boot"
import { MANAGER_TITLE } from "../src/core/name"
import { availableParallelism } from "node:os"
import { decidedNow } from "../src/collab/manager"
import { asksOf, changeAsks, setManager, setShare, shareOf } from "../src/compute/share"
import { tempDir, until } from "./helpers"

const NAMES = ["ROGUESCIENTIST_HOME", "ROGUESCIENTIST_PROVIDERS", "ROGUESCIENTIST_DISCOVERY", "ROGUESCIENTIST_SIM_SPEED"] as const
const before = NAMES.map(name => process.env[name])
afterAll(() => { NAMES.forEach((name, i) => { if (before[i] === undefined) delete process.env[name]; else process.env[name] = before[i] }) })

type Core = ReturnType<typeof boot>
let home: string, cwd: string, core: Core
let toManager: Array<{ lead: string; text: string; asks?: string[] }>, toAgent: Array<{ to: string; text: string; from?: string }>, sent: Array<{ to: string; text: string; from?: string }>
/** Whether the manager takes what it is told, as one at work does; false as where none could be started. */
let managerTakes = true
let lead: string, manager: string

/** A conversation of the run with this status, as the record keeps it. */
function conversation(title: string, status: "working" | "idle", parentId?: string): string {
  const s = core.lab.createSession({ target: { provider: "sim" }, cwd, title, ...(parentId ? { parentId } : { space: "laboratory" as const }) })
  s.record.status = status
  core.store.saveSession(s.record)
  return s.record.id
}
/** A research path of the lead, with no machine, as a path starts. */
function path(name: string, status: "working" | "idle" = "working"): string {
  const id = conversation(`↳ ${name} · ${name}`, status, lead)
  setShare(core.store, id, { lead, path: name, machines: [], at: Date.now() })
  return id
}
/** The command line as an agent of the run runs it. */
async function compute(as: string, ...args: string[]) {
  const cli = Bun.spawn([join(import.meta.dir, "..", "bin", "roguescientist"), "compute", ...args], { cwd, env: { ...process.env, ROGUESCIENTIST_HOME: home, ROGUESCIENTIST_SESSION_ID: as }, stdout: "pipe", stderr: "pipe" })
  const [out, err, exit] = await Promise.all([new Response(cli.stdout).text(), new Response(cli.stderr).text(), cli.exited])
  return { out, err, exit }
}
const toldTo = (id: string) => [...toAgent, ...sent].filter(t => t.to === id).map(t => t.text)
const CORES = availableParallelism()
/** The status of a conversation, in the record and in the app, as its turns begin and end. */
function status(id: string, to: "working" | "idle") { const s = core.lab.session(id)!; s.record.status = to; core.store.saveSession(s.record) }

beforeEach(async () => {
  home = tempDir("roguescientist-flow-"); cwd = tempDir("roguescientist-flow-work-")
  Object.assign(process.env, { ROGUESCIENTIST_HOME: home, ROGUESCIENTIST_PROVIDERS: "sim", ROGUESCIENTIST_DISCOVERY: "off", ROGUESCIENTIST_SIM_SPEED: "200" })
  core = boot({ cwd, ui: true })
  core.workspace.bounds = { x: 0, y: 0, w: 200, h: 50 }
  toManager = []; toAgent = []; sent = []; managerTakes = true
  // the manager is there, and what it is told is recorded in place of its model reading it
  const helpers = core.helpers!
  // only where a real manager would take it: a Laboratory lead whose manager was not given up (takes)
  helpers.manager.tell = (leadId: string, text: string, asks?: string[]) => { if (!managerTakes || !helpers.manager.takes(leadId)) return false; toManager.push({ lead: leadId, text, ...(asks ? { asks } : {}) }); return true }
  core.lab.tell = (sessionId: string, text: string, opts: { from?: string } = {}) => { toAgent.push({ to: sessionId, text, ...(opts.from ? { from: opts.from } : {}) }) }
  // a message that would begin a turn of an agent, recorded in place of that turn
  core.lab.send = async (sessionId: string, text: string, opts: { from?: string } = {}) => { sent.push({ to: sessionId, text, ...(opts.from ? { from: opts.from } : {}) }) }
  lead = conversation("solve the puzzle", "idle")
  manager = conversation(MANAGER_TITLE, "idle", lead)
  setManager(core.store, lead, manager)
})
afterEach(async () => { await core.shutdown(); core.store.close() })

describe("the compute manager's flow, as a live run goes", () => {
  test("a path's ask reaches the manager when no pane shows the lead's chat, and the path reads the manager's answer", async () => {
    // the live run: the tab showed the lead's Board and Ideas, its chat was closed, and two asks reached nobody for 8 minutes
    expect(core.workspace.allPanes(core.workspace.tab).some(p => p.content.type === "session" && p.content.sessionId === lead)).toBe(false)
    const hub = path("hub-swap")
    const asking = compute(hub, "ask", "8 processes at once on this Mac, about 2 minutes", "--seconds", "20")
    await until(() => toManager.length === 1, 10_000)
    expect(toManager[0]!.lead).toBe(lead)
    expect(toManager[0]!.text).toStartWith('Path "hub-swap" asks you for compute: 8 processes at once on this Mac, about 2 minutes. It has: none.\nHow the paths stand now:\nhub-swap (at work): has none; runs now no job')
    // the manager answers with the command, and the path's waiting command prints it
    const given = await compute(manager, "allot", "hub-swap", "local:8", "--minutes", "3", "--say", "the 7 other cores stay free")
    expect(given.exit).toBe(0)
    const answer = await asking
    expect(answer.exit).toBe(0)
    expect(answer.out).toMatch(/^You were given: this computer \(8 cores\), until \d\d:\d\d\./)
    expect(answer.out).toContain("The compute manager says: the 7 other cores stay free")
    // told once: the answered ask is not said to the manager again
    await Bun.sleep(3200)
    expect(toManager).toHaveLength(1)
    // the lead was told nothing of it
    expect(toldTo(lead)).toEqual([])
  }, 40_000)

  test("an ask a path left open before it ended is closed and told to nobody, and of a path that asked again only the newest is told", async () => {
    // the live run: after a restart an ask left open an hour and a half before was told, and the manager gave Kaggle
    // for 50 minutes to a path that ran nothing; two waiting paths had asked five times, one of them in two sizes
    const ended = path("scratch-build", "idle"), hub = path("hub-swap")
    const at = Date.now()
    changeAsks(core.store, lead, () => [
      { id: "old", from: ended, path: "scratch-build", text: "6 local cores for the pool search, about 50 minutes", at: at - 90 * 60_000 },
      { id: "h1", from: hub, path: "hub-swap", text: "12 processes at once, about 10 minutes", at: at - 8 * 60_000 },
      { id: "h2", from: hub, path: "hub-swap", text: "8 at a time is fine, about 10 minutes", at: at - 5 * 60_000 },
    ])
    await until(() => toManager.length === 1, 10_000)
    const told = toManager[0]!
    expect(told.text).toStartWith('Path "hub-swap" asks you for compute: 8 at a time is fine, about 10 minutes. It has: none.')
    expect(told.text).not.toContain("12 processes")
    expect(told.text).not.toContain("pool search")
    expect(told.asks).toEqual(["h1", "h2"])
    const asks = asksOf(core.store, lead)
    expect(asks.find(a => a.id === "old")?.closedAt).toBeNumber()
    expect(asks.filter(a => a.toldAt).map(a => a.id)).toEqual(["h1", "h2"])
    // and the manager can give that ended path nothing, while it may take back what it held
    const refused = await compute(manager, "allot", "scratch-build", "kaggle", "--minutes", "50")
    expect(refused.exit).not.toBe(0)
    expect(refused.err).toContain('"scratch-build" is not at work: it has ended, and runs nothing.')
    expect(shareOf(core.store, ended)!.share.machines).toEqual([])
  }, 40_000)

  // Santa, r14, 2026-12-19: a path given Kaggle sent 14 jobs of one core each at once, and Kaggle refused 5 ("Maximum batch
  // CPU session count of 5 reached"); each Kaggle job has 4 cores. Neither the path nor the manager had been told.
  test("a path given Kaggle is told what one job there holds and how many run at once", async () => {
    const hub = path("pool-lns")
    const asking = compute(hub, "ask", "14 single-core shards, about 10 minutes", "--seconds", "20")
    await until(() => toManager.length === 1, 10_000)
    expect((await compute(manager, "allot", "pool-lns", "kaggle", "--minutes", "10")).exit).toBe(0)
    const answer = (await asking).out
    expect(answer).toStartWith("You were given: Kaggle")
    expect(answer).toContain('On Kaggle: Each job there has a machine of 4 processor cores to itself, and Kaggle runs at most 5 jobs on processors at once: more are refused ("Maximum batch CPU session count of 5 reached").')
  }, 40_000)

  test("a path at work hears at once, and once, when the manager changes its machines unasked, and not when the manager repeats its answer", async () => {
    const hub = path("hub-swap")
    const asking = compute(hub, "ask", "6 runs at once, about 3 minutes", "--seconds", "20")
    await until(() => toManager.length === 1, 10_000)
    expect((await compute(manager, "allot", "hub-swap", "local:6", "--minutes", "3")).exit).toBe(0)
    expect((await asking).out).toMatch(/^You were given: this computer \(6 cores\)/)
    // the live run: the manager ran the same answer twice, four seconds apart, and the path was told it as a change
    expect((await compute(manager, "allot", "hub-swap", "local:6", "--minutes", "3")).exit).toBe(0)
    await Bun.sleep(3200)
    expect(toldTo(hub)).toEqual([])
    // a change the path did not ask for: said to it at once, from the manager, and once
    expect((await compute(manager, "allot", "hub-swap", "local:2", "--minutes", "3", "--say", "two now, ask again for more")).exit).toBe(0)
    await until(() => toldTo(hub).length === 1, 10_000)
    expect(toldTo(hub)[0]).toMatch(/^The compute manager changed this path's machines at \d\d:\d\d, and not on an ask of yours: it now has this computer \(2 cores\) until \d\d:\d\d\. It says: two now, ask again for more\./)
    expect(toAgent.find(t => t.to === hub)?.from).toBe("the compute manager")
    await Bun.sleep(3200)
    expect(toldTo(hub)).toHaveLength(1)
    expect(toldTo(lead)).toEqual([])
  }, 40_000)

  test("a path at work hears once when the time its machines were given for is over, and a path that has ended hears nothing", async () => {
    const hub = path("hub-swap"), ended = path("near-cap", "idle")
    const at = Date.now()
    setShare(core.store, hub, { lead, path: "hub-swap", machines: [{ id: "local", cores: 6 }], at: at - 4 * 60_000, changedAt: at - 4 * 60_000, until: at - 60_000, asked: true })
    setShare(core.store, ended, { lead, path: "near-cap", machines: [{ id: "local", cores: 4 }], at: at - 4 * 60_000, changedAt: at - 4 * 60_000, until: at - 60_000, asked: true })
    await until(() => toldTo(hub).length === 1, 10_000)
    expect(toldTo(hub)[0]).toMatch(/^The machines this path was given for its last piece of work \(local:6\) were free again at \d\d:\d\d, the time they were given for\. It holds none now\./)
    expect(toldTo(hub)[0]).toEndWith("With nothing ready to run, this needs no answer.")
    await Bun.sleep(3200)
    expect(toldTo(hub)).toHaveLength(1)
    expect(toldTo(ended)).toEqual([])
    // the path reads the same with its next command, and a job is refused until it asks
    const refused = await compute(hub, "submit", "--", "true")
    expect(refused.exit).not.toBe(0)
    expect(refused.err).toContain("were free again at")
  }, 40_000)

  test("every agent can read how compute stands: the manager, each path, and the lead when it chooses to", async () => {
    // "everything needs to know what is going on, at least have the ability to access it" (the person, 2026-12-18)
    const hub = path("hub-swap"), anneal = path("anneal")
    expect((await compute(manager, "allot", "hub-swap", "local:8", "--minutes", "10", "--say", "8 now")).exit).toBe(0)
    for (const who of [manager, anneal, lead]) {
      const read = await compute(who, "shares")
      expect(read.exit).toBe(0)
      expect(read.out).toMatch(/hub-swap \(at work\): has local:8 until \d\d:\d\d; runs now no job/)
      expect(read.out).toContain("anneal (at work): has none; runs now no job")
    }
    // a path reads its own, and what the manager said with it
    const mine = await compute(hub, "mine")
    expect(mine.exit).toBe(0)
    expect(mine.out).toContain("this computer (8 cores)")
    // reading is no ask: nothing was said to the manager or to any agent
    await Bun.sleep(1800)
    expect(toManager).toEqual([]); expect(toAgent).toEqual([])
  }, 40_000)

  test("an ask told to the manager of an earlier Rogue Scientist and not answered is told again after a restart", async () => {
    // the live run: an ask said five seconds before a restart stood open after it
    const hub = path("hub-swap")
    changeAsks(core.store, lead, () => [{ id: "before", from: hub, path: "hub-swap", text: "6 runs at once, about 3 minutes", at: Date.now() - 60_000, toldAt: Date.now() - 55_000 }])
    await until(() => toManager.length === 1, 10_000)
    expect(toManager[0]!.text).toStartWith('Path "hub-swap" asks you for compute: 6 runs at once, about 3 minutes.')
    // told now, it is not told again by this one
    await Bun.sleep(3200)
    expect(toManager).toHaveLength(1)
  }, 40_000)

  test("what the manager gives is what a path's jobs may use, and what it takes back is said to the path at once", async () => {
    const hub = path("hub-swap")
    // before an answer, no job: the path is told to ask
    const early = await compute(hub, "submit", "--", "true")
    expect(early.exit).not.toBe(0)
    expect(early.err).toContain('This path ("hub-swap") holds no machine yet.')
    const asking = compute(hub, "ask", "4 runs on this Mac, about 5 minutes", "--seconds", "20")
    await until(() => toManager.length === 1, 10_000)
    await compute(manager, "allot", "hub-swap", "local:4", "--minutes", "5")
    expect((await asking).exit).toBe(0)
    // inside what it was given a job starts, outside it nothing does
    const inside = await compute(hub, "submit", "--json", "--", process.execPath, "-e", "console.log(1)")
    expect(inside.exit).toBe(0); expect(JSON.parse(inside.out).provider).toBe("local")
    const outside = await compute(hub, "submit", "--runtime", "kaggle", "--", "true")
    expect(outside.exit).not.toBe(0)
    expect(outside.err).toContain("Kaggle is not in the compute this path")
    expect(outside.err).toContain("Nothing was started.")
    // taken back with no ask: the path hears it at once, and its next job is refused
    expect((await compute(manager, "allot", "hub-swap", "none")).exit).toBe(0)
    await until(() => toldTo(hub).length === 1, 10_000)
    expect(toldTo(hub)[0]).toMatch(/^The compute manager changed this path's machines at \d\d:\d\d, and not on an ask of yours: it now has no machine\./)
    expect((await compute(hub, "submit", "--", "true")).exit).not.toBe(0)
    expect(toldTo(lead)).toEqual([])
  }, 40_000)

  test("more cores given than this computer has is said as a fact with the answer and with the next ask, and nothing refuses it", async () => {
    // the first run with a manager gave an ask 6 cores when 13 of the 15 were held, with no look at what stood given
    const a = path("anneal"), b = path("bands"), c = path("cedar")
    expect((await compute(manager, "allot", "anneal", `local:${CORES - 2}`, "--minutes", "30")).exit).toBe(0)
    const over = await compute(manager, "allot", "bands", "local:5", "--minutes", "30")
    expect(over.exit).toBe(0)
    expect(over.out).toContain(`This computer has ${CORES} cores: ${CORES + 3} are given to the 3 paths at work, 3 more than it has.`)
    changeAsks(core.store, lead, () => [{ id: "c1", from: c, path: "cedar", text: "2 runs, about 10 minutes", at: Date.now() }])
    await until(() => toManager.length === 1, 10_000)
    expect(toManager[0]!.text).toContain(`This computer has ${CORES} cores: ${CORES + 3} are given to the 3 paths at work, 3 more than it has.`)
    expect(toManager[0]!.text).toMatch(new RegExp(`anneal \\(at work\\): has local:${CORES - 2} until \\d\\d:\\d\\d`))
    void a; void b
  }, 40_000)

  test("machines whose time is over, or whose path has ended, are free for the next path that asks, as the manager reads it", async () => {
    const a = path("anneal"), b = path("bands"), gone = path("old-search", "idle")
    const at = Date.now()
    setShare(core.store, a, { lead, path: "anneal", machines: [{ id: "local", cores: 10 }], at: at - 20 * 60_000, changedAt: at - 20 * 60_000, until: at - 60_000, asked: true })
    // given with no time, before decision 94, to a path that has ended since
    setShare(core.store, gone, { lead, path: "old-search", machines: [{ id: "local", cores: 6 }, { id: "kaggle" }], at: at - 90 * 60_000 })
    changeAsks(core.store, lead, () => [{ id: "b1", from: b, path: "bands", text: "10 runs at once, about 15 minutes", at }])
    await until(() => toManager.length === 1, 10_000)
    expect(toManager[0]!.text).toContain("anneal (at work): has none; runs now no job")
    expect(toManager[0]!.text).toContain(`This computer has ${CORES} cores: 0 are given to the 2 paths at work, ${CORES} are given to none.`)
    expect(toManager[0]!.text).toContain("Ended, and running nothing: old-search.")
    expect(toManager[0]!.text).toContain("Given to no path at work: ")
    const given = await compute(manager, "allot", "bands", "local:10", "--minutes", "15")
    expect(given.out).toContain(`This computer has ${CORES} cores: 10 are given to the 2 paths at work, ${CORES - 10} are given to none.`)
  }, 40_000)

  test("asks of several paths that come together are one turn of the manager, each path's newest, and each is answered by its own allot", async () => {
    const a = path("anneal"), b = path("bands")
    const at = Date.now()
    const asking = [compute(a, "ask", "6 runs at once, about 10 minutes", "--seconds", "20"), compute(b, "ask", "2 runs at once, about 30 minutes", "--seconds", "20")]
    await until(() => asksOf(core.store, lead).length === 2, 10_000)
    await until(() => toManager.length >= 1 && asksOf(core.store, lead).every(x => x.toldAt), 10_000)
    // both reach it, in at most two messages; where they came in one look, in one message
    const all = toManager.map(t => t.text).join("\n")
    expect(all).toContain('Path "anneal" asks you for compute: 6 runs at once, about 10 minutes.')
    expect(all).toContain('Path "bands" asks you for compute: 2 runs at once, about 30 minutes.')
    expect(toManager.flatMap(t => t.asks ?? []).sort()).toEqual(asksOf(core.store, lead).map(x => x.id).sort())
    await compute(manager, "allot", "anneal", "local:6", "--minutes", "10")
    await compute(manager, "allot", "bands", "local:2", "--minutes", "30")
    const [ra, rb] = await Promise.all(asking)
    expect(ra!.out).toMatch(/^You were given: this computer \(6 cores\), until/)
    expect(rb!.out).toMatch(/^You were given: this computer \(2 cores\), until/)
    expect(asksOf(core.store, lead).every(x => x.answeredAt && x.answeredAt >= at)).toBe(true)
    // the answers were each path's own: no news to either
    await Bun.sleep(1800)
    expect(toldTo(a)).toEqual([]); expect(toldTo(b)).toEqual([])
  }, 40_000)

  test("where no manager can work, an ask reaches the one that leads as a message from that path, and waits while it is in a turn", async () => {
    managerTakes = false
    const hub = path("hub-swap")
    status(lead, "working")
    changeAsks(core.store, lead, () => [{ id: "h1", from: hub, path: "hub-swap", text: "8 runs at once, about 10 minutes", at: Date.now() }])
    await Bun.sleep(3200)
    expect(sent).toEqual([])
    expect(asksOf(core.store, lead)[0]!.toldAt).toBeUndefined()
    status(lead, "idle")
    await until(() => sent.length === 1, 10_000)
    expect(sent[0]).toEqual({ to: lead, text: 'Path "hub-swap" asks you for compute: 8 runs at once, about 10 minutes. It has: none.', from: "path hub-swap" })
    expect(asksOf(core.store, lead)[0]!.toldAt).toBeNumber()
    expect(toManager).toEqual([])
  }, 40_000)

  test("outside the Laboratory, where no manager is, a path's ask reaches the one that leads as a message from that path", async () => {
    // it reached nobody there: the loop that passes asks on looked at Laboratory conversations only (2026-12-18)
    const general = conversation("a plain chat", "idle")
    core.lab.session(general)!.record.space = "general"; core.store.saveSession(core.lab.session(general)!.record)
    const p = conversation("↳ sweep · sweep", "working", general)
    setShare(core.store, p, { lead: general, path: "sweep", machines: [{ id: "local", cores: 2 }], at: Date.now() })
    const asking = compute(p, "ask", "4 more runs, about 10 minutes", "--seconds", "6")
    await until(() => sent.some(m => m.to === general), 10_000)
    expect(sent.find(m => m.to === general)).toEqual({ to: general, text: 'Path "sweep" asks you for compute: 4 more runs, about 10 minutes. It has: local:2.', from: "path sweep" })
    expect(toManager).toEqual([])
    await asking
  }, 40_000)

  test.skipIf(process.platform !== "darwin")("programs a path runs in its own shell are measured and read by the manager with the next ask", async () => {
    // the live run: a path given 12 cores ran 12 programs with xargs, outside jobs, and the manager took 6 of them
    // away from it on "runs now no job"
    const hub = path("hub-swap")
    // as under an agent: a process that carries the path's id, and under it a program of the system, whose
    // environment macOS does not show (a test found such a program counted for nobody)
    const busy = Bun.spawn([process.execPath, "-e", "const c = Bun.spawn(['/usr/bin/yes'], { stdout: 'ignore' }); process.on('SIGTERM', () => { c.kill(); process.exit(0) }); await new Promise(() => {})"], { stdout: "ignore", env: { ...process.env, ROGUESCIENTIST_SESSION_ID: hub } })
    try {
      await Bun.sleep(2000)
      const asking = compute(hub, "ask", "4 more runs, about 5 minutes", "--seconds", "20")
      await until(() => toManager.length === 1, 10_000)
      expect(toManager[0]!.text).toMatch(/hub-swap \(at work\): has none; runs now no job; measured now, the programs it started keep \d+\.\d cores? busy, \d+\.\d of them in 1 program of its own shell, outside jobs/)
      await compute(manager, "allot", "hub-swap", "none")
      await asking
    } finally { busy.kill() }
  }, 40_000)

  test("the person sees in the Compute pane a path that waits for its answer, and then what it was given", async () => {
    const hub = path("hub-swap")
    expect(decidedNow(core.lab, cwd)?.decisions).toEqual([])
    const asking = compute(hub, "ask", "8 runs at once, about 3 minutes", "--seconds", "20")
    await until(() => toManager.length === 1, 10_000)
    expect(decidedNow(core.lab, cwd)?.decisions).toEqual([{ path: "hub-swap", sessionId: hub, waits: true }])
    await compute(manager, "allot", "hub-swap", "local:8", "--minutes", "3")
    await asking
    expect(decidedNow(core.lab, cwd)?.decisions).toEqual([{ path: "hub-swap", sessionId: hub, machines: "local:8" }])
    // a path that ended is no row there
    status(hub, "idle")
    expect(decidedNow(core.lab, cwd)?.decisions).toEqual([])
  }, 40_000)

  test("the manager reads with an ask how a path's jobs of the last hour came out where any failed, and why the latest did", async () => {
    // the live run: the manager gave Kaggle sixteen times while none of the five Kaggle jobs completed, and read nothing of it
    const hub = path("hub-swap")
    const at = Date.now()
    const job = (id: string, status: string, ago: number, error?: string) => {
      mkdirSync(join(home, "compute", "jobs", id), { recursive: true })
      writeFileSync(join(home, "compute", "jobs", id, "record.json"), JSON.stringify({ id, name: id, provider: "kaggle", runtimeId: "kaggle", project: cwd, argv: ["true"], sessionId: hub, status, createdAt: at - ago - 60_000, startedAt: at - ago - 50_000, endedAt: at - ago, ...(error ? { error } : {}), outputDir: join(home, "out", id), logPath: join(home, "out", id, "log"), inputs: [], outputs: [] }))
    }
    job("job-a", "failed", 30 * 60_000, "Command exited with code 2.")
    job("job-b", "completed", 20 * 60_000)
    job("job-c", "failed", 5 * 60_000, "Missing or invalid artifact: out (roguescientist compute logs job-c has what it printed)")
    const asking = compute(hub, "ask", "4 runs on Kaggle, about 20 minutes", "--seconds", "20")
    await until(() => toManager.length === 1, 10_000)
    expect(toManager[0]!.text).toContain("hub-swap (at work): has none; runs now no job")
    expect(toManager[0]!.text).toContain("2 of its 3 Kaggle jobs of the last hour failed, the latest: Missing or invalid artifact: out")
    await compute(manager, "allot", "hub-swap", "none")
    expect((await asking).exit).toBe(0)
  }, 40_000)
})
