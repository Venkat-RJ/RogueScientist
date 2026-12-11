import { existsSync, readFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import type { ComputeProvider, HfApproval, RunResult } from "./types"

/** How much of a job's files Hugging Face takes here (hf-job.py checks the same): they go through a private repository of the account. */
export const HF_INPUT_BYTES = 1024 * 1024 * 1024

const uvPath = () => Bun.which("uv") ?? Bun.which(join(homedir(), ".local/bin/uv"))

async function helper(...args: string[]) {
  const uv = uvPath()
  if (!uv) throw new Error("Install uv to use Hugging Face Jobs.")
  const process = Bun.spawn([uv,"run","--no-project","--no-config","--script",join(import.meta.dir,"hf-job.py"),...args],
    {stdin:"ignore", stdout:"pipe", stderr:"pipe"})
  const [out, err, code] = await Promise.all([new Response(process.stdout).text(), new Response(process.stderr).text(), process.exited])
  if (code) throw new Error(err.trim() || "Hugging Face Jobs request failed.")
  return JSON.parse(out)
}

export async function hfQuote(flavor: string, image: string): Promise<HfApproval> {
  const rate = await helper("quote", flavor)
  if (rate.flavor !== flavor || !rate.namespace || !Number.isSafeInteger(rate.microUsdPerMinute) || rate.microUsdPerMinute < 0)
    throw new Error("Hugging Face did not confirm the account and price.")
  return { ...rate, image }
}

export interface HfMachine { name: string; cpu: string; memory: string; gpu: string; microUsdPerMinute: number; availability: string }
/** The machines Hugging Face Jobs offers now, with what each costs by the minute. */
export const hfHardware = async (): Promise<HfMachine[]> => await helper("hardware")

/**
 * How the signed-in account pays, asked at most once in ten minutes. With prepaid billing a job can only be paid from
 * credit that was loaded before: that credit is the most that can be spent, and so an agent may start a job itself
 * (the person agreed, 2026-12-07, that within the limits of free compute the orchestrator chooses).
 */
let asked: { at: number; account: Promise<{ namespace: string; billingMode?: string }> } | undefined
export function hfAccount(now = Date.now()): Promise<{ namespace: string; billingMode?: string }> {
  if (!asked || now - asked.at > 600_000) {
    const account = helper("account") as Promise<{ namespace: string; billingMode?: string }>
    asked = { at: now, account }
    account.catch(() => { if (asked?.account === account) asked = undefined })
  }
  return asked.account
}

export interface HfCredits { balanceUsd: number; billingMode?: string; balances: { type?: string; balanceUsd: number; expiresAt?: string }[] }
/**
 * The account's credit as Hugging Face reports it, asked at most once in two minutes unless a fresh answer is wanted
 * (before a job is started). The person hoped the agent that leads the work could read how much credit is left,
 * choose a fitting machine from it and waste none (2026-12-07): this is that number.
 */
let credited: { at: number; credits: Promise<HfCredits> } | undefined
export function hfCredits(fresh = false, now = Date.now()): Promise<HfCredits> {
  if (fresh || !credited || now - credited.at > 120_000) {
    const credits = helper("credits") as Promise<HfCredits>
    credited = { at: now, credits }
    credits.catch(() => { if (credited?.credits === credits) credited = undefined })
  }
  return credited.credits
}

export const hfProvider: ComputeProvider = {
  id: "hf",
  async discover() {
    const cache = process.env.XDG_CACHE_HOME || join(homedir(), ".cache")
    const tokenPath = process.env.HF_TOKEN_PATH || join(process.env.HF_HOME || join(cache, "huggingface"), "token")
    const connected = !!(process.env.HF_TOKEN || process.env.HUGGING_FACE_HUB_TOKEN || existsSync(tokenPath))
    const installed = !!uvPath()
    // how the account pays decides whether an agent may start a job there by itself; when that cannot be asked, it may not
    const asking = installed && connected && process.env.NODE_ENV !== "test"
    const credits = asking ? await hfCredits().catch(() => undefined) : undefined
    const billingMode = credits?.billingMode ?? (asking ? await hfAccount().then(account => account.billingMode, () => undefined) : undefined)
    return { id:"hf", label:"Hugging Face Jobs", status: !installed ? "unavailable" : connected ? "available" : "connect",
      ...(billingMode ? { billingMode } : {}),
      ...(credits ? { creditUsd: credits.balanceUsd, credits: credits.balances.map(one => ({ type: one.type, usd: one.balanceUsd, expiresAt: one.expiresAt ? Date.parse(one.expiresAt) : undefined })) } : {}),
      message: !installed ? "Install uv to use Hugging Face Jobs." : connected ? (billingMode === "prepaid" ? "Paid from the account's prepaid credit. Agents may start jobs within it." : "Review hardware, rate and duration before each paid job.") : "Connect a Hugging Face account with compute credits." }
  },
  async run(_job, ctx) {
    // what the job uses of its machine is read by the helper while it runs and left in usage.json: passed on here, so
    // the Compute pane can draw it as it draws this computer's
    let last = ""
    const look = setInterval(() => {
      try {
        const text = readFileSync(join(ctx.jobDir, "usage.json"), "utf8")
        if (text !== last) { last = text; ctx.usage(JSON.parse(text)) }
      } catch { /* no reading yet */ }
    }, 2000)
    try { return await helper(ctx.recovering ? "recover" : "run", ctx.jobDir) as RunResult }
    finally { clearInterval(look) }
  },
}
