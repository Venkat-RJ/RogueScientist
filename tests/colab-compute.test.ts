import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { colabProvider, colabRates } from "../src/compute/colab"
import { ComputeService } from "../src/compute/service"
import type { ComputeJob, ComputeRuntime, RunContext } from "../src/compute/types"

const env = ["ROGUESCIENTIST_COLAB_COMMAND", "ROGUESCIENTIST_COLAB_STATE", "ROGUESCIENTIST_HOME"] as const
const saved = new Map(env.map(key => [key, process.env[key]]))
let dir: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "roguescientist-colab-test-"))
  const cli = join(dir, "colab")
  writeFileSync(cli, `#!/bin/sh\nexec '${process.execPath}' '${join(import.meta.dir, "fixtures/colab-cli.ts")}' "$@"\n`, { mode: 0o700 })
  process.env.ROGUESCIENTIST_COLAB_COMMAND = cli
  process.env.ROGUESCIENTIST_COLAB_STATE = join(dir, "sessions")
  process.env.ROGUESCIENTIST_HOME = join(dir, "home")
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

// An agent takes a Colab machine within the units on the account, as it starts a Hugging Face job within the
// prepaid credit (the person's word, 2026-12-17). Every machine here is the CLI double's: no Google account is asked.
describe("an agent's Colab machine within the account's units", () => {
  let service: ComputeService
  beforeEach(() => { service = new ComputeService(join(dir, "home", "compute")) })
  /**
   * The service as an agent's command runs it: in a process of its own, begun with the double's environment. A lease
   * worker is a child of the process that asks for the machine, and Bun gives a child the environment its parent began
   * with, not what a test set in process.env since: started from this process, a worker ran the person's own Colab
   * command (2026-12-17). Only what starts no worker (the records, the units held) is read here.
   */
  async function viaChild<T>(code: string): Promise<T> {
    const script = `import { ComputeService } from ${JSON.stringify(join(import.meta.dir, "..", "src", "compute", "service.ts"))}
const service = new ComputeService(${JSON.stringify(join(dir, "home", "compute"))})
try { console.log(JSON.stringify({ value: await (async () => { ${code} })() })) }
catch (error) { console.log(JSON.stringify({ error: error instanceof Error ? error.message : String(error) })) }`
    const child = Bun.spawn([process.execPath, "-e", script], { cwd: join(import.meta.dir, ".."), env: { ...process.env }, stdout: "pipe", stderr: "pipe" })
    const [out, err] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
    const said = JSON.parse(out.trim().split("\n").at(-1) || JSON.stringify({ error: err.trim() || "the child said nothing" })) as { value: T } | { error: string }
    if ("error" in said) throw new Error(said.error)
    return said.value
  }
  const allocateOnUnits = (accelerator: string, minutes: number) => viaChild<ComputeRuntime>(`return await service.allocateOnUnits(${JSON.stringify(accelerator)}, ${minutes})`)
  const release = (id: string) => viaChild<ComputeRuntime>(`return await service.release(${JSON.stringify(id)})`)
  // a lease worker outlives the test: each machine still held is given back while the double is there to answer
  afterEach(async () => {
    for (const lease of service.listRuntimes()) if (!["released", "failed"].includes(lease.status)) await release(lease.id).catch(() => {})
  })
  const rates = (known: Record<string, number>) => writeFileSync(join(dir, "sessions.rates.json"), JSON.stringify(known))
  /** A machine held now, as its record stands: it holds its rate for the rest of its time. */
  function held(fields: Partial<ComputeRuntime>, worker = false) {
    const id = "roguescientist-held" + Math.random().toString(36).slice(2, 8), folder = join(dir, "home", "compute", "runtimes", id)
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, "record.json"), JSON.stringify({ id, provider: "colab", accelerator: "h100", status: "ready", createdAt: Date.now(), deadlineAt: Date.now() + 60 * 60_000, ...fields }))
    // this test's own process stands for a worker that is at work on it
    if (worker) writeFileSync(join(folder, "worker.json"), JSON.stringify({ pid: process.pid, at: Date.now() }))
    return id
  }

  test("takes a machine Colab offers beyond the free ones, and measures what it uses an hour as it comes", async () => {
    configure({ balance: "200.00", rate: "11.77" })
    const lease = await allocateOnUnits("h100", 30)
    expect(lease).toMatchObject({ status: "ready", accelerator: "h100", withinUnits: true, unitsPerHour: 11.77 })
    // kept for the next time one is asked for, and held for the rest of its time
    expect(colabRates()).toEqual({ h100: 11.77 })
    expect(service.colabHeld()).toBeCloseTo(11.77 / 2, 1)
    // the account's rate is read when asked, before the request, and once the machine is there
    expect(calls().map(call => call[0]).filter(word => word === "usage" || word === "new")).toEqual(["usage", "usage", "new", "usage"])
    expect((await release(lease.id)).status).toBe("released")
    await expect(allocateOnUnits("tpu", 30)).rejects.toThrow("Colab offers cpu, t4, l4, g4, h100, a100, v5e1, v6e1. Nothing was started.")
  }, 20_000)

  test("an agent's machine carries the conversation that took it, so the end of its goal gives it back", async () => {
    configure({ balance: "200.00", rate: "2.73" })
    process.env.ROGUESCIENTIST_SESSION_ID = "s-path-1"
    try {
      const lease = await allocateOnUnits("l4", 20)
      expect(lease).toMatchObject({ status: "ready", sessionId: "s-path-1" })
      expect(service.heldBy(id => id === "s-path-1").machines.map(m => m.id)).toEqual([lease.id])
      expect((await release(lease.id)).status).toBe("released")
    } finally { delete process.env.ROGUESCIENTIST_SESSION_ID }
  }, 20_000)

  test("a machine measured before that would not fit the units free is refused before Colab is asked", async () => {
    rates({ h100: 11.77, t4: 1.96 })
    configure({ balance: "5.00", rate: "11.77" })
    await expect(allocateOnUnits("h100", 60)).rejects.toThrow("A Colab h100 machine used 11.77 units an hour when one was last taken, so 60 minutes of it would hold 11.77 units, and 5.00 of the account's 5.00 units are free. Nothing was started. Measured so far, in units an hour: h100 11.77, t4 1.96.")
    expect(calls().filter(call => call[0] === "new")).toEqual([])
    expect(service.listRuntimes()).toEqual([])
    // the same machine for less time fits
    const shorter = await allocateOnUnits("h100", 20)
    expect(shorter).toMatchObject({ status: "ready", unitsPerHour: 11.77 })
    expect((await release(shorter.id)).status).toBe("released")
  }, 20_000)

  test("a machine whose measured rate does not fit is given back at once, with what it would hold and what it used", async () => {
    configure({ balance: "1.00", rate: "11.77" })
    const lease = await allocateOnUnits("h100", 60)
    expect(lease.status).toBe("failed")
    expect(lease.unitsPerHour).toBe(11.77)
    expect(lease.error).toMatch(/^This Colab h100 machine uses 11\.77 units an hour, measured as it came, so the (59|60) minutes left of its time would hold 11\.\d\d units, and 1\.00 of the account's 1\.00 units are free\. It is given back at once, having used about 0\.\d+ units\./)
    expect(calls().filter(call => call[0] === "stop")).toEqual([["stop", "-s", lease.id]])
    // what it was measured to use stands for the next ask, which is then refused before Colab is asked
    expect(colabRates()).toEqual({ h100: 11.77 })
    await expect(allocateOnUnits("h100", 60)).rejects.toThrow("Nothing was started.")
    expect(calls().filter(call => call[0] === "new")).toHaveLength(1)
  }, 20_000)

  test("a machine whose rate cannot be measured is given back at once", async () => {
    // the account's rate reads the same with the machine there
    configure({ balance: "200.00" })
    const same = await allocateOnUnits("t4", 30)
    expect(same).toMatchObject({ status: "failed", error: expect.stringContaining("Colab's usage rate read 0 units an hour before this machine came and 0 once it was there, so what it uses an hour is not known. It is given back at once.") })
    // Colab does not answer for the rate once the machine is there
    configure({ balance: "200.00", rate: "1.96", usageFailsHeld: true })
    const unread = await allocateOnUnits("t4", 30)
    expect(unread).toMatchObject({ status: "failed", error: expect.stringContaining("Colab did not report the account's usage rate once this machine was there, so what it uses an hour is not known. It is given back at once.") })
    expect(calls().filter(call => call[0] === "stop")).toEqual([["stop", "-s", same.id], ["stop", "-s", unread.id]])
    expect(colabRates()).toEqual({})
  }, 30_000)

  test("the machines held now count against the units free, before the request and once a machine is there", async () => {
    // an h100 held for an hour more holds 11.77 of the 12 units
    held({ unitsPerHour: 11.77 })
    configure({ balance: "12.00", rate: "1.96" })
    expect(service.colabHeld()).toBeCloseTo(11.77, 1)
    rates({ t4: 1.96 })
    await expect(allocateOnUnits("t4", 30)).rejects.toThrow("and 0.23 of the account's 12.00 units are free (the Colab machines held now hold 11.77). Nothing was started.")
    expect(calls().filter(call => call[0] === "new")).toEqual([])
    // with no rate known, the machine comes, is measured, and is set against the same units
    rates({})
    const lease = await allocateOnUnits("t4", 30)
    expect(lease).toMatchObject({ status: "failed", unitsPerHour: 1.96, error: expect.stringContaining("of the account's 12.00 units are free (the Colab machines held now hold 11.7") })
    // a machine being taken holds the account's rate until it is there: one is taken at a time
    const coming = held({ status: "allocating", accelerator: "l4" }, true)
    await expect(allocateOnUnits("cpu", 30)).rejects.toThrow(`Colab machine ${coming} (l4) is being taken now.`)
    rmSync(join(dir, "home", "compute", "runtimes", coming, "worker.json"))
  }, 20_000)

  test("by the command, an account with units takes any machine Colab offers and a free account keeps cpu and t4", async () => {
    const project = join(dir, "project")
    mkdirSync(project)
    const command = async (...args: string[]) => {
      const { ROGUESCIENTIST_SESSION_ID: _, ...rest } = process.env
      const cli = Bun.spawn([join(import.meta.dir, "..", "bin", "roguescientist"), "compute", ...args], { cwd: project, env: rest, stdout: "pipe", stderr: "pipe" })
      const [out, err, exit] = await Promise.all([new Response(cli.stdout).text(), new Response(cli.stderr).text(), cli.exited])
      return { out, err, exit }
    }
    configure({ balance: "0.00" })
    const free = await command("allocate", "--accelerator", "a100", "--minutes", "5")
    expect(free.exit).toBe(1)
    expect(free.err).toContain("Without paid units Colab has a processor machine (cpu) and, when one is free, a T4 GPU (t4). Nothing was started.")
    expect(calls().filter(call => call[0] === "new")).toEqual([])
    configure({ balance: "200.00", rate: "5.37" })
    expect((await command("resources", "--provider", "colab")).out).toContain("200.00 units are on the account. Yours to take machines within them: roguescientist compute allocate --accelerator NAME --minutes N")
    const paid = await command("allocate", "--accelerator", "a100", "--minutes", "5")
    expect(paid.exit).toBe(0)
    expect(paid.out).toMatch(/^roguescientist-\w+\tready\ta100\t.+\nUses 5\.37 units an hour, measured as it came\.\n$/)
  }, 30_000)
})
