import { existsSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import type { ComputeProvider, RunResult } from "./types"

/**
 * How much of a job's files Kaggle takes here (kaggle-job.py checks the same). Up to about 0.4 MB they travel inside the job's
 * script; more goes as one private dataset attached to it, which Rogue Scientist removes again when the job has ended.
 */
export const KAGGLE_INPUT_BYTES = 1024 * 1024 * 1024

interface KaggleQuota { gpuHoursAllowed: number; gpuHoursLeft: number; gpuHoursRefreshAt?: number }
/**
 * The account's weekly hours of GPU, as Kaggle reports them, asked at most once in five minutes: a number for whoever
 * decides where a job that needs a GPU goes, instead of "within the account's weekly hours".
 */
let quota: { at: number; found: Promise<KaggleQuota | undefined> } | undefined
function kaggleQuota(now = Date.now()): Promise<KaggleQuota | undefined> {
  if (!quota || now - quota.at > 300_000) {
    const uv = Bun.which("uv") ?? join(homedir(), ".local/bin/uv")
    const found = (async () => {
      const proc = Bun.spawn([uv, "run", "--no-project", "--no-config", "--script", join(import.meta.dir, "kaggle-job.py"), "quota"], { stdin: "ignore", stdout: "pipe", stderr: "ignore" })
      const out = await Promise.race([new Response(proc.stdout).text(), Bun.sleep(20_000).then(() => { proc.kill(); return "" })])
      const said = JSON.parse(out.trim().split("\n").at(-1) || "{}") as Partial<KaggleQuota>
      return typeof said.gpuHoursAllowed === "number" && typeof said.gpuHoursLeft === "number" ? said as KaggleQuota : undefined
    })().catch(() => undefined)
    quota = { at: now, found }
  }
  return quota.found
}

export const kaggleProvider: ComputeProvider = {
  id: "kaggle",
  async discover() {
    const installed = Bun.which("uv") ?? Bun.which(join(homedir(), ".local/bin/uv"))
    const home = join(homedir(), ".kaggle")
    const config = process.env.KAGGLE_CONFIG_DIR || home
    const credentials = process.env.KAGGLE_API_TOKEN || (process.env.KAGGLE_USERNAME && process.env.KAGGLE_KEY) ||
      [home, config, join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "kaggle")].some(dir =>
        ["credentials.json","kaggle.json","access_token"].some(name => existsSync(join(dir,name))))
    const hours = installed && credentials && process.env.NODE_ENV !== "test" ? await kaggleQuota() : undefined
    return { id: "kaggle", label: "Kaggle notebooks", status: !installed ? "unavailable" : credentials ? "available" : "connect", ...(hours ?? {}),
      message: !installed ? "Install uv to use Kaggle." : credentials ?
        "Private scripts, with a GPU when a job asks for one. Kaggle checks credentials and account quota at submission." : "Not connected: Settings, under Accounts for research.",
      // a GPU is the account's to have or not (Kaggle's weekly hours): asked for with --needs gpu, checked there
      ...(installed && credentials ? { accelerators: [{ id: "cpu", label: "CPU" }, { id: "gpu", label: "GPU" }] } : {}) }

  },
  async run(_job, ctx) {
    const uv = Bun.which("uv") ?? join(homedir(), ".local/bin/uv")
    const proc = Bun.spawn([uv, "run", "--no-project", "--no-config", "--script", join(import.meta.dir, "kaggle-job.py"), ctx.jobDir, ctx.recovering ? "recover" : "start"],
      { stdin: "ignore", stdout: "pipe", stderr: "pipe" })
    const [out, err, code] = await Promise.all([heard(proc.stdout, line => {
      // how the notebook stands on Kaggle, said while it is watched: in its queue, or started and until when
      const said = progressOf(line)
      if (said) ctx.state?.(said)
    }), new Response(proc.stderr).text(), proc.exited])
    if (code) throw new Error(err.trim().slice(-500) || "Kaggle notebook worker exited.")
    return JSON.parse(out.trim().split("\n").at(-1)!) as RunResult
  },
}

/** What the watcher wrote, whole, with each line handed over as it arrives. */
async function heard(stream: ReadableStream<Uint8Array>, line: (text: string) => void): Promise<string> {
  const decoder = new TextDecoder()
  let all = "", rest = ""
  for await (const chunk of stream as unknown as AsyncIterable<Uint8Array>) {
    const text = decoder.decode(chunk, { stream: true })
    all += text; rest += text
    let nl: number
    while ((nl = rest.indexOf("\n")) >= 0) { line(rest.slice(0, nl)); rest = rest.slice(nl + 1) }
  }
  return all
}

/** A line of the watcher that says how the notebook stands on Kaggle ({"progress": ...}), and nothing for any other line. */
export function progressOf(line: string): { status: "queued" | "running"; startedAt?: number; deadlineAt?: number } | undefined {
  if (!line.startsWith('{"progress"')) return undefined
  try {
    const said = (JSON.parse(line) as { progress?: Record<string, unknown> }).progress
    if (said?.status !== "queued" && said?.status !== "running") return undefined
    const at = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : undefined)
    const startedAt = at(said.startedAt), deadlineAt = at(said.deadlineAt)
    return { status: said.status, ...(startedAt ? { startedAt } : {}), ...(deadlineAt ? { deadlineAt } : {}) }
  } catch { return undefined }
}
