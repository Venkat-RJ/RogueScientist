import { existsSync, mkdirSync, readFileSync, realpathSync } from "node:fs"
import { appendFile, lstat, mkdir, mkdtemp, readdir, rename, rm, stat, writeFile } from "node:fs/promises"
import { homedir, tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { rogueScientistHome } from "../store/paths"
import { childPath, readState, stateId, writeState } from "./state"
import type { ComputeHardware, ComputeJob, ComputeProvider, ComputeResource, ComputeRuntime, ComputeUsage, RunContext, RunResult } from "./types"

const version = "0.8.1"
const setup = `uv tool install --python 3.12 google-colab-cli==${version}`
const root = "/content/roguescientist-compute"
const responsePrefix = "ROGUESCIENTIST_COMPUTE_REPLY "
const transferLimit = 64 * 1024 * 1024
const accelerators = [
  { id: "cpu", label: "CPU" },
  ...["T4", "L4", "G4", "H100", "A100"].map(label => ({ id: label.toLowerCase(), label })),
  ...["v5e1", "v6e1"].map(id => ({ id, label: `TPU ${id}` })),
]
/** The machines Colab offers, by the name `allocate --accelerator` takes. */
export const colabAccelerators = accelerators.map(accelerator => accelerator.id)
const authRequired = "Connect Google Colab using the official CLI’s Google sign-in."
const configPath = () => process.env.ROGUESCIENTIST_COLAB_STATE || join(rogueScientistHome(), "compute", "colab", "sessions.json")

/**
 * What each kind of Colab machine was measured to use, in units an hour, the last time one was taken on units. Colab's
 * command says no rate for a machine before it is taken, only the account's rate at the moment (usage): the change in
 * that rate while a machine comes is the machine's, and it is kept here for the next time one is asked for.
 */
const ratesPath = () => `${configPath()}.rates.json`
export function colabRates(): Record<string, number> {
  try { return readState<Record<string, number>>(ratesPath()) ?? {} } catch { return {} }
}
function keepRate(accelerator: string, unitsPerHour: number) {
  mkdirSync(dirname(ratesPath()), { recursive: true, mode: 0o700 })
  writeState(ratesPath(), { ...colabRates(), [accelerator]: unitsPerHour })
}

class ColabConnectError extends Error {}

function colabCommand(): string | undefined {
  const userInstall = join(homedir(), ".local/bin/colab")
  return process.env.ROGUESCIENTIST_COLAB_COMMAND || Bun.which("colab") || (existsSync(userInstall) ? userInstall : undefined)
}

function colabArguments(): [string, ...string[]] {
  // Under the tests only a double runs. A lease worker started from inside a test process does not see what the test
  // set in process.env (Bun gives a child the environment the process began with), and one reached the person's own
  // Colab account and took a T4 for under a minute (2026-12-17). NODE_ENV does reach it.
  if (process.env.NODE_ENV === "test" && !process.env.ROGUESCIENTIST_COLAB_COMMAND) throw new Error("Live Google Colab is disabled during tests: name a double with ROGUESCIENTIST_COLAB_COMMAND.")
  const executable = colabCommand()
  if (!executable) throw new Error(`Install Google’s Colab CLI with ${setup}.`)
  const config = configPath()
  mkdirSync(dirname(config), { recursive: true, mode: 0o700 })
  return [executable, "--config", config, ...(process.env.ROGUESCIENTIST_COLAB_AUTH === "adc" ? ["--auth=adc"] : [])]
}

function summarizeCliError(message: string): string {
  return message.replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, "")
    .replace(/https?:\/\/[^\s]+/g, "[URL hidden]")
    .replace(/\b(?:token|Authorization)\s*[:=]\s*\S+/gi, "[credential hidden]")
    .split("\n").filter(line => /\[(?:colab|error)\]|(?:Error|Exception):/.test(line)).slice(-3)
    .join(" ").trim().slice(0, 550)
}

const versions = new Map<string, Promise<void>>()
async function requireVersion(args: [string, ...string[]]) {
  if (process.env.ROGUESCIENTIST_COLAB_COMMAND) return
  const executable = args[0]
  let check = versions.get(executable)
  if (!check) {
    check = (async () => {
      const proc = Bun.spawn([...args, "version"], { stdin: "ignore", stdout: "pipe", stderr: "ignore", timeout: 10_000 })
      const [output, code] = await Promise.all([new Response(proc.stdout).text(), proc.exited])
      if (code !== 0 || !output.split("\n").includes(`Version: ${version}`)) {
        throw new Error(`Rogue Scientist expects Google Colab CLI ${version}. Install it with ${setup}.`)
      }
    })()
    versions.set(executable, check)
  }
  try {
    await check
  } catch (error) {
    versions.delete(executable)
    throw error
  }
}

async function assertNoninteractiveAuth() {
  if (process.env.ROGUESCIENTIST_COLAB_COMMAND || process.env.ROGUESCIENTIST_COLAB_AUTH === "adc" || process.platform !== "darwin") return
  if (existsSync(join(homedir(), ".config", "colab-cli", "token.json"))) return
  // Query item existence without reading or printing its password.
  const proc = Bun.spawn(["/usr/bin/security", "find-generic-password", "-s", "google-colab-cli", "-a", "oauth_token"], {
    stdin: "ignore", stdout: "ignore", stderr: "ignore", timeout: 3000,
  })
  if (await proc.exited !== 0) throw new ColabConnectError(authRequired)
}

async function call(args: string[], timeout = 25_000): Promise<string> {
  const full = colabArguments()
  await requireVersion(full)
  await assertNoninteractiveAuth()
  const proc = Bun.spawn([...full, ...args], {
    stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout, env: { ...process.env, NO_COLOR: "1" },
  })
  const began = Date.now()
  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited,
  ])
  if (/To authorize colab-cli|Enter the authorization code|DefaultCredentialsError/.test(stdout + stderr)) {
    throw new ColabConnectError(authRequired)
  }
  if (code !== 0) {
    const detail = summarizeCliError(`${stdout}\n${stderr}`)
    // Rogue Scientist ended the command itself: what Colab did with the request is then not known, and the words say so.
    const cut = proc.signalCode && Date.now() - began >= timeout - 500
      ? ` Rogue Scientist stopped the command after ${Math.round(timeout / 1000)} s without an answer.` : ""
    throw new Error(`Colab ${args[0]} failed${detail ? `. ${detail}` : ` (exit ${code})`}.${cut}`)
  }
  return stdout
}

// Colab's command waits 120 s for one request for a machine, then asks whether the machine came all the same, and
// asks up to four times with 10, 20 and 40 s between: about nine minutes when a machine is slow to come. Cut before
// that (it was cut at 120 s, the moment of its first look), the machine can come with nobody to write its name down.
const NEW_MS = 10 * 60_000

export const colabUsage = () => usage()
async function usage(): Promise<{ balanceUnits: number; unitsPerHour: number }> {
  const stdout = await call(["usage"])
  const balanceUnits = Number(/^Current balance: (\d+(?:\.\d+)?) compute units$/m.exec(stdout)?.[1])
  const unitsPerHour = Number(/^Usage rate: (\d+(?:\.\d+)?)\/hr$/m.exec(stdout)?.[1])
  if (!Number.isFinite(balanceUnits) || !Number.isFinite(unitsPerHour)) throw new Error("Colab did not report its account compute-unit balance and rate.")
  return { balanceUnits, unitsPerHour }
}

async function eligibility(): Promise<Map<string, boolean> | undefined> {
  // Reuse the pinned CLI's authorized HTTP session. Credentials stay in its Python process.
  if (process.env.ROGUESCIENTIST_COLAB_COMMAND) return
  try {
    const [colab] = colabArguments()
    const python = join(dirname(realpathSync(colab)), "python")
    if (!existsSync(python)) return
    const probe = [
      "import json, sys",
      "from colab_cli.auth import AuthProvider, get_credentials",
      "with get_credentials(provider=AuthProvider(sys.argv[1])) as google:",
      "    response = google.get('https://colaboratory.googleapis.com/v1beta/runtimespecs', timeout=8)",
      "    response.raise_for_status()",
      "    infos = [(item['key']['accelerator'].lower(), item.get('eligible', False)) for item in response.json()['runtimeSpecs']]",
      "    print(json.dumps(infos))",
    ].join("\n")
    const proc = Bun.spawn([python, "-c", probe, process.env.ROGUESCIENTIST_COLAB_AUTH === "adc" ? "adc" : "oauth2"], {
      stdin: "ignore", stdout: "pipe", stderr: "ignore", timeout: 10_000,
    })
    const [stdout, code] = await Promise.all([new Response(proc.stdout).text(), proc.exited])
    if (code !== 0) return
    const specs = new Map<string, boolean>()
    for (const [accelerator, eligible] of JSON.parse(stdout) as [string, boolean][]) {
      const id = accelerator === "none" ? "cpu" : accelerator
      specs.set(id, (specs.get(id) ?? false) || eligible)
    }
    return specs
  } catch {
    // Project or account policy can gate the public API while the CLI still works.
  }
}

async function sessions(timeout = 25_000): Promise<Map<string, string>> {
  const result = new Map<string, string>()
  const stdout = await call(["sessions"], timeout)
  for (const line of stdout.split("\n")) {
    const session = /^\[([^\]]+)\] (\S+) \| Hardware: .+ \| Shape: .+ \| Variant: (?:DEFAULT|GPU|TPU)$/.exec(line.trim())
    if (session?.[1] && session[2]) result.set(session[2], session[1])
  }
  if (!result.size && !stdout.split("\n").some(line => line.trim() === "[colab] No active sessions found on server.")) {
    throw new Error("Colab did not return a recognizable runtime listing.")
  }
  return result
}

function sessionEndpoint(assignments: Map<string, string>, id: string): string | undefined {
  return [...assignments].find(([, name]) => name === id)?.[0]
}

type AllocationReceipt = { previousEndpoints: string[]; endpoint?: string }
function allocationReceipt(id: string): string {
  const path = `${configPath()}.receipts`
  mkdirSync(path, { recursive: true, mode: 0o700 })
  return join(path, `${id}.json`)
}

const sessionQueues = new Map<string, Promise<void>>()
async function inSession<T>(id: string, action: () => Promise<T>): Promise<T> {
  const result = (sessionQueues.get(id) ?? Promise.resolve()).then(action)
  const next = result.then(() => {}, () => {})
  sessionQueues.set(id, next)
  try {
    return await result
  } finally {
    if (sessionQueues.get(id) === next) sessionQueues.delete(id)
  }
}

let workerSource: string | undefined
async function remote<T>(session: string, request: Record<string, unknown>): Promise<T> {
  workerSource ??= readFileSync(new URL("./colab-worker.py", import.meta.url)).toString("base64")
  const payload = Buffer.from(JSON.stringify(request)).toString("base64")
  const code = `import base64, json\n_namespace = {'__name__': '_roguescientist_colab'}\n_source = base64.b64decode('${workerSource}')\nexec(compile(_source, 'roguescientist-colab-worker.py', 'exec'), _namespace)\n_payload = json.loads(base64.b64decode('${payload}'))\nprint('${responsePrefix}' + json.dumps(_namespace['handle'](_payload, _source), separators=(',', ':')))\n`
  const tmp = await mkdtemp(join(tmpdir(), "roguescientist-colab-"))
  try {
    const script = join(tmp, "control.py")
    await writeFile(script, code, { mode: 0o600 })
    const stdout = await inSession(session, () => call(["exec", "-s", session, "--timeout", "20", "--file", script], 45_000))
    const response = stdout.split("\n").find(line => line.startsWith(responsePrefix))
    if (!response) throw new Error("The Colab runtime did not confirm the job-control request.")
    return JSON.parse(response.slice(responsePrefix.length)) as T
  } finally {
    await rm(tmp, { recursive: true, force: true })
  }
}

type FileEntry = { path: string; size: number; mode: number }
async function collectInputs(directory: string) {
  const files: FileEntry[] = []
  const directories: string[] = []
  async function walk(relative: string) {
    for (const item of await readdir(join(directory, relative))) {
      const path = relative ? `${relative}/${item}` : item
      const entry = await lstat(join(directory, path))
      childPath(path)
      if (entry.isDirectory()) {
        directories.push(path)
        await walk(path)
      } else {
        if (!entry.isFile() || entry.size > transferLimit) throw new Error(`Colab input ${path} must be a regular file no larger than 64 MiB.`)
        files.push({ path, size: entry.size, mode: entry.mode })
      }
    }
  }
  await walk("")
  return { directories, files }
}

interface Chunk { data: string; more: boolean }
interface RemoteStatus {
  status: "missing" | "lost" | "running" | "completed" | "failed" | "cancelled"
  log: Chunk
  metrics: Chunk
  usage?: ComputeUsage
  exitCode?: number
  error?: string
}

async function retrieve(session: string, id: string, outputs: string[], outputDir: string) {
  type Artifact = { path: string; remotePath: string; size: number; sha256: string }
  const manifest = await remote<Artifact[]>(session, { action: "manifest", id, outputs, maxSize: transferLimit })
  for (const { path, remotePath, size, sha256 } of manifest) {
    childPath(path)
    childPath(remotePath)
    if (/^(?:metrics\.jsonl|run\.log)(?:$|\/)/.test(path) || !/^(?:artifacts|work)\//.test(remotePath) ||
        !Number.isSafeInteger(size) || size < 0 || size > transferLimit || !/^[a-f0-9]{64}$/.test(sha256)) {
      throw new Error(`The Colab runtime reported an invalid artifact path or size for ${path}.`)
    }
    let directory = outputDir
    if (!(await lstat(directory)).isDirectory()) throw new Error("Colab artifact destination must be a directory.")
    for (const part of path.split("/").slice(0, -1)) {
      directory = join(directory, part)
      await mkdir(directory).catch(error => {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error
      })
      if (!(await lstat(directory)).isDirectory()) throw new Error(`Colab artifact parent for ${path} must be a directory.`)
    }
    const staging = await mkdtemp(join(directory, ".colab-transfer-"))
    try {
      const file = join(staging, "download")
      await call(["download", "-s", session, `${root}/${id}/${remotePath}`, file], 120_000)
      const digest = new Bun.CryptoHasher("sha256")
      for await (const bytes of Bun.file(file).stream()) digest.update(bytes)
      if ((await stat(file)).size !== size || digest.digest("hex") !== sha256) throw new Error(`Colab artifact ${path} failed its transfer integrity check.`)
      await rename(file, join(outputDir, path))
    } finally {
      await rm(staging, { recursive: true, force: true })
    }
  }
}

async function run(job: ComputeJob, ctx: RunContext): Promise<RunResult> {
  const id = job.id
  const session = job.runtimeId
  if (!session || !ctx.deadlineAt) return { status: "failed", error: "A Colab job requires an approved runtime lease." }
  stateId(session)
  stateId(id)
  const deadlineAt = ctx.deadlineAt
  let launchError: string | undefined
  if (!ctx.recovering) {
    let files: FileEntry[]
    try {
      const input = await collectInputs(ctx.inputDir)
      files = input.files
      if (ctx.stopping() || Date.now() >= deadlineAt) return { status: "cancelled" }
      await remote(session, { action: "prepare", id, directories: input.directories })
      for (const { path } of files) {
        if (ctx.stopping() || Date.now() >= deadlineAt) return { status: "cancelled" }
        await call(["upload", "-s", session, join(ctx.inputDir, path), `${root}/${id}/work/${path}`], 120_000)
      }
    } catch (error) {
      return { status: "failed", error: `Could not stage the Colab job inputs. ${String(error)}` }
    }
    if (ctx.stopping() || Date.now() >= deadlineAt) return { status: "cancelled" }
    try {
      await remote(session, { action: "launch", id, deadlineAt, argv: job.argv, files })
    } catch (error) {
      // A dropped reply can occur after Colab has started the job.
      launchError = String(error)
    }
  }

  let logOffset = 0
  const metricsPath = join(ctx.outputDir, "metrics.jsonl")
  let metricsOffset = await stat(metricsPath).then(info => info.size, () => 0)
  const progressPath = join(ctx.jobDir, "colab-log-offset.json")
  if (ctx.recovering) logOffset = readState<number>(progressPath) ?? 0
  const decoder = new TextDecoder()
  let cancellationReported = false
  let failures = 0
  // What the machine has, asked once, and the mean and the most of what the job used of its processors: the last
  // reading alone says only how the job ended (as for this computer, local.ts).
  const machine = await remote<ComputeHardware>(session, { action: "hardware" }).then(
    has => ({ ...(has.cpuCount ? { cpuCount: has.cpuCount } : {}), ...(has.memoryBytes ? { memoryTotalBytes: has.memoryBytes } : {}) }), () => ({}))
  let looks = 0, sum = 0, peak = 0
  while (true) {
    let status: RemoteStatus
    try {
      if (!cancellationReported && (ctx.stopping() || Date.now() >= deadlineAt)) {
        await remote(session, { action: "cancel", id })
        cancellationReported = true
      }
      status = await remote<RemoteStatus>(session, { action: "poll", id, logOffset, metricsOffset })
      failures = 0
    } catch (error) {
      // The machine's time was over and it was given back while this job was being stopped: it cannot be asked any
      // more, and never will. That is a job stopped at its time limit, not one whose end is unknown. A job started
      // 145 seconds before the end of its machine stood as "disconnected" with "Session not found" (2026-12-09).
      if (Date.now() >= deadlineAt && /Session '[^']*' not found/.test(String(error))) {
        const at = new Date(deadlineAt), clock = `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`
        return { status: "cancelled", error: `The time of its Colab machine was over at ${clock} and the machine was given back before the job ended. What the job had written there did not come back.` }
      }
      if (++failures >= 3 || Date.now() >= deadlineAt) {
        return { status: "disconnected", error: `Colab could not confirm job status. ${String(error)}` }
      }
      await Bun.sleep(1500)
      continue
    }

    const log = Buffer.from(status.log.data, "base64")
    const metrics = Buffer.from(status.metrics.data, "base64")
    if (log.length) {
      ctx.log(decoder.decode(log, { stream: true }))
      logOffset += log.length
      writeState(progressPath, logOffset)
    }
    if (metrics.length) {
      await appendFile(metricsPath, metrics, { mode: 0o600 })
      metricsOffset += metrics.length
    }
    if (status.usage) {
      const cpu = status.usage.cpuPercent
      if (cpu !== undefined) { looks++; sum += cpu; peak = Math.max(peak, cpu) }
      ctx.usage({ ...status.usage, ...machine, ...(looks ? { cpuAveragePercent: sum / looks, cpuPeakPercent: peak } : {}) })
    }
    if (status.log.more || status.metrics.more) continue
    if (status.status === "missing" || status.status === "lost") {
      return { status: "disconnected", error: status.error || launchError || "Colab did not confirm a running job or final result." }
    }
    if (status.status !== "running") {
      const end = decoder.decode()
      if (end) ctx.log(end)
      if (status.status === "completed" && status.exitCode !== 0) {
        return { status: "disconnected", error: "Colab did not confirm a successful exit code." }
      }
      try {
        await retrieve(session, id, status.status === "completed" ? job.outputs : [], ctx.outputDir)
      } catch (error) {
        if (status.status === "completed") {
          return { status: "failed", exitCode: 0, recoverable: true, error: `The remote command exited successfully, but artifact retrieval failed. ${String(error)}` }
        }
        const detail = `Could not retrieve partial Colab artifacts. ${String(error)}`
        status.error = status.error ? `${status.error}\n${detail}` : detail
      }
      return { status: status.status, exitCode: status.exitCode, error: status.error }
    }
    if (Date.now() > deadlineAt + 30_000) return { status: "disconnected", error: "Colab did not confirm shutdown before the runtime lease expired." }
    await Bun.sleep(1500)
  }
}

export const colabProvider: ComputeProvider = {
  id: "colab",
  async discover(): Promise<ComputeResource> {
    const resource = { id: "colab", label: "Google Colab", accelerators }
    try {
      const balance = await usage()
      const specs = await eligibility()
      return {
        ...resource, status: "available", ...balance,
        accelerators: accelerators.map(accelerator => ({ ...accelerator, eligible: specs?.get(accelerator.id) })),
        message: specs ? "Google reported account eligibility. Actual capacity is checked at allocation." :
          "Accelerator options supported by the CLI. Account eligibility and capacity are confirmed at allocation.",
      }
    } catch (error) {
      return { ...resource, status: error instanceof ColabConnectError ? "connect" : "unavailable", message: error instanceof Error ? error.message : String(error) }
    }
  },
  async connect() {
    const args = colabArguments()
    await requireVersion(args)
    const proc = Bun.spawn([...args, "usage"], { stdin: "inherit", stdout: "inherit", stderr: "inherit" })
    if (await proc.exited !== 0) throw new Error("Google Colab authorization did not complete.")
  },
  async allocate(runtime: ComputeRuntime): Promise<ComputeHardware & { unitsPerHour?: number; balanceUnits?: number }> {
    stateId(runtime.id)
    if (runtime.maxUnits !== undefined) throw new Error("Google Colab does not enforce a per-runtime compute-unit cap.")
    if (Date.now() >= runtime.deadlineAt) throw new Error("The approved Colab runtime lease has expired.")
    const accelerator = runtime.accelerator.toLowerCase()
    if (!accelerators.some(entry => entry.id === accelerator)) throw new Error(`Unsupported Colab accelerator ${accelerator}.`)
    // An agent's machine on units: the account's rate is read before the request and again once the machine is
    // there, and the change is what this machine uses (the person's word, 2026-12-17: as Hugging Face's credit).
    const account = runtime.withinUnits ? await usage().catch(() => undefined) : undefined
    if (runtime.withinUnits && !account) throw new Error("Colab did not report the account's usage rate just now, so what this machine would use is not known. Nothing was started.")
    // Without paid units Colab has its free machines: processors, and a T4 when one is free. Whether one is there
    // now is Colab's to say, at the request. Every other accelerator needs units.
    if (accelerator !== "cpu" && accelerator !== "t4" && (account ?? await usage()).balanceUnits <= 0) throw new Error("Colab reported no paid compute units, and this accelerator needs them. Without units there is the processor machine and, when one is free, a T4.")
    const variant = accelerator === "cpu" ? [] : [accelerator.startsWith("v") ? "--tpu" : "--gpu", accelerator]
    const before = await sessions()
    const receiptPath = allocationReceipt(runtime.id)
    let endpoint = sessionEndpoint(before, runtime.id)
    const prior = readState<AllocationReceipt>(receiptPath)
    if (!endpoint) {
      if (prior) throw new Error("An earlier Colab allocation attempt requires reconciliation before another can be made.")
      if (Date.now() >= runtime.deadlineAt) throw new Error("The approved Colab runtime lease has expired.")
      writeState(receiptPath, { previousEndpoints: [...before.keys()] } satisfies AllocationReceipt)
      try {
        await call(["new", "-s", runtime.id, ...variant], Math.min(NEW_MS, Math.max(1, runtime.deadlineAt - Date.now())))
      } catch (error) {
        const said = error instanceof Error ? error.message : ""
        // Google emitted this only after rejecting the request for the accelerator.
        if (/Backend rejected accelerator|Allocation refused \(precondition failed\)/.test(said)) {
          await rm(receiptPath, { force: true })
        }
        // "Service unavailable" is Colab's answer when it has no such machine to give (a free T4, at 5 in the
        // morning of 2026-12-09). It answered, so nothing is still on its way: where its list, read after, holds
        // nothing that was not there before, none was given. Left open, the lease stood as "Rogue Scientist will keep
        // checking" for the 45 minutes of its time, and read as a machine that might still come.
        else if (/Backend returned HTTP 503/.test(said)) {
          try {
            const after = await sessions()
            if (![...after.keys()].some(ref => !before.has(ref))) await rm(receiptPath, { force: true })
          } catch { /* the list was not read: the request stays open, as before */ }
        }
        throw error
      }
      endpoint = sessionEndpoint(await sessions(), runtime.id)
    }
    if (!endpoint) throw new Error("Colab did not confirm the new runtime assignment.")
    writeState(receiptPath, { previousEndpoints: prior?.previousEndpoints ?? [...before.keys()], endpoint } satisfies AllocationReceipt)
    const hardware = await remote<ComputeHardware>(runtime.id, { action: "hardware" })
    if (variant[0] === "--gpu" && !hardware.gpuName) throw new Error("The allocated Colab runtime did not report an NVIDIA GPU.")
    if (!account) return hardware
    // read once the machine has answered: by then Colab counts it in the account's rate
    const after = await usage().catch(() => undefined)
    if (!after) throw new Error("Colab did not report the account's usage rate once this machine was there, so what it uses an hour is not known. It is given back at once.")
    const unitsPerHour = Math.round((after.unitsPerHour - account.unitsPerHour) * 10_000) / 10_000
    if (!(unitsPerHour > 0)) throw new Error(`Colab's usage rate read ${account.unitsPerHour} units an hour before this machine came and ${after.unitsPerHour} once it was there, so what it uses an hour is not known. It is given back at once.`)
    keepRate(accelerator, unitsPerHour)
    return { ...hardware, unitsPerHour, balanceUnits: account.balanceUnits }
  },
  async hasRuntime(runtime: ComputeRuntime) {
    stateId(runtime.id)
    const receipt = readState<AllocationReceipt>(allocationReceipt(runtime.id))
    const assigned = await sessions(Math.min(8000, Math.max(1, runtime.deadlineAt - Date.now())))
    return receipt?.endpoint ? assigned.has(receipt.endpoint) : Boolean(sessionEndpoint(assigned, runtime.id))
  },
  async release(runtime: ComputeRuntime) {
    stateId(runtime.id)
    const receiptPath = allocationReceipt(runtime.id)
    const receipt = readState<AllocationReceipt>(receiptPath)
    if (!receipt) return  // This lease never reached the allocation request.
    const assigned = await sessions()
    const named = sessionEndpoint(assigned, runtime.id)
    const endpoint = receipt?.endpoint ?? named
    const unnamed = endpoint ? [] : [...assigned].filter(([ref, name]) => name === "?" && !receipt.previousEndpoints.includes(ref)).map(([ref]) => ref)
    if (unnamed.length) {
      throw new Error(`Colab reports an unnamed runtime after an uncertain allocation: ${unnamed.join(", ")}, not in the list before this request. Only the account owner's session list can identify that runtime for release.`)
    }
    if (!endpoint) {
      // The time of the lease is over and Colab lists nothing that came of the request: none was given.
      if (Date.now() >= runtime.deadlineAt) { await rm(receiptPath, { force: true }); return }
      throw new Error("Colab has not confirmed the result of the allocation request. Rogue Scientist will keep checking the session list.")
    }
    if (named && endpoint !== named) throw new Error("The named Colab session differs from this lease’s allocation receipt.")
    if (!assigned.has(endpoint)) return
    let stopError: unknown
    try {
      await inSession(runtime.id, () => call(["stop", "-s", named ? runtime.id : endpoint], 45_000))
    } catch (error) {
      stopError = error
    }
    const remaining = await sessions()
    if (remaining.has(endpoint) || [...remaining.values()].includes(runtime.id)) {
      throw new Error(`Colab has not confirmed runtime release.${stopError ? ` ${String(stopError)}` : ""}`)
    }
  },
  run,
}
