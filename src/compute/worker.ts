import { trialOutcome } from "./trial"
import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync } from "node:fs"
import { dirname, join, sep } from "node:path"
import { inputManifest } from "./input-manifest"
import { providers } from "./providers"
import { appendLog, atomically, childPath, entries, failure, readState, requestStop, stateId, writeState } from "./state"
import { ComputeService } from "./service"
import { endedWellWith } from "./reason"
import { STOPPED_BY, type ComputeJob, type ComputeRuntime, type StoppedBy } from "./types"

/** Copy only the files the submitter named, with the same relative paths on either provider. */
function stageInputs(job: ComputeJob, directory: string) {
  if (!job.inputs.length && job.provider === "local") return job.project
  const destination = join(directory, "input")
  rmSync(destination, { recursive: true, force: true })
  mkdirSync(destination, { recursive: true, mode: 0o700 })
  const seen = new Set<string>()
  const copy = (path: string) => {
    if (seen.has(path)) return
    seen.add(path)
    const source = join(job.project, path), target = join(destination, path)
    const stat = lstatSync(source)
    if (stat.isSymbolicLink() || !realpathSync(source).startsWith(job.project.endsWith(sep) ? job.project : job.project + sep)) {
      throw new Error(`Input is a symlink or outside the project: ${path}`)
    }
    if (stat.isDirectory()) {
      mkdirSync(target, { recursive: true, mode: 0o700 })
      for (const entry of readdirSync(source)) copy(join(path, entry))
    } else if (stat.isFile()) {
      mkdirSync(dirname(target), { recursive: true, mode: 0o700 })
      copyFileSync(source, target)
    } else throw new Error(`Input is not a regular file or directory: ${path}`)
  }
  for (const source of job.inputs) copy(childPath(source))
  return destination
}

async function runJob(root: string, id: string, resume: boolean) {
  const directory = join(root, "jobs", id), file = join(directory, "record.json")
  const job = readState<ComputeJob>(file)
  if (!job) throw new Error("Compute job record is missing.")
  const save = () => writeState(file, job)
  const log = (text: string) => appendLog(job.logPath, text)
  const restoring = resume && job.startedAt !== undefined
  const provider = providers.get(job.provider)
  const stopping = () => existsSync(join(directory, "stop")) ||
    (job.deadlineAt !== undefined && Date.now() >= job.deadlineAt) ||
    (job.provider !== "local" && existsSync(join(root, "runtimes", job.runtimeId, "stop")))
  const stopHere = () => requestStop(directory)
  // who or what stopped it: the one named in the stop it was asked for, else its time limit or its machine given back
  const whyStopped = (): StoppedBy | undefined => {
    const asked = join(directory, "stop")
    if (existsSync(asked)) { try { const said = readFileSync(asked, "utf8").trim(); return STOPPED_BY.find(by => by === said) } catch { return undefined } }
    if (job.deadlineAt !== undefined && Date.now() >= job.deadlineAt) return "time"
    if (job.provider !== "local" && existsSync(join(root, "runtimes", job.runtimeId, "stop"))) return "machine"
    return undefined
  }
  process.on("SIGTERM", stopHere)
  process.on("SIGINT", stopHere)
  try {
    if (!provider) throw new Error(`Unknown compute provider ${job.provider}.`)
    if (!restoring && stopping()) {
      job.status = "cancelled"
      log("Stopped before submitting the command.\n")
      return
    }
    const inputDir = restoring ? (job.provider === "local" && !job.inputs.length ? job.project : join(directory, "input")) : stageInputs(job, directory)
    if (!restoring && inputDir !== job.project) writeState(join(directory, "inputs.json"), await inputManifest(inputDir))
    job.status = "running"
    job.startedAt ??= Date.now()
    job.endedAt = undefined
    job.error = undefined
    job.recoverable = undefined
    save()
    if (!restoring) log(`Starting ${job.name} on ${job.runtimeId}.\n`)
    else log("Checking the existing job after a worker interruption.\n")
    // Another machine has none of the project: a job sent to Kaggle without its script ended there on "can't open
    // file", with nothing to say that only named inputs travel (a live run, 2026-12-08).
    if (!restoring && job.provider !== "local") log(job.inputs.length
      ? `That machine has only the files this job named as inputs (${job.inputs.join(", ")}).\n`
      : "That machine has none of the project's files: this job named no inputs (--input FILE for each file it needs, its own script too).\n")
    const result = await provider.run(job, {
      jobDir: directory, inputDir, outputDir: job.outputDir, recovering: restoring,
      deadlineAt: job.deadlineAt, stopping, log,
      usage(usage) { job.usage = { ...job.usage, ...usage }; save() },
      state(state) { Object.assign(job, state); save() },
    })
    Object.assign(job, result)
    if (result.error) log(result.error + "\n")
    if (job.provider === "local" && result.status === "failed") {
      const others = entries(join(root, "jobs")).map(other => readState<ComputeJob>(join(root, "jobs", other, "record.json"))).filter((other): other is ComputeJob => !!other)
      const well = endedWellWith(job, others)
      if (well) log(well + "\n")
    }
  } catch (error) {
    job.status = restoring || job.provider !== "local" && job.startedAt !== undefined ? "disconnected" : "failed"
    job.error = failure(error)
    log(job.error + "\n")
  } finally {
    if (job.decision) job.outcome = trialOutcome(job, job.decision)
    if (job.status === "cancelled") { const by = whyStopped(); if (by) job.stoppedBy = by }
    job.endedAt = Date.now()
    if (job.startedAt !== undefined) job.usage = { ...job.usage, elapsedMs: job.usage?.elapsedMs ?? job.endedAt - job.startedAt }
    save()
    // The copy of the inputs is for the run. Once the job has ended for good it is removed: inputs.json keeps what
    // each file was, by its digest. A copy kept for every job stood at 154 GB by the count of the files after 672
    // jobs of one run (the ShareChat run, 2026-12-10). A job that can still be recovered keeps its copy.
    if ((job.status === "completed" || job.status === "failed" || job.status === "cancelled") && !job.recoverable) {
      try { rmSync(join(directory, "input"), { recursive: true, force: true }) } catch { /* a copy left behind costs room and nothing else */ }
    }
    process.off("SIGTERM", stopHere)
    process.off("SIGINT", stopHere)
  }
}

async function runLease(root: string, id: string, recovering: boolean) {
  const directory = join(root, "runtimes", id), file = join(directory, "record.json")
  const runtime = readState<ComputeRuntime>(file)
  if (!runtime) throw new Error("Compute lease record is missing.")
  const provider = providers.get(runtime.provider)
  if (!provider?.allocate || !provider.release) throw new Error("Compute provider cannot allocate runtimes.")
  const save = () => writeState(file, runtime)
  const stopping = () => existsSync(join(directory, "stop")) || Date.now() >= runtime.deadlineAt
  const stopHere = () => requestStop(directory)
  process.on("SIGTERM", stopHere)
  process.on("SIGINT", stopHere)
  let allocationError = runtime.allocatedAt === undefined && runtime.status === "releasing" ? runtime.error : undefined
  if (!recovering && !stopping()) {
    try {
      const { balanceUnits, ...hardware } = await provider.allocate(runtime)
      Object.assign(runtime, hardware)
      const ready = () => { Object.assign(runtime, { status: "ready", allocatedAt: Date.now() }); save() }
      // An agent's machine on units is set against the units free beside every machine held now, inside the lock
      // the other leases are written under: one that does not fit is given back below, as a machine that failed.
      if (runtime.withinUnits) atomically(root, () => {
        const over = new ComputeService(root).unitsOver(runtime, balanceUnits ?? 0)
        if (over) throw new Error(over)
        ready()
      })
      else ready()
    } catch (error) {
      allocationError = failure(error)
      runtime.error = allocationError
      requestStop(directory)
    }
  } else if (runtime.status !== "ready" && !(runtime.status === "disconnected" && runtime.allocatedAt && !stopping())) {
    requestStop(directory)
  }
  let nextCheck = Date.now() + 15_000
  while (!stopping()) {
    await Bun.sleep(Math.min(1000, Math.max(1, runtime.deadlineAt - Date.now())))
    if (stopping() || Date.now() < nextCheck || !provider.hasRuntime) continue
    nextCheck = Date.now() + 15_000
    try {
      if (!await provider.hasRuntime(runtime)) {
        requestStop(directory)
        runtime.status = "released"
        runtime.error = "Colab reported that this runtime has ended."
        save()
        return
      }
      if (runtime.status === "disconnected") {
        runtime.status = "ready"
        runtime.error = undefined
        save()
      }
    } catch (error) {
      runtime.status = "disconnected"
      runtime.error = `Unable to confirm the runtime status. Rogue Scientist will retry. ${failure(error)}`
      save()
    }
  }

  let interrupted = false
  const interruptRelease = () => { interrupted = true }
  process.on("SIGTERM", interruptRelease)
  process.on("SIGINT", interruptRelease)
  try {
    for (let attempt = 0; attempt < 12 && !interrupted; attempt++) {
      runtime.status = "releasing"
      save()
      try {
        await provider.release(runtime)
        runtime.status = allocationError ? "failed" : "released"
        runtime.error = allocationError
        save()
        break
      } catch (error) {
        runtime.status = "disconnected"
        runtime.error = `${allocationError ? allocationError + " " : ""}Release has not been confirmed. ${attempt < 11 && !interrupted ? "Rogue Scientist will retry." : "Recover or release the runtime to retry."} ${failure(error)}`
        save()
        if (attempt >= 11 || interrupted) break
        await Bun.sleep(15_000)
      }
    }
  } finally {
    process.off("SIGTERM", interruptRelease)
    process.off("SIGINT", interruptRelease)
    process.off("SIGTERM", stopHere)
    process.off("SIGINT", stopHere)
  }
}

if (import.meta.main) {
  const [, , root, kind, value, resume] = process.argv
  try {
    if (!root || !value || (kind !== "job" && kind !== "lease")) throw new Error("Missing compute worker arguments.")
    const id = stateId(value)
    await (kind === "job" ? runJob(root, id, resume === "recover") : runLease(root, id, resume === "recover"))
  } catch (error) {
    console.error(failure(error))
    process.exitCode = 1
  }
}
