import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { colabProvider } from "../src/compute/colab"
import type { ComputeJob, ComputeRuntime, RunContext } from "../src/compute/types"

const env = ["ROGUESCIENTIST_COLAB_COMMAND", "ROGUESCIENTIST_COLAB_STATE"] as const
const saved = new Map(env.map(key => [key, process.env[key]]))
let dir: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "roguescientist-colab-test-"))
  const cli = join(dir, "colab")
  writeFileSync(cli, `#!/bin/sh\nexec '${process.execPath}' '${join(import.meta.dir, "fixtures/colab-cli.ts")}' "$@"\n`, { mode: 0o700 })
  process.env.ROGUESCIENTIST_COLAB_COMMAND = cli
  process.env.ROGUESCIENTIST_COLAB_STATE = join(dir, "sessions")
  configure({})
})

afterEach(() => {
  for (const key of env) {
    const value = saved.get(key)
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  rmSync(dir, { force: true, recursive: true })
})

function configure(scenario: Record<string, unknown>) {
  writeFileSync(join(dir, "sessions.scenario"), JSON.stringify(scenario))
}

function calls(): string[][] {
  return readFileSync(join(dir, "sessions.calls"), "utf8").trim().split("\n").map(line => JSON.parse(line))
}

function lease(): ComputeRuntime {
  return { id: "roguescientist-test", provider: "colab", accelerator: "t4", status: "ready", createdAt: Date.now(), deadlineAt: Date.now() + 30_000 }
}

function experiment() {
  const runtime = lease()
  const inputDir = join(dir, "inputs")
  const outputDir = join(dir, "outputs")
  const logPath = join(dir, "experiment.log")
  mkdirSync(join(inputDir, "code"), { recursive: true })
  mkdirSync(outputDir)
  writeFileSync(join(inputDir, "code", "train.py"), "print('fixture')\n")
  const ctx: RunContext = {
    jobDir: dir, inputDir, outputDir, deadlineAt: runtime.deadlineAt, stopping: () => false,
    log: text => appendFileSync(logPath, text), usage: () => {},
  }
  const job: ComputeJob = {
    id: "job-fixture", provider: "colab", runtimeId: runtime.id, project: dir, name: "fixture",
    argv: ["python3", "code/train.py"], inputs: ["code/train.py"], outputs: ["model.bin"],
    status: "running", createdAt: Date.now(), logPath, outputDir, metricsPath: join(outputDir, "metrics.jsonl"),
  }
  return { job, ctx }
}

describe("Colab CLI adapter", () => {
  test("discovers the account balance and withholds the OAuth URL from background callers", async () => {
    expect(await colabProvider.discover(dir)).toMatchObject({ status: "available", balanceUnits: 3.14, unitsPerHour: 0 })
    configure({ disconnected: true })
    const resource = await colabProvider.discover(dir)
    expect(resource.status).toBe("connect")
    expect(resource.message).not.toContain("example.com")
  })

  test("rejects an unsupported strict CU cap and, without a paid balance, refuses every accelerator but the free T4", async () => {
    configure({ balance: "0.00" })
    await expect(colabProvider.allocate!({ ...lease(), maxUnits: 1 })).rejects.toThrow("per-runtime compute-unit cap")
    await expect(colabProvider.allocate!({ ...lease(), accelerator: "a100" })).rejects.toThrow("no paid compute units")
    expect(calls()).toEqual([["usage"]])
  })

  test("reuses a named allocation and checks the provider listing after requesting release", async () => {
    expect(await colabProvider.allocate!(lease())).toMatchObject({ cpuCount: 2, gpuName: "fixture GPU" })
    await colabProvider.allocate!(lease())
    expect(calls().filter(call => call[0] === "new")).toEqual([["new", "-s", "roguescientist-test", "--gpu", "t4"]])
    configure({ releaseUnconfirmed: true })
    await expect(colabProvider.release!(lease())).rejects.toThrow("has not confirmed runtime release")
    configure({ external: true })
    await colabProvider.release!(lease())
    await colabProvider.release!(lease())
    expect(calls().filter(call => call[0] === "stop")).toEqual([["stop", "-s", "roguescientist-test"], ["stop", "-s", "roguescientist-test"]])
  })

  test("flags an ambiguous allocation without stopping an unnamed runtime", async () => {
    configure({ orphanOnNew: true })
    await expect(colabProvider.allocate!(lease())).rejects.toThrow("Colab new failed")
    await expect(colabProvider.release!(lease())).rejects.toThrow("unnamed runtime after an uncertain allocation: orphan-vm, not in the list before this request")
    await expect(colabProvider.allocate!(lease())).rejects.toThrow("requires reconciliation")
    expect(calls().filter(call => call[0] === "stop")).toHaveLength(0)
    configure({})
    await expect(colabProvider.release!(lease())).rejects.toThrow("has not confirmed the result")
    writeFileSync(join(dir, "sessions"), "roguescientist-test")
    await colabProvider.release!(lease())
    expect(await colabProvider.hasRuntime!(lease())).toBe(false)
  })

  test("ends a lease whose time is over when nothing came of an uncertain request, and keeps an unnamed runtime in view", async () => {
    configure({ orphanOnNew: true })
    await expect(colabProvider.allocate!(lease())).rejects.toThrow("Colab new failed")
    const over = { ...lease(), deadlineAt: Date.now() - 1 }
    // Still listed: the time being over changes nothing, Rogue Scientist stops no runtime it cannot name.
    await expect(colabProvider.release!(over)).rejects.toThrow("unnamed runtime")
    configure({})
    // Before the time is over the list may still change. After it, nothing listed is the answer.
    await expect(colabProvider.release!(lease())).rejects.toThrow("has not confirmed the result")
    await colabProvider.release!(over)
    expect(calls().filter(call => call[0] === "stop")).toHaveLength(0)
    // The request is settled: the same lease can ask again.
    expect(await colabProvider.allocate!(lease())).toMatchObject({ gpuName: "fixture GPU" })
  })

  test("a request Colab answers with no machine to give is settled at once, unless its list shows one that came", async () => {
    configure({ unavailable: true })
    await expect(colabProvider.allocate!(lease())).rejects.toThrow("Backend returned HTTP 503 while allocating T4")
    // nothing was given: the lease ends there, with nothing to keep checking, and may ask again
    await colabProvider.release!(lease())
    configure({})
    expect(await colabProvider.allocate!(lease())).toMatchObject({ gpuName: "fixture GPU" })
    await colabProvider.release!(lease())
    // the same answer, and yet the list holds a runtime that was not there before: that stays open
    configure({ unavailable: "late" })
    const other = { ...lease(), id: "roguescientist-other" }
    await expect(colabProvider.allocate!(other)).rejects.toThrow("HTTP 503")
    await expect(colabProvider.release!(other)).rejects.toThrow("unnamed runtime")
    expect(calls().filter(call => call[0] === "stop")).toEqual([["stop", "-s", "roguescientist-test"]])
  })

  test("uses provider exit evidence after an ambiguous launch and retrieves its logs, metrics and artifact", async () => {
    configure({ ambiguousLaunch: true })
    const { job, ctx } = experiment()
    expect(await colabProvider.run(job, ctx)).toMatchObject({ status: "completed", exitCode: 0 })
    expect(readFileSync(job.logPath, "utf8")).toBe("epoch 1\n")
    expect(readFileSync(job.metricsPath, "utf8")).toBe('{"accuracy":0.75}\n')
    expect(readFileSync(join(job.outputDir, "model.bin"), "utf8")).toBe("data")
    expect(calls().filter(call => call[0] === "launch")).toHaveLength(1)
    expect(calls().find(call => call[0] === "upload")?.at(-1)).toBe("/content/roguescientist-compute/job-fixture/work/code/train.py")
  })

  test("recovery cancels the job through its runtime and never launches it again", async () => {
    configure({ remoteStatus: "cancelled" })
    const { job, ctx } = experiment()
    expect(await colabProvider.run(job, { ...ctx, recovering: true, stopping: () => true })).toMatchObject({ status: "cancelled" })
    expect(calls().filter(call => call.length === 1)).toEqual([["hardware"], ["cancel"], ["poll"], ["manifest"]])
    expect(readFileSync(join(job.outputDir, "model.bin"), "utf8")).toBe("data")
  })

  test("a job whose machine was given back at the end of its time is stopped at the time limit, not of unknown end", async () => {
    configure({ gone: true })
    const { job, ctx } = experiment()
    // the time is over: the job is to be stopped, and the machine is gone already
    const over = await colabProvider.run(job, { ...ctx, deadlineAt: Date.now() - 1000, recovering: true })
    expect(over.status).toBe("cancelled")
    expect(over.error).toMatch(/^The time of its Colab machine was over at \d\d:\d\d and the machine was given back before the job ended\./)
    // before the end of its time a machine that cannot be found is still an end that is not known
    expect(await colabProvider.run(job, { ...ctx, recovering: true })).toMatchObject({ status: "disconnected", error: expect.stringContaining("not found") })
  })

  test("refuses unconfirmed exit evidence and reports an incomplete artifact transfer", async () => {
    const { job, ctx } = experiment()
    configure({ noExitCode: true })
    expect(await colabProvider.run(job, { ...ctx, recovering: true })).toMatchObject({ status: "disconnected" })
    configure({ badDownload: true })
    expect(await colabProvider.run(job, { ...ctx, recovering: true })).toMatchObject({
      status: "failed", exitCode: 0, recoverable: true, error: expect.stringContaining("artifact retrieval failed"),
    })
    configure({})
    expect(await colabProvider.run(job, { ...ctx, recovering: true })).toMatchObject({ status: "completed", exitCode: 0 })
    expect(calls().filter(call => call[0] === "launch")).toHaveLength(0)
  })
})
