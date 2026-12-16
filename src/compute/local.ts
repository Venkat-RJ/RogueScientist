import { copyFile, lstat, mkdir, readdir, realpath, rm, stat, statfs } from "node:fs/promises"
import { constants, existsSync } from "node:fs"
import { availableParallelism, totalmem } from "node:os"
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path"
import { capture, toolEnv } from "../core/process"
import { sandboxed } from "../core/sandbox"
import { programMissing } from "./before-job"
import { failure, readState, writeState } from "./state"
import type { ComputeJob, ComputeProvider, ComputeResource, ComputeUsage, RunContext, RunResult } from "./types"

async function discover(cwd: string): Promise<ComputeResource> {
  const [disk, displays] = await Promise.all([
    statfs(cwd).catch(() => undefined),
    process.platform === "darwin"
      ? capture(["/usr/sbin/system_profiler", "SPDisplaysDataType", "-json"], 2500)
      : undefined,
  ])
  const resource: ComputeResource = {
    id: "local", label: "Local machine", status: "available",
    cpuCount: availableParallelism(), memoryBytes: totalmem(),
  }
  if (disk) {
    resource.storageBytes = disk.blocks * disk.bsize
    resource.freeBytes = disk.bavail * disk.bsize
  }
  if (displays?.ok) {
    try {
      const hardware = JSON.parse(displays.out) as {
        SPDisplaysDataType?: { _name?: string; sppci_model?: string; sppci_device_type?: string }[]
      }
      const gpu = hardware.SPDisplaysDataType?.find(device => device.sppci_device_type === "spdisplays_gpu")
      if (gpu) resource.gpuName = gpu.sppci_model ?? gpu._name
    } catch { /* the other system measurements remain available */ }
  }
  return resource
}

const isMissing = (error: unknown) => (error as NodeJS.ErrnoException).code === "ENOENT"

// ps is a setuid executable on macOS. A restricted worker may run a job but
// lack permission to spawn ps. Timing, process handles and exit codes still work.
function readProcessTable(args: string[]): string | undefined {
  try {
    const result = Bun.spawnSync(["/bin/ps", ...args], { env: { ...toolEnv(), LC_ALL: "C" }, timeout: 500 })
    return result.success ? result.stdout.toString().trim() : undefined
  } catch (error) {
    if (["EPERM", "EACCES", "ENOENT"].includes((error as NodeJS.ErrnoException).code ?? "")) return undefined
    throw error
  }
}

function processSignature(pid: number): string | undefined {
  const row = readProcessTable(["-o", "pgid=", "-o", "lstart=", "-p", String(pid)])
  if (!row) return undefined
  return row.startsWith(`${pid} `) ? row : undefined
}

function signalGroup(pid: number, signal: NodeJS.Signals | 0): boolean {
  try {
    process.kill(-pid, signal)
    return true
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === "ESRCH" || code === "EPERM") return false
    throw error
  }
}

function readUsage(pid: number, started: number): ComputeUsage {
  const rows = readProcessTable(["-A", "-o", "pgid=", "-o", "pcpu=", "-o", "rss="])
  const usage: ComputeUsage = { elapsedMs: performance.now() - started }
  if (!rows) return usage
  let cpu = 0
  let rssKiB = 0
  let sampled = false
  for (const line of rows.split("\n")) {
    const [group, percent, rss] = line.trim().split(/\s+/).map(Number)
    if (group !== pid || !Number.isFinite(percent) || !Number.isFinite(rss)) continue
    cpu += percent!
    rssKiB += rss!
    sampled = true
  }
  if (sampled) {
    usage.cpuPercent = cpu
    usage.memoryBytes = rssKiB * 1024
  }
  return usage
}

function isInside(root: string, path: string): boolean {
  const part = relative(root, path)
  return part !== "" && part !== ".." && !part.startsWith(`..${sep}`) && !isAbsolute(part)
}

/** The regular files under a directory, as paths from `root`. Links are left out. */
async function filesUnder(root: string, dir: string): Promise<string[]> {
  const found: string[] = []
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) found.push(...await filesUnder(root, path))
    else if (entry.isFile()) found.push(relative(root, path))
  }
  return found
}

async function collectOutputs(job: ComputeJob, ctx: RunContext): Promise<string[]> {
  if (!job.outputs.length) return []
  const errors: string[] = []
  const [sourceRoot, targetRoot] = await Promise.all([realpath(ctx.inputDir), realpath(ctx.outputDir)])
  // An output that is a directory stands for the files in it: a job that wrote its results into a folder and
  // named the folder ended as failed with its work done (a live run, 2026-12-07).
  const outputs: string[] = []
  for (const output of job.outputs) {
    try {
      const at = isAbsolute(output) ? undefined : await realpath(resolve(sourceRoot, output))
      if (at && isInside(sourceRoot, at) && (await lstat(at)).isDirectory()) { outputs.push(...await filesUnder(sourceRoot, at)); continue }
    } catch { /* said below, where the file is asked for */ }
    outputs.push(output)
  }
  for (const output of outputs) {
    try {
      const destination = resolve(targetRoot, output)
      if (isAbsolute(output) || !isInside(targetRoot, destination)) {
        throw new Error("Expected a relative file path inside the artifact directory")
      }
      let parent = targetRoot
      for (const component of relative(targetRoot, dirname(destination)).split(sep).filter(Boolean)) {
        parent = join(parent, component)
        await mkdir(parent).catch(error => {
          if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error
        })
        if (!(await lstat(parent)).isDirectory()) throw new Error("Artifact parent is not a directory")
      }
      const existing = await lstat(destination).catch(error => {
        if (!isMissing(error)) throw error
      })
      if (existing?.isFile()) continue
      if (existing) throw new Error("Artifact destination is not a regular file")
      const source = await realpath(resolve(sourceRoot, output))
      if (!isInside(sourceRoot, source) || !(await lstat(source)).isFile()) {
        throw new Error("Expected a regular file inside the working directory")
      }
      await copyFile(source, destination, constants.COPYFILE_EXCL)
    } catch (error) {
      // "it was not written" in those words: the bare ENOENT with a path inside Rogue Scientist's own directories read as a fault of Rogue Scientist's
      errors.push(isMissing(error) ? `${output}: the job did not write this file` : `${output}: ${failure(error)}`)
    }
  }
  if (errors.length) ctx.log(`Could not retrieve requested artifacts:\n${errors.join("\n")}\n`)
  return errors
}

async function stopRemainingGroup(pid: number): Promise<boolean> {
  if (!signalGroup(pid, "SIGTERM")) return false
  const deadline = Date.now() + 1250
  while (Date.now() < deadline && signalGroup(pid, 0)) await Bun.sleep(50)
  signalGroup(pid, "SIGKILL")
  return true
}

async function cleanUpExitedGroup(pid: number): Promise<boolean> {
  if (process.platform !== "darwin") return stopRemainingGroup(pid)
  // Python's multiprocessing tracker can still be exiting after the parent exits.
  // macOS may return EPERM when signaling a group containing only zombies.
  const hasLiveMember = () => {
    const members = readProcessTable(["-axo", "pgid=,stat="])
    if (members === undefined) return true // Use the process-group cleanup path after the grace period.
    return members.split("\n").some(line => {
      const [group, state] = line.trim().split(/\s+/)
      return Number(group) === pid && state && !state.startsWith("Z")
    })
  }
  if (!hasLiveMember()) return false
  await Bun.sleep(200)
  if (!hasLiveMember()) return false
  try { return await stopRemainingGroup(pid) }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EPERM" && !hasLiveMember()) return false
    throw error
  }
}

async function recover(job: ComputeJob, ctx: RunContext, marker: string): Promise<RunResult> {
  const recorded = readState<{ pid: number; signature: string }>(marker)
  let stopped = false
  if (recorded) {
    const { pid, signature } = recorded
    if (Number.isInteger(pid) && pid > 1 && signature && processSignature(pid) === signature) {
      stopped = await stopRemainingGroup(pid)
      if (stopped) {
        ctx.log("Stopped the previous local process group after losing its worker.\n")
        await rm(marker, { force: true })
      }
    }
  }
  await collectOutputs(job, ctx)
  if (stopped && ctx.stopping()) return { status: "cancelled", error: "Stopped by request after the local worker disconnected." }
  return { status: "disconnected", error: "The local worker exited before reporting completion. Resume from a saved checkpoint in a new job." }
}

async function readLog(
  reader: { read(): Promise<{ done: boolean; value?: Uint8Array }>; releaseLock(): void },
  log: RunContext["log"],
) {
  const decoder = new TextDecoder()
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      const chunk = decoder.decode(value, { stream: true })
      if (chunk) log(chunk)
    }
    const remaining = decoder.decode()
    if (remaining) log(remaining)
  } finally {
    reader.releaseLock()
  }
}

/**
 * The command of a job that runs in a copy of its inputs, with each program that is named by a relative path, is
 * not in the copy and is in the project directory named by its full path there. The project's own interpreter
 * (".venv/bin/python") is what nearly every such command begins with, and saying in the log why it was not found
 * did not keep the next path from failing the same way: three paths lost jobs to it in the first minutes of a run
 * (2026-12-08). Only a program is taken so: a file the job reads is still one of its inputs.
 */
export async function programsFromProject(argv: string[], copy: string, project: string): Promise<{ argv: string[]; taken: string[] }> {
  const taken: string[] = []
  let root: string
  try { root = await realpath(project) } catch { return { argv: [...argv], taken } }
  // Only rewrite the executable entrypoint (argv[0]), never arbitrary data/flag arguments, and prevent "../" escapes.
  // Keep the project-local path (not its symlink target) so virtualenv interpreters (.venv/bin/python) keep pyvenv.cfg.
  const out = [...argv]
  const word = out[0]
  if (word && word.includes("/") && !isAbsolute(word) && !word.startsWith("-") && !word.includes("=")) {
    let inCopy = false
    try { await lstat(join(copy, word)); inCopy = true } catch { /* not in the copy */ }
    if (!inCopy) {
      try {
        const candidate = resolve(root, word)
        if (!isInside(root, candidate)) return { argv: out, taken }
        const parentReal = await realpath(dirname(candidate))
        if (parentReal !== root && !isInside(root, parentReal)) return { argv: out, taken }
        const there = await stat(candidate)
        if (there.isFile() && (there.mode & 0o111)) {
          taken.push(word)
          out[0] = join(project, word)
        }
      } catch { /* keep original word */ }
    }
  }
  return { argv: out, taken }
}

async function run(job: ComputeJob, ctx: RunContext): Promise<RunResult> {
  const marker = join(ctx.jobDir, "local-process.json")
  if (ctx.recovering) return recover(job, ctx, marker)
  let stopped: string | undefined
  const stopReason = () => {
    if (ctx.deadlineAt !== undefined && Date.now() >= ctx.deadlineAt) return "Local job time limit reached."
    if (ctx.stopping()) return "Stopped by request."
  }
  stopped = stopReason()
  if (stopped) return { status: "cancelled", error: stopped }

  const started = performance.now()
  // A job that names inputs runs in a copy that holds only those files. The same command that works from the
  // project then fails there with a bare "no such file" (a virtualenv's python by a relative path, a module of
  // the project): seven jobs of one path failed that way in two minutes (a live run, 2026-12-07). So it is said
  // where the job runs, and what of its command is not there.
  const staged = job.inputs.length > 0
  if (staged) ctx.log(`This job named inputs, so it runs in a copy that holds only them (${job.inputs.join(", ")}), not in the project directory. A program or file it needs from the project is named as an input too, or by its full path.\n`)
  let argv = job.argv
  if (staged && resolve(job.project) !== resolve(ctx.inputDir)) {
    const from = await programsFromProject(job.argv, ctx.inputDir, job.project)
    argv = from.argv
    if (from.taken.length) ctx.log(`${from.taken.map(t => `"${t}"`).join(", ")} ${from.taken.length === 1 ? "is a program that is" : "are programs that are"} not in that copy: taken from the project directory, by ${from.taken.length === 1 ? "its" : "their"} full path.\n`)
  }
  let proc: ReturnType<typeof Bun.spawn<"ignore", "pipe", "pipe">>
  try {
    // Inside the fence of core/sandbox.ts, writing in its own folders, the project and Rogue Scientist's home. A
    // program that is not there is started as it is, so that its absence is said as before and not as the fence's.
    const program = argv[0] ?? "", there = program.includes("/") ? existsSync(resolve(ctx.inputDir, program)) : !!Bun.which(program, { PATH: toolEnv().PATH ?? "" })
    proc = Bun.spawn(there ? sandboxed(argv, [ctx.inputDir, ctx.outputDir, job.project]) : argv, {
      cwd: ctx.inputDir, detached: true, stdin: "ignore", stdout: "pipe", stderr: "pipe",
      env: {
        ...toolEnv(), PYTHONUNBUFFERED: "1",
        ROGUESCIENTIST_METRICS_FILE: join(ctx.outputDir, "metrics.jsonl"), ROGUESCIENTIST_ARTIFACT_DIR: ctx.outputDir, ROGUESCIENTIST_JOB_ID: job.id,
        // a job knows its own id on every machine: a script that named it for its checker ended on "ROGUESCIENTIST_JOB_ID:
        // unbound variable" after its search had run to the end (a live run, 2026-12-08)
      },
    })
  } catch (error) {
    const program = job.argv[0] ?? ""
    if ((error as NodeJS.ErrnoException).code === "ENOENT" && staged && program.includes("/") && !isAbsolute(program))
      throw new Error(`The program "${program}" is not in the copy this job runs in, which holds only its named inputs (${job.inputs.join(", ")}). Name the program by its full path, or run the job without inputs so that it runs in the project directory.`)
    // the runner's own words for it name a search path ("Executable not found in $PATH"), not what is wrong here
    const missing = (error as NodeJS.ErrnoException).code === "ENOENT" || /not found in \$PATH/.test(failure(error)) ? programMissing(program, job.project, staged) : undefined
    if (missing) throw new Error(missing)
    throw error
  }
  const readers = [proc.stdout.getReader(), proc.stderr.getReader()]
  const logs = Promise.allSettled(readers.map(reader => readLog(reader, ctx.log)))
  let force: ReturnType<typeof setTimeout> | undefined
  const watchStop = setInterval(() => {
    if (stopped || !(stopped = stopReason())) return
    ctx.log(`${stopped}\n`)
    if (!signalGroup(proc.pid, "SIGTERM")) proc.kill("SIGTERM")
    force = setTimeout(() => { signalGroup(proc.pid, "SIGKILL") }, 1250)
  }, 100)
  let usage: ComputeUsage = { elapsedMs: 0 }
  // The last look at a job says how it ended, not how it ran: a job seen at 3 cores midway was recorded as 1.0
  // (a live run, 2026-12-07). So the looks are averaged, and the highest is kept beside the average.
  let looks = 0, sum = 0, peak = 0, held = 0
  const sample = () => {
    const now = readUsage(proc.pid, started)
    if (now.cpuPercent !== undefined) { looks++; sum += now.cpuPercent; peak = Math.max(peak, now.cpuPercent) }
    if (now.memoryBytes !== undefined) held = Math.max(held, now.memoryBytes)
    usage = { ...usage, ...now, ...(looks ? { cpuAveragePercent: sum / looks, cpuPeakPercent: peak } : {}), ...(held ? { memoryPeakBytes: held } : {}) }
    ctx.usage(usage)
  }
  const monitor = setInterval(sample, 1000)
  let exitCode: number
  let leftover = false
  try {
    const signature = processSignature(proc.pid)
    if (signature) writeState(marker, { pid: proc.pid, signature })
    exitCode = await proc.exited
  } finally {
    clearInterval(watchStop)
    clearInterval(monitor)
    clearTimeout(force)
    leftover = await cleanUpExitedGroup(proc.pid)
    const drain = setTimeout(() => {
      for (const reader of readers) void reader.cancel().catch(() => {})
    }, 1000)
    const results = await logs
    clearTimeout(drain)
    for (const result of results) if (result.status === "rejected") ctx.log(`Could not read process output: ${failure(result.reason)}\n`)
    ctx.usage({ ...usage, elapsedMs: performance.now() - started })
    await rm(marker, { force: true })
  }
  const artifactErrors = await collectOutputs(job, ctx)
  if (stopped) return { status: "cancelled", exitCode, error: stopped }
  if (exitCode !== 0) return { status: "failed", exitCode, error: `Command exited with code ${exitCode}.` }
  if (leftover) return { status: "failed", exitCode, error: "The command exited with subprocesses still running. Rogue Scientist stopped the remaining process group." }
  // the program ended well and an output it named is not there: said as that, and not as a failure to "retrieve"
  if (artifactErrors.length) return { status: "failed", exitCode, error: `The command ended well (exit 0), but ${artifactErrors.length === 1 ? "an output it named" : `${artifactErrors.length} outputs it named`} could not be taken: ${artifactErrors[0]}` }
  return { status: "completed", exitCode }
}

export const localProvider: ComputeProvider = { id: "local", discover, run }
