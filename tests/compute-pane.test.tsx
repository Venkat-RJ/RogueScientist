import { expect, test } from "bun:test"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { testRender } from "@opentui/react/test-utils"
import { act, type ReactNode } from "react"
import type { ComputeService } from "../src/compute/service"
import type { ComputeJob, ComputeRequest, ComputeResource, ComputeRuntime } from "../src/compute/types"
import { ComputePane } from "../src/ui/compute-pane"
import { stoppedSays } from "../src/ui/compute-glance"
import { AppContext, type App } from "../src/ui/context"

async function draw(compute: Partial<ComputeService>, cwd: string, run: (view: {
  step(task: () => unknown): Promise<void>
  key(name: string): Promise<void>
  screen(): string
  prompt(): Parameters<App["prompt"]>[0] | undefined
  confirm(): Parameters<App["confirm"]>[0] | undefined
}) => Promise<void>, /** Stay on the glance the pane opens on. Otherwise the pages with the controls are opened first. */ glance = false) {
  let prompt: Parameters<App["prompt"]>[0] | undefined
  let confirm: Parameters<App["confirm"]>[0] | undefined
  const app = {
    compute,
    prompt: (opened: Parameters<App["prompt"]>[0]) => { prompt = opened },
    confirm: (opened: Parameters<App["confirm"]>[0]) => { confirm = opened },
    toast: () => {},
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
