import { expect, test } from "bun:test"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { testRender } from "@opentui/react/test-utils"
import { act, type ReactNode } from "react"
import type { ComputeService } from "../src/compute/service"
import type { ComputeJob, ComputeRequest, ComputeResource, ComputeRuntime } from "../src/compute/types"
import { ComputePane } from "../src/ui/compute-pane"
import { TICK_MS, givenLine, intentLine, stoppedSays } from "../src/ui/compute-glance"
import { decisionsOf } from "../src/collab/manager"
import { MANAGER_TITLE } from "../src/core/name"
import { AppContext, type App } from "../src/ui/context"

async function draw(compute: Partial<ComputeService>, cwd: string, run: (view: {
  step(task: () => unknown): Promise<void>
  key(name: string): Promise<void>
  screen(): string
  prompt(): Parameters<App["prompt"]>[0] | undefined
  confirm(): Parameters<App["confirm"]>[0] | undefined
}) => Promise<void>, /** Stay on the glance the pane opens on. Otherwise the pages with the controls are opened first. */ glance = false, /** What else the app holds: the conversations, where a test needs them. */ more: Partial<App> = {}) {
  let prompt: Parameters<App["prompt"]>[0] | undefined
  let confirm: Parameters<App["confirm"]>[0] | undefined
  const app = {
    compute,
    prompt: (opened: Parameters<App["prompt"]>[0]) => { prompt = opened },
    confirm: (opened: Parameters<App["confirm"]>[0]) => { confirm = opened },
    toast: () => {},
    ...more,
  } as unknown as App
  const node: ReactNode = <AppContext.Provider value={app}><ComputePane cwd={cwd} width={80} height={31} /></AppContext.Provider>
  const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
  globals.IS_REACT_ACT_ENVIRONMENT = true
  let t!: Awaited<ReturnType<typeof testRender>>
  await act(async () => { t = await testRender(node, { width: 80, height: 31 }) })
  const step = async (task: () => unknown) => {
    await act(async () => { await task(); await Bun.sleep(20) })
    await t.renderOnce()
  }
  try {
    await step(() => {})
    if (!glance) await step(() => t.mockInput.pressKey("1"))
    await run({ step, key: name => step(() => t.mockInput.pressKey(name)), screen: () => t.captureCharFrame(), prompt: () => prompt, confirm: () => confirm })
  } finally {
    act(() => t.renderer.destroy())
  }
}

test("compute requires explicit Colab allocation approval before using the account", async () => {
  const resources: ComputeResource[] = [
    { id: "local", label: "Apple Silicon Mac", status: "available", cpuCount: 10, memoryBytes: 16 * 2 ** 30 },
    { id: "colab", label: "Google Colab", status: "available", balanceUnits: 12.5,
      accelerators: [{ id: "t4", label: "T4" }, { id: "a100", label: "A100", eligible: false }] },
  ]
  const runtimes: ComputeRuntime[] = []
  const allocations: [string, number][] = []
  await draw({
    discover: async () => resources,
    listJobs: () => [],
    listRuntimes: () => [...runtimes],
    allocate: async (accelerator, minutes) => {
      allocations.push([accelerator, minutes])
      const runtime: ComputeRuntime = { id: "roguescientist-test", provider: "colab", accelerator, status: "ready", createdAt: 1, deadlineAt: 120_001 }
      runtimes.push(runtime)
      return runtime
    },
    release: async () => (runtimes[0] = { ...runtimes[0]!, status: "releasing" }),
  }, "/tmp", async view => {
    expect(view.screen()).toContain("Apple Silicon Mac")
    expect(view.screen()).toContain("16.0 GiB RAM")
    expect(view.screen()).toContain("Balance 12.5 CU")
    expect(view.screen()).toContain("A100")
    await view.key("a")
    expect(view.prompt()?.onSubmit("0")).toContain("positive")
    await view.step(() => view.prompt()?.onSubmit("2"))
    expect(view.confirm()?.body).toContain("no hard compute-unit or dollar cap")
    expect(allocations).toEqual([])
    await view.step(() => view.confirm()?.onConfirm())
    expect(allocations).toEqual([["t4", 2]])
    expect(view.screen()).toContain("roguescientist-test")
    expect(view.screen()).toContain("Ready")
    await view.key("d")
    await view.step(() => view.confirm()?.onConfirm())
    expect(view.screen()).toContain("Releasing")
    expect(view.screen()).not.toContain("Released")
  })
})

test("compute shows real metric file values, worker logs, and artifacts for the submitted target", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "roguescientist-compute-pane-"))
  const job: ComputeJob = {
    id: "job-test", provider: "local", runtimeId: "local", project: cwd, name: "Train spiral",
    argv: ["python3", "train.py"], inputs: ["train.py"], outputs: ["model.pt"], status: "running", createdAt: 1,
    metricsPath: join(cwd, "metrics.jsonl"), logPath: join(cwd, "run.log"), outputDir: cwd,
  }
  writeFileSync(job.metricsPath, '{"epoch":1,"accuracy":0.75,"loss":0.9}\n{"epoch":2,"accuracy":0.83,"loss":0.6}\n')
  writeFileSync(join(cwd, "model.pt"), "checkpoint")
  const requests: ComputeRequest[] = []
  try {
    await draw({
      discover: async () => [{ id: "local", label: "Local machine", status: "available" }],
      listJobs: () => requests.length ? [{ ...job }] : [],
      listRuntimes: () => [],
      submit: async request => { requests.push(request); return job },
      logs: () => "epoch 2 written\n",
      artifacts: () => [{ path: "model.pt", absolutePath: join(cwd, "model.pt"), size: 10 }],
      stop: async () => { job.status = "cancelled"; return job },
    }, cwd, async view => {
      await view.key("n")
      expect(view.prompt()?.title).toBe("Run on this Mac")
      expect(view.prompt()?.onSubmit('{"argv":"python3"}')).toContain("JSON array")
      await view.step(() => view.prompt()?.onSubmit('{"argv":["python3","train.py"],"inputs":["train.py"],"outputs":["model.pt"]}'))
      // Board feed uses actual project files and repaints when its asynchronous read finishes.
      for (let i = 0; i < 10 && !view.screen().includes("accuracy 0.83"); i++) await view.step(() => {})
      expect(requests[0]).toMatchObject({ runtimeId: "local", project: cwd, inputs: ["train.py"], outputs: ["model.pt"] })
      expect(view.screen()).toContain("accuracy 0.83")
      await view.key("l")
      expect(view.screen()).toContain("epoch 2 written")
      await view.key("c")
      expect(view.screen()).toContain('["python3","train.py"]')
      expect(view.screen()).toContain("Inputs train.py")
      await view.key("a")
      expect(view.screen()).toContain("model.pt")
      await view.key("s")
      expect(view.confirm()?.title).toBe("Stop Train spiral?")
      await view.step(() => view.confirm()?.onConfirm())
      expect(view.screen()).toContain("Cancelled")
    })
  } finally { rmSync(cwd, { recursive: true, force: true }) }
})

test("Hugging Face requests a price and waits for approval before submitting one job", async () => {
  let launches = 0
  const quote = {flavor:"cpu-basic", image:"python:3.12-slim", namespace:"test-account", microUsdPerMinute:167}
  await draw({
    discover: async () => [{id:"hf",label:"Hugging Face Jobs",status:"available"}],
    listJobs: () => [], listRuntimes: () => [],
    quoteHf: async () => quote,
    submitApprovedHf: async (request, approval) => {
      expect(approval).toEqual(quote)
      expect(request.maxMinutes).toBe(2)
      launches++
      return {id:"job-test"} as ComputeJob
    },
  }, "/tmp", async view => {
    await view.key("h")
    const input = view.prompt()?.initial
    expect(input).toBeTruthy()
    await view.step(() => view.prompt()?.onSubmit(input!))
    expect(view.confirm()?.body).toContain("$0.000334")
    expect(view.confirm()?.body).toContain("test-account")
    expect(launches).toBe(0)
    await view.step(() => view.confirm()?.onConfirm())
    expect(launches).toBe(1)
  })
})

test("the Decision tab shows the saved reasons and the measured change", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "roguescientist-decision-pane-"))
  const job: ComputeJob = {
    id:"job-trial",name:"Squares comparison",provider:"local",runtimeId:"local",status:"completed",createdAt:1,project:cwd,
    argv:["python3","solver.py"],inputs:[],outputs:[],metricsPath:join(cwd,"metrics.jsonl"),logPath:join(cwd,"log"),outputDir:cwd,
    decision:{recordedAt:1,lead:{session:"lead",provider:"model",model:"lead-model"},helpers:[],modelReason:"Direct geometry check",
      machine:{id:"local",label:"Local machine",status:"available"},machineReason:"Fits in CPU memory",baseline:{job:"job-base",score:9},direction:"min"},
    outcome:{status:"improved",score:7,improvement:2},
  }
  try {
    await draw({root:cwd,discover:async()=>[],listRuntimes:()=>[],listJobs:()=>[job]}, cwd, async view => {
      await view.key("3")
      await view.key("d")
      expect(view.screen()).toContain("Worked alone")
      expect(view.screen()).toContain("Direct geometry check")
      expect(view.screen()).toContain("Fits in CPU memory")
      expect(view.screen()).toContain("improved · local score 7 · improvement 2")
    })
  } finally { rmSync(cwd,{recursive:true,force:true}) }
})

test("a stopped job's row says why it stopped, and shorter where the row is narrow", () => {
  // every stop read "stopped" alike, and the person could not tell their own Ctrl+C from a goal's end or an agent's choice (2026-12-18)
  expect(stoppedSays({ stoppedBy: "goal" }, 31)).toBe("stopped: goal ended")
  expect(stoppedSays({ stoppedBy: "agent" }, 22)).toBe("stopped by agent")
  expect(stoppedSays({ stoppedBy: "person" }, 22)).toBe("stopped by you")
  expect(stoppedSays({ stoppedBy: "quit" }, 22)).toBe("stopped at quit")
  expect(stoppedSays({ stoppedBy: "time" }, 22)).toBe("stopped: time limit")
  expect(stoppedSays({ stoppedBy: "machine" }, 22)).toBe("stopped: machine gone")
  expect(stoppedSays({ stoppedBy: "goal" }, 14)).toBe("goal ended")
  expect(stoppedSays({ stoppedBy: "agent" }, 14)).toBe("agent stopped")
  // a stop whose asker is not known, as every job stopped before this was kept, says only that it stopped
  expect(stoppedSays({}, 31)).toBe("stopped")
})

test("the last jobs say why each stopped job stopped", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "roguescientist-glance-stopped-"))
  const now = Date.now()
  const job = (id: string, name: string, more: Partial<ComputeJob>): ComputeJob => ({
    id, name, provider: "local", runtimeId: "local", project: cwd, argv: ["python3", "x.py"], inputs: [], outputs: [], status: "cancelled", createdAt: now - 600_000,
    startedAt: now - 300_000, endedAt: now - 200_000, metricsPath: join(cwd, "metrics.jsonl"), logPath: join(cwd, "log"), outputDir: cwd, ...more,
  })
  const jobs = [job("j3", "Walk the grid", { stoppedBy: "goal" }), job("j2", "Merge the runs", { stoppedBy: "agent" }), job("j1", "Old stop", {})]
  try {
    await draw({ discover: async () => [{ id: "local", label: "Apple Silicon Mac", status: "available", cpuCount: 10, memoryBytes: 16 * 2 ** 30 }], listJobs: () => jobs, listRuntimes: () => [], whyFailed: () => undefined }, cwd, async view => {
      await view.step(() => Bun.sleep(300))
      const screen = view.screen()
      expect(screen).toContain("3 stopped")
      expect(screen).toMatch(/Walk the grid\s+.*(stopped: goal ended|goal ended)/); expect(screen).toMatch(/Merge the runs\s+.*(stopped by agent|agent stopped)/)
      expect(screen).toMatch(/Old stop\s+.*stopped/)
    }, true)
  } finally { rmSync(cwd, { recursive: true, force: true }) }
})

test("compute opens on a glance: every machine in words, the job that runs with its bars, and the last jobs", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "roguescientist-glance-"))
  const now = Date.now()
  const job = (id: string, name: string, more: Partial<ComputeJob>): ComputeJob => ({
    id, name, provider: "local", runtimeId: "local", project: cwd, argv: ["python3", "x.py"], inputs: [], outputs: [], status: "completed", createdAt: now - 600_000,
    metricsPath: join(cwd, "metrics.jsonl"), logPath: join(cwd, "log"), outputDir: cwd, ...more,
  })
  const jobs = [
    job("j3", "Sort the rows", { status: "running", startedAt: now - 5000, deadlineAt: now - 5000 + 5 * 60_000 }),
    job("j2", "Shift the columns", { status: "failed", startedAt: now - 100_000, endedAt: now - 88_000 }),
    job("j1", "Count the cells", { startedAt: now - 300_000, endedAt: now - 210_000 }),
  ]
  const resources: ComputeResource[] = [
    { id: "local", label: "Apple Silicon Mac", status: "available", cpuCount: 10, memoryBytes: 16 * 2 ** 30 },
    { id: "colab", label: "Google Colab", status: "available", balanceUnits: 12.5, accelerators: [{ id: "cpu", label: "CPU" }, { id: "t4", label: "T4" }, { id: "a100", label: "A100", eligible: false }] },
    { id: "kaggle", label: "Kaggle notebooks", status: "connect" },
    { id: "hf", label: "Hugging Face Jobs", status: "unavailable" },
  ]
  try {
    await draw({ discover: async () => resources, listJobs: () => jobs, listRuntimes: () => [], whyFailed: (job: ComputeJob) => job.status === "failed" ? "ModuleNotFoundError: No module named 'numba'" : undefined }, cwd, async view => {
      await view.step(() => Bun.sleep(600)) // the first reading of this computer's usage is taken a moment after the start
      const screen = view.screen()
      // the machine that works is open: its job, how long it may run, and a bar for each thing it can run out of
      expect(screen).toMatch(/working · (has room for more|busy|nearly full)/); expect(screen).toContain("Sort the rows"); expect(screen).toContain("stops at 5m")
      expect(screen).toMatch(/CPU\s+[█░]+\s+\d+%/); expect(screen).toMatch(/Memory [█░]+\s+[\d.]+ of [\d.]+ GB/)
      // the others are one line each, in words: what can be had there, and what stands in the way
      expect(screen).toMatch(/Google Colab\s+ready · 12\.5 units left · GPUs T4/); expect(screen).not.toContain("A100")
      expect(screen).toMatch(/Kaggle\s+sign in to use/); expect(screen).toMatch(/Hugging Face\s+not set up/)
      expect(screen).toContain("Last jobs"); expect(screen).toContain("1 done · 1 failed"); expect(screen).toMatch(/✗ Shift the columns\s+.*failed in 12s/); expect(screen).toMatch(/✓ Count the cells\s+.*1m 30s/)
      // a failed job says why on the line under its row, and a job that ended well has no such line
      expect(screen).toMatch(/✗ Shift the columns[^\n]*failed in 12s[^\n]*\n[^\n]*No module named 'numba'/); expect(screen.match(/No module named/g)).toHaveLength(1)
      expect(screen).not.toContain("Resources"); expect(screen).not.toContain("\u2014")
      // every control is one key behind it, and 0 leads back
      await view.key("3")
      expect(view.screen()).toContain("0 Overview"); expect(view.screen()).toContain("3 Jobs")
      await view.key("0")
      expect(view.screen()).toContain("Last jobs"); expect(view.screen()).not.toContain("0 Overview")
    }, true)
  } finally { rmSync(cwd, { recursive: true, force: true }) }
})

test("the manager's reply is read as decisions: the lines in the form, and no other line", () => {
  const reply = ["tie-union-lns: trains a model, a GPU helps -> local:3 colab kaggle", '- "public-intel": reads pages, runs no job -> none', "I looked at the shares first.", "`mult-factor: 4 searches side by side -> hf`", "No change"].join("\n")
  expect(decisionsOf(reply)).toEqual([
    { path: "tie-union-lns", need: "trains a model, a GPU helps", machines: "local:3 colab kaggle" },
    { path: "public-intel", need: "reads pages, runs no job", machines: "none" },
    { path: "mult-factor", need: "4 searches side by side", machines: "hf" },
    {},
  ])
  // prose alone holds no decision, and a line that gives no reason or no machines is none either
  expect(decisionsOf("Changed: set the five paths' shares so that local cores are split among them.\nmult-factor: local:4\nmult-factor: 4 searches ->")).toEqual([])
  // the first row of a path: its name, "needs" with an arrow, and what its work is in the manager's few plain words
  const said = (parts: ReturnType<typeof intentLine>) => parts.map(p => p.icon ? `[${p.icon}]` : p.text).join("")
  expect(said(intentLine({ path: "exact-mid", need: "2 searches at once" }, 49))).toBe(" exact-mid  needs \u2192 2 searches at once")
  // the name is cut short where the reason is not whole beside it, and then the reason where it still is not
  expect(said(intentLine({ path: "anneal-scale", need: "anneals on 3 cores and Kaggle" }, 49))).toBe(" anneal-s\u2026  needs \u2192 anneals on 3 cores and Kaggle")
  expect(said(intentLine({ path: "greedy-chain-search", need: "4 searches at once" }, 34))).toBe(" greedy-c\u2026  needs \u2192 4 searches at\u2026")
  // a path the manager gave no reason for yet, and what a manager wrote before this form
  expect(said(intentLine({ path: "exact-small", waits: true }, 49))).toBe(" exact-small")
  expect(said(intentLine({ path: "amber", need: "cpu x4 30m" }, 49))).toBe(" amber  needs \u2192 cpu \u00d74 30m")
  // the second row, set in under the name so that its arrow stands under the first: "gets", each machine as its icon and its name
  expect(said(givenLine({ path: "exact-mid", need: "2 searches at once", machines: "local:2 kaggle" }, 49))).toBe("            gets  \u2192 [local]2 cores  [kaggle]Kaggle")
  expect(said(givenLine({ path: "a", machines: "local hf colab" }, 55))).toBe("    gets  \u2192 [local]this Mac  [hf]Hugging Face  [colab]Colab")
  // a path given nothing, and one the manager has not answered yet, say so in a word
  expect(said(givenLine({ path: "a", machines: "none" }, 55, {}))).toBe("    gets  \u2192 no machine")
  expect(said(givenLine({ path: "a", waits: true }, 55, {}))).toBe("    gets  \u2192 deciding")
  // with the jobs it runs now on what it was given: how many, or that it is idle
  expect(said(givenLine({ path: "a", machines: "local:4 kaggle" }, 55, { local: 3, kaggle: 1, hf: 5 }))).toBe("    gets  \u2192 [local]4 cores  [kaggle]Kaggle \u00b7 4 jobs")
  expect(said(givenLine({ path: "a", machines: "local:1" }, 55, { local: 1 }))).toBe("    gets  \u2192 [local]1 core \u00b7 1 job")
  expect(said(givenLine({ path: "a", machines: "local:4 kaggle" }, 55, {}))).toBe("    gets  \u2192 [local]4 cores  [kaggle]Kaggle \u00b7 idle")
  // where the names have no room the icons stand alone, and the use is still said
  expect(said(givenLine({ path: "a", machines: "local:3 colab kaggle" }, 40, { local: 3 }))).toBe("    gets  \u2192 [local]3 cores [colab] [kaggle] \u00b7 3 jobs")
  expect(said(givenLine({ path: "a", machines: "the big one" }, 55))).toBe("    gets  \u2192 the big one")
})

test("the glance shows the allocation in two rows that change by themselves: one path that holds machines at a time, what it needs on the first and what it gets and how that is used on the second, the arrows under each other, an ask with no answer first and then those decided last", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "roguescientist-glance-"))
  const resources: ComputeResource[] = [{ id: "local", label: "Apple Silicon Mac", status: "available", cpuCount: 10, memoryBytes: 16 * 2 ** 30 }, { id: "kaggle", label: "Kaggle notebooks", status: "available" }]
  const at = new Date(); at.setHours(14, 52, 0, 0)
  const reply = (id: string, text: string, ts: number) => ({ kind: "assistant", id, ts, text, streaming: false })
  const items = [
    reply("a1", "indep-chains: 3 chains at once -> local:3 kaggle\npublic-intel: one small script -> local:1\nold-path: trains a model -> kaggle", at.getTime() - 900_000),
    reply("a2", "tie-union-lns: trains a model -> local:3 colab kaggle\npublic-intel: only reads pages -> none", at.getTime()),
    // a turn that ended in prose changes nothing of what stands
    reply("a3", "Every path still has a share. I will wait briefly and check again.", at.getTime() + 60_000),
  ]
  // the manager before a restart: what it said of a path still at work stands
  const before = [reply("b1", "exact-small: cpu x2 -> local:2", at.getTime() - 1_800_000)]
  const job = (id: string, sessionId: string, provider: string, state: string) => ({ id, name: id, sessionId, provider, status: state, createdAt: at.getTime() - 60_000, cwd } as unknown as ComputeJob)
  const jobs = [job("j1", "p3", "local", "running"), job("j2", "p3", "local", "running"), job("j3", "p3", "kaggle", "queued"), job("j4", "p1", "local", "completed")]
  let status = "idle", version = 0
  const subs = new Set<() => void>()
  const record = () => ({ id: "m1", title: MANAGER_TITLE, cwd, parentId: "lead", status, createdAt: 1, updatedAt: 2, provider: "sim" })
  const path = (id: string, name: string, state: string, createdAt: number) => ({ id, title: `\u21b3 ${name} \u00b7 a question`, cwd, parentId: "lead", status: state, createdAt, updatedAt: createdAt, provider: "sim" })
  const paths = [path("p1", "indep-chains", "working", 10), path("p2", "public-intel", "working", 11), path("p3", "tie-union-lns", "working", 12), path("p4", "old-path", "idle", 13), path("p5", "exact-small", "working", 14), path("p6", "reads-only", "working", 15)]
  const shares: Record<string, unknown> = {
    "compute:manager:lead": "m1",
    "compute:share:p1": { lead: "lead", path: "indep-chains", machines: [{ id: "local", cores: 3 }, { id: "kaggle" }], at: 1, changedAt: 1 },
    // given for a piece of work whose time is over: it holds nothing now, and is not listed
    "compute:share:p2": { lead: "lead", path: "public-intel", machines: [{ id: "local", cores: 1 }], at: 1, changedAt: 2, until: 3 },
    "compute:share:p3": { lead: "lead", path: "tie-union-lns", machines: [{ id: "local", cores: 3 }, { id: "colab" }, { id: "kaggle" }], at: 1, changedAt: 2 },
    "compute:share:p4": { lead: "lead", path: "old-path", machines: [{ id: "kaggle" }], at: 1, changedAt: 1 },
    // it has asked and has no answer yet; a path that has asked for nothing holds nothing and is not listed (p6)
    "compute:share:p5": { lead: "lead", path: "exact-small", machines: [], at: 1 },
    "compute:share:p6": { lead: "lead", path: "reads-only", machines: [], at: 1 },
    "compute:asks:lead": [{ id: "ask-1", from: "p5", path: "exact-small", text: "2 exact searches, 10 minutes", at: 5, toldAt: 6 }, { id: "ask-0", from: "p1", path: "indep-chains", text: "3 chains", at: 1, toldAt: 1, answeredAt: 1 }],
  }
  const lab = {
    bus: { subscribe: (_: string, fn: () => void) => { subs.add(fn); return () => subs.delete(fn) }, version: () => version, emit: () => {} },
    recentSessions: () => [record(), { ...record(), id: "m0", status: "idle", createdAt: 0 }, ...paths], session: (id: string) => id === "m1" ? { record: record(), items } : id === "m0" ? { record: { ...record(), id: "m0" }, items: before } : undefined, providers: new Map([["sim", { name: "Claude" }]]),
    store: { get: (key: string, or: unknown) => key in shares ? shares[key] : or },
  }
  const opened: string[] = []
  try {
    await draw({ discover: async () => resources, listJobs: () => jobs, listRuntimes: () => [] }, cwd, async view => {
      await view.step(() => Bun.sleep(300))
      let screen = view.screen()
      const rows = () => { const all = screen.split("\n"), n = all.findIndex(l => l.includes("Allocation")); return [all[n] ?? "", all[n + 1] ?? ""] as const }
      // the first row: the path whose ask has no answer yet, with which of how many it is; the second: that it is being decided
      expect(rows()[0]).toMatch(/Allocation\s+exact-small\s+1\/3/)
      expect(rows()[1]).toMatch(/^\W*gets  \u2192 deciding\s*\W*$/)
      expect(screen.match(/gets  \u2192/g)).toHaveLength(1)
      // a path that ended is not shown, nor one that holds nothing (it asked for nothing, or its time is over), nor
      // any other word of the manager, and the rows stand over the machines
      expect(screen).not.toContain("old-path"); expect(screen).not.toContain("public-intel"); expect(screen).not.toContain("reads-only")
      expect(screen).not.toContain("I will wait briefly"); expect(screen).not.toContain("\u2014")
      expect(screen.indexOf("Allocation")).toBeLessThan(screen.indexOf("This Mac"))
      // by themselves the rows go on to the next path, with nothing pressed: its machines by name and the jobs it runs on them now
      await view.step(() => Bun.sleep(TICK_MS + 200))
      screen = view.screen()
      expect(rows()[0]).toMatch(/Allocation\s+tie-union-lns  needs \u2192 trains a model\s+2\/3/)
      // in this pane the names of the other machines have no room beside the cores, and their icons stand alone
      expect(rows()[1]).toMatch(/gets  \u2192 \S+\s*3 cores\s+\S+\s+\S+\s+\u00b7 3 jobs/)
      expect(rows()[0].indexOf("\u2192")).toBe(rows()[1].indexOf("\u2192"))
      // while the manager is in a turn the mark of work stands at the end of the first row, and the rows go on
      await view.step(() => { status = "working"; version++; for (const fn of subs) fn() })
      screen = view.screen()
      expect(rows()[0]).toContain("Allocation"); expect(rows()[0]).toMatch(/[\u2800-\u28ff]/)
    }, true, { lab, workspace: { openSession: (id: string) => { opened.push(id) } }, did: () => true } as never)
  } finally { rmSync(cwd, { recursive: true, force: true }) }
})

test("a directory with no compute manager at work shows no row of one", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "roguescientist-glance-"))
  const lab = { bus: { subscribe: () => () => {}, version: () => 0, emit: () => {} }, recentSessions: () => [{ id: "m1", title: MANAGER_TITLE, cwd, parentId: "lead", status: "idle" }], session: () => undefined, store: { get: (_: string, or: unknown) => or, items: () => [] } }
  try {
    await draw({ discover: async () => [{ id: "local", label: "Apple Silicon Mac", status: "available", cpuCount: 10, memoryBytes: 16 * 2 ** 30 } as ComputeResource], listJobs: () => [], listRuntimes: () => [] }, cwd, async view => {
      await view.step(() => Bun.sleep(300))
      expect(view.screen()).toContain("This Mac"); expect(view.screen()).not.toContain("\u2190")
    }, true, { lab } as never)
  } finally { rmSync(cwd, { recursive: true, force: true }) }
})

test("the Compute pane clears an expired allocation even when no session event fires", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "roguescientist-expire-"))
  const now = Date.now()
  const shares: Record<string, unknown> = {
    "compute:manager:lead": "m1",
    "compute:share:p1": { lead: "lead", path: "timed-path", machines: [{ id: "local", cores: 4 }], at: now - 5000, changedAt: now - 5000, until: now + 900 },
  }
  const rec = { id: "m1", title: MANAGER_TITLE, cwd, parentId: "lead", status: "idle", createdAt: 1, updatedAt: 2, provider: "sim" }
  const lab = {
    bus: { subscribe: () => () => {}, version: () => 0, emit: () => {} },
    recentSessions: () => [rec, { id: "p1", title: "\u21b3 timed-path \u00b7 q", cwd, parentId: "lead", status: "working", createdAt: 10, updatedAt: 10, provider: "sim" }],
    session: (id: string) => id === "m1" ? { record: rec, items: [{ kind: "assistant", id: "a1", ts: now - 5000, text: "timed-path: 4 runs -> local:4", streaming: false }] } : undefined,
    store: { get: (key: string, or: unknown) => key in shares ? shares[key] : or },
  }
  try {
    await draw({ discover: async () => [{ id: "local", label: "Apple Silicon Mac", status: "available", cpuCount: 10, memoryBytes: 16 * 2 ** 30 } as ComputeResource], listJobs: () => [], listRuntimes: () => [] }, cwd, async view => {
      await view.step(() => Bun.sleep(250))
      expect(view.screen()).toContain("timed-path")
      // after `until` passes with zero bus events, the periodic check clears the expired row
      await view.step(() => Bun.sleep(2600))
      expect(view.screen()).not.toContain("timed-path")
    }, true, { lab } as never)
  } finally { rmSync(cwd, { recursive: true, force: true }) }
})
