import { expect, test } from "bun:test"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { localProvider, programsFromProject } from "../src/compute/local"
import { writeState } from "../src/compute/state"
import type { ComputeJob, ComputeUsage, RunContext } from "../src/compute/types"

async function fixture(argv: string[], outputs: string[] = []) {
  const jobDir = await mkdtemp(join(tmpdir(), "roguescientist-compute-local-"))
  const inputDir = join(jobDir, "input")
  const outputDir = join(jobDir, "artifacts")
  await Promise.all([mkdir(inputDir), mkdir(outputDir)])
  const job: ComputeJob = {
    id: "test", provider: "local", runtimeId: "local", project: inputDir, name: "test",
    argv, inputs: [], outputs, status: "running", createdAt: Date.now(),
    logPath: join(jobDir, "log"), metricsPath: join(outputDir, "metrics.jsonl"), outputDir,
  }
  let stopped = false
  let log = ""
  let usage: ComputeUsage = {}
  const ctx: RunContext = {
    jobDir, inputDir, outputDir, stopping: () => stopped,
    log: text => { log += text }, usage: sample => { usage = sample },
  }
  return {
    job, ctx, stop: () => { stopped = true },
    get log() { return log },
    get usage() { return usage },
    clean: () => rm(jobDir, { recursive: true, force: true }),
  }
}

test("local compute keeps logs, streamed metrics and explicit output files", async () => {
  const f = await fixture(["/bin/sh", "-c", [
    'echo "training"; echo "validation" >&2',
    'mkdir checkpoints && printf weights > checkpoints/model',
    'printf \'{"epoch":1,"score":0.5}\\n\' > "$ROGUESCIENTIST_METRICS_FILE"',
    'printf resume > "$ROGUESCIENTIST_ARTIFACT_DIR/checkpoint"',
  ].join("\n")], ["checkpoints/model", "checkpoint"])
  try {
    expect(await localProvider.run(f.job, f.ctx)).toEqual({ status: "completed", exitCode: 0 })
    expect(f.log).toContain("training")
    expect(f.log).toContain("validation")
    expect(f.usage.elapsedMs).toBeGreaterThanOrEqual(0)
    expect(await readFile(f.job.metricsPath, "utf8")).toContain('"score":0.5')
    expect(await readFile(join(f.job.outputDir, "checkpoints/model"), "utf8")).toBe("weights")
    expect(await readFile(join(f.job.outputDir, "checkpoint"), "utf8")).toBe("resume")
  } finally {
    await f.clean()
  }
})

test.skipIf(process.platform !== "darwin")("local jobs allow a short-lived child to finish exiting on macOS", async () => {
  const f = await fixture(["/bin/sh", "-c", "/bin/sleep 0.08 & exit 0"])
  try {
    expect(await localProvider.run(f.job, f.ctx)).toEqual({ status: "completed", exitCode: 0 })
  } finally { await f.clean() }
})

test("local jobs stop and report a surviving background process", async () => {
  const f = await fixture(["/bin/sh", "-c", "/bin/sleep 30 & exit 0"])
  try {
    const result = await localProvider.run(f.job, f.ctx)
    expect(result.status).toBe("failed")
    expect(result.error).toContain("subprocesses still running")
  } finally { await f.clean() }
})

test("a local job is told its own id, and a program that is not here is named in plain words", async () => {
  const f = await fixture(["/bin/sh", "-c", 'set -u; echo "id=$ROGUESCIENTIST_JOB_ID"'])
  try {
    expect((await localProvider.run(f.job, f.ctx)).status).toBe("completed")
    expect(f.log).toContain(`id=${f.job.id}`)
  } finally { await f.clean() }
  const g = await fixture(["no-such-program-on-this-computer"])
  try { await expect(localProvider.run(g.job, g.ctx)).rejects.toThrow('"no-such-program-on-this-computer" is not a program on this computer.') }
  finally { await g.clean() }
})

test("local cancellation escalates to the whole process group and preserves checkpoints", async () => {
  const f = await fixture(["/bin/sh", "-c", [
    "trap '' TERM",
    'printf checkpoint > "$ROGUESCIENTIST_ARTIFACT_DIR/checkpoint"',
    "/bin/sleep 30 &",
    'echo "$!"; wait',
  ].join("\n")], ["checkpoint"])
  const run = localProvider.run(f.job, f.ctx)
  try {
    const deadline = Date.now() + 2000
    while (!f.log.trim() && Date.now() < deadline) await Bun.sleep(25)
    const child = Number(f.log.trim())
    expect(child).toBeGreaterThan(1)
    f.stop()
    expect((await run).status).toBe("cancelled")
    expect((Bun.spawnSync(["/bin/ps", "-o", "stat=", "-p", String(child)]).stdout.toString().trim())).toMatch(/^(?:Z.*)?$/)
    expect(await readFile(join(f.job.outputDir, "checkpoint"), "utf8")).toBe("checkpoint")
  } finally {
    f.stop()
    await run.catch(() => {})
    await f.clean()
  }
})

test("recovering a stopped local job cleans up its recorded group without rerunning the command", async () => {
  const f = await fixture(["/bin/sh", "-c", "exit 19"])
  const child = Bun.spawn(["/bin/sleep", "30"], { detached: true, stdout: "ignore", stderr: "ignore" })
  try {
    const signature = Bun.spawnSync(["/bin/ps", "-o", "pgid=", "-o", "lstart=", "-p", String(child.pid)]).stdout.toString().trim()
    expect(signature).toStartWith(`${child.pid} `)
    writeState(join(f.ctx.jobDir, "local-process.json"), { pid: child.pid, signature })
    f.ctx.recovering = true
    f.stop()
    expect(await localProvider.run(f.job, f.ctx)).toEqual({
      status: "cancelled", error: "Stopped by request after the local worker disconnected.",
    })
    expect(await child.exited).toBe(143)
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL")
    await child.exited
    await f.clean()
  }
})

test.skipIf(process.platform !== "darwin")("a restricted worker completes when ps cannot run", async () => {
  const f = await fixture(["/bin/sleep", "1.2"])
  try {
    const modulePath = new URL("../src/compute/service.ts", import.meta.url).href
    const script = `
      import { ComputeService } from ${JSON.stringify(modulePath)}
      const service = new ComputeService()
      const job = await service.submit({project: process.cwd(), runtimeId: "local", argv: ["/bin/sleep", "1.2"]})
      console.log(JSON.stringify(await service.wait(job.id, 8000)))
    `
    const child = Bun.spawn(["/usr/bin/sandbox-exec", "-p", '(version 1)(allow default)(deny process-exec (literal "/bin/ps"))',
      process.execPath, "-e", script], { cwd: f.ctx.inputDir, env: { ...process.env, ROGUESCIENTIST_HOME: f.ctx.jobDir }, stdout: "pipe" })
    const output = await new Response(child.stdout).text()
    expect(await child.exited).toBe(0)
    expect(JSON.parse(output)).toMatchObject({ status: "completed", exitCode: 0 })
  } finally { await f.clean() }
})

test("a submission sent again under its operation id is the same job, and another request under that id is refused", async () => {
  const f = await fixture(["/bin/sh", "-c", "true"])
  try {
    const modulePath = new URL("../src/compute/service.ts", import.meta.url).href
    const script = `
      import { ComputeService } from ${JSON.stringify(modulePath)}
      const service = new ComputeService()
      const ask = { project: process.cwd(), runtimeId: "local", argv: ["/bin/sh", "-c", "echo ran"], operationId: "baseline-1" }
      const first = await service.submit(ask)
      const done = await service.wait(first.id, 8000)
      // the reply was lost: sent again, with its fields in another order, it is the job that ran, and nothing runs again
      const again = await service.submit({ operationId: "baseline-1", argv: ["/bin/sh", "-c", "echo ran"], runtimeId: "local", project: process.cwd() })
      const prior = service.priorOperation(process.cwd(), "baseline-1")
      let refused = ""
      try { await service.submit({ ...ask, argv: ["/bin/sh", "-c", "echo other"] }) } catch (error) { refused = error.message }
      const fresh = await service.submit({ ...ask, operationId: "baseline-2" })
      await service.wait(fresh.id, 8000)
      console.log(JSON.stringify({ first: first.id, status: done.status, again: again.id, againStatus: again.status, prior: prior?.id, refused, fresh: fresh.id, jobs: service.listJobs(process.cwd()).length }))
    `
    const child = Bun.spawn([process.execPath, "-e", script], { cwd: f.ctx.inputDir, env: { ...process.env, ROGUESCIENTIST_HOME: f.ctx.jobDir, ROGUESCIENTIST_SESSION_ID: "" }, stdout: "pipe" })
    const output = await new Response(child.stdout).text()
    expect(await child.exited).toBe(0)
    const got = JSON.parse(output)
    expect(got).toMatchObject({ status: "completed", againStatus: "completed", jobs: 2 })
    expect(got.again).toBe(got.first); expect(got.prior).toBe(got.first); expect(got.fresh).not.toBe(got.first)
    expect(got.refused).toBe(`The operation id "baseline-1" already names another job of this project (${got.first}), which asked for something else. Give a new job a new id. Nothing was started.`)
  } finally { await f.clean() }
})

test("a stopped job keeps who stopped it, the first to ask, and a stop that names nobody says nothing more", async () => {
  // every stop read "stopped" alike in the Compute pane, and the person could not tell their own Ctrl+C from a goal's end or an agent's choice (2026-12-18)
  const f = await fixture(["/bin/sh", "-c", "true"])
  try {
    const modulePath = new URL("../src/compute/service.ts", import.meta.url).href
    const script = `
      import { ComputeService } from ${JSON.stringify(modulePath)}
      const service = new ComputeService()
      const long = (name) => service.submit({ project: process.cwd(), runtimeId: "local", argv: ["/bin/sh", "-c", "sleep 30"], name })
      const started = async (job) => { for (let i = 0; i < 80 && service.job(job.id).status !== "running"; i++) await Bun.sleep(50) }
      const a = await long("by an agent"), b = await long("goal, then person"), c = await long("nobody named")
      await Promise.all([a, b, c].map(started))
      await service.stop(a.id, "agent")
      await service.stop(b.id, "goal"); await service.stop(b.id, "person")
      await service.stop(c.id)
      const end = await Promise.all([a, b, c].map(job => service.wait(job.id, 8000)))
      console.log(JSON.stringify(end.map(job => ({ status: job.status, by: job.stoppedBy ?? null }))))
    `
    const child = Bun.spawn([process.execPath, "-e", script], { cwd: f.ctx.inputDir, env: { ...process.env, ROGUESCIENTIST_HOME: f.ctx.jobDir, ROGUESCIENTIST_SESSION_ID: "" }, stdout: "pipe" })
    const output = await new Response(child.stdout).text()
    expect(await child.exited).toBe(0)
    expect(JSON.parse(output)).toEqual([{ status: "cancelled", by: "agent" }, { status: "cancelled", by: "goal" }, { status: "cancelled", by: null }])
  } finally { await f.clean() }
}, 30_000)

test("an output that is a folder stands for the files in it, and a missing output is said in plain words", async () => {
  const f = await fixture(["/bin/sh", "-c", "mkdir -p results/deep && printf a > results/one.csv && printf b > results/deep/two.csv"], ["results", "summary.json"])
  try {
    const result = await localProvider.run(f.job, f.ctx)
    expect(await readFile(join(f.ctx.outputDir, "results/one.csv"), "utf8")).toBe("a")
    expect(await readFile(join(f.ctx.outputDir, "results/deep/two.csv"), "utf8")).toBe("b")
    // the folder was taken whole; what fails the job is the one file it named and did not write
    expect(result).toMatchObject({ status: "failed", exitCode: 0, error: "The command ended well (exit 0), but an output it named could not be taken: summary.json: the job did not write this file" })
  } finally { await f.clean() }
})

test("a job with inputs says that it runs in a copy of them, and a program that is not in the copy is said to be", async () => {
  const f = await fixture([".venv/bin/python", "search.py"])
  f.job.inputs = ["search.py"]
  try {
    await expect(localProvider.run(f.job, f.ctx)).rejects.toThrow('The program ".venv/bin/python" is not in the copy this job runs in, which holds only its named inputs (search.py). Name the program by its full path, or run the job without inputs so that it runs in the project directory.')
    expect(f.log).toContain("This job named inputs, so it runs in a copy that holds only them (search.py), not in the project directory.")
  } finally { await f.clean() }
})

test("a program of the project that a job with inputs names by a relative path is taken from the project", async () => {
  const f = await fixture([".venv/bin/python", "search.py", "--out=results/x.txt"])
  const project = await mkdtemp(join(tmpdir(), "roguescientist-compute-project-"))
  try {
    await mkdir(join(project, ".venv/bin"), { recursive: true })
    await writeFile(join(project, ".venv/bin/python"), "#!/bin/sh\necho ran $1 in $(basename $PWD)\n", { mode: 0o755 })
    // a file of the project that is no program, and one that is in the copy, stay as they were written
    await writeFile(join(project, "search.py"), "print(1)\n"); await writeFile(join(f.ctx.inputDir, "search.py"), "print(1)\n")
    f.job.inputs = ["search.py"]; f.job.project = project
    expect(await programsFromProject(f.job.argv, f.ctx.inputDir, project)).toEqual({ argv: [join(project, ".venv/bin/python"), "search.py", "--out=results/x.txt"], taken: [".venv/bin/python"] })
    const result = await localProvider.run(f.job, f.ctx)
    expect(result).toMatchObject({ status: "completed", exitCode: 0 })
    expect(f.log).toContain('".venv/bin/python" is a program that is not in that copy: taken from the project directory, by its full path.')
    expect(f.log).toContain("ran search.py in input")
  } finally { await f.clean(); await rm(project, { recursive: true, force: true }) }
})
