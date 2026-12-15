import { decodeReply, encodeInput, InvalidReplyFormat, plainWords, protocol } from "./cli-reply"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { Effort, LimitWindow, Provider } from "../core/types"
import { localClientPath, localClientSearchPath } from "../discovery/local-login"
import { LimitReached, ModelSession, type CompletionRequest } from "./openai"

/**
 * Grok, through xAI's own command (Grok Build, `grok`), on the sign-in the person made there.
 *
 * What the installed command said of itself on 2026-12-09 (grok 2.0.15, signed in with an X account):
 * - `grok models` names the sign-in and the models it gives: one, grok-4.7.
 * - `grok usage` says the plan as the service counts it, how much of it is used and when it starts afresh
 *   ("Plan: Free", "Usage: 7%", "Next reset: December 10, 23:04"). Three requests of one word each took 10% of it.
 * - A system prompt of Rogue Scientist's is not taken ("does not apply to grok-4.7 on Cursor-managed inference, which puts
 *   its own system instructions first"), so what Rogue Scientist has to say of the reply's form goes at the head of the
 *   message itself.
 * - "Grok 4.7 has no effort levels": an effort is not passed on.
 * - Each request carries about 30,000 tokens of the command's own, read from its cache from the second on.
 *
 * The command is started for every reply with the whole conversation, in an empty directory, with no tool of its
 * own asked for and one turn. Its key for the paid API is never handed to it (XAI_API_KEY is not passed on), and a
 * reply that did not come through the sign-in is refused.
 */
const ENV = ["HOME", "USER", "LOGNAME", "PATH", "TMPDIR", "LANG", "LC_ALL", "GROK_HOME"]
function grokEnv(): Record<string, string> {
  const env: Record<string, string> = {}
  for (const name of ENV) if (process.env[name]) env[name] = process.env[name]!
  env.PATH = localClientSearchPath()
  return env
}
async function run(args: string[], ms = 20_000): Promise<string> {
  const cli = localClientPath("grok")
  if (!cli) return ""
  try {
    const proc = Bun.spawn([cli, ...args], { env: grokEnv(), stdin: "ignore", stdout: "pipe", stderr: "ignore" })
    const timer = setTimeout(() => proc.kill("SIGKILL"), ms)
    try { return await new Response(proc.stdout).text() } finally { clearTimeout(timer); await proc.exited }
  } catch { return "" }
}

/** What `grok models` says: whether someone is signed in, and the models, the usual one first. Its words are not kept. */
export function grokModels(said: string): { signedIn: boolean; models: string[] } {
  const signedIn = /\blogged in\b/i.test(said) && !/\bnot logged in\b/i.test(said)
  const at = said.search(/^Available models:/im)
  const found = at < 0 ? [] : [...said.slice(at).matchAll(/^\s+(\*\s+)?([A-Za-z0-9][\w.:\/-]*)(\s+\(default\))?\s*$/gm)].map(m => ({ id: m[2]!, usual: !!m[1] || !!m[3] }))
  return { signedIn, models: [...found.filter(m => m.usual), ...found.filter(m => !m.usual)].map(m => m.id) }
}
/** Asked once a minute at most: the panes ask for an agent's state often. */
let asked: { at: number; said: Promise<ReturnType<typeof grokModels>> } | undefined
const modelsNow = () => {
  if (!asked || Date.now() - asked.at > 60_000) asked = { at: Date.now(), said: run(["models"]).then(grokModels) }
  return asked.said
}

/**
 * What `grok usage` says of the plan: its name, the share used, and when it starts afresh. The time is given as a
 * month, a day and an hour with no year: the next such time from now is meant.
 */
export function grokUsage(said: string, now = Date.now()): { plan?: string; usedPercent?: number; resetsAt?: number } {
  const plan = /^Plan:\s*(.+?)\s*$/m.exec(said)?.[1]
  const used = /^Usage:\s*(\d+(?:\.\d+)?)\s*%/m.exec(said)
  const reset = /^Next reset:\s*([A-Za-z]+)\s+(\d{1,2}),\s*(\d{1,2}):(\d{2})/m.exec(said)
  let resetsAt: number | undefined
  if (reset) {
    const month = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"].indexOf(reset[1]!.toLowerCase())
    if (month >= 0) {
      const year = new Date(now).getFullYear()
      const at = (y: number) => new Date(y, month, Number(reset[2]), Number(reset[3]), Number(reset[4])).getTime()
      resetsAt = at(year) >= now ? at(year) : at(year + 1)
    }
  }
  return { ...(plan ? { plan } : {}), ...(used ? { usedPercent: Number(used[1]) } : {}), ...(resetsAt !== undefined ? { resetsAt } : {}) }
}
/**
 * Whether a failed call says the allowance is used up ("You've hit your usage limit: Premium gives you more Agent
 * usage, plus Grok Bot, Grok, and X."). Grok said so while its own count of the plan stood under 100%, so the call
 * was read as any failure: nothing recorded that Grok was out, and the next round of views asked it again and
 * failed again (a live run, 2026-12-15). Read from its words, the turn ends at a limit, as Codex's does.
 */
export const grokLimitSaid = (failure: string) => /\bhit your usage limit\b|\busage limit (?:is |was |has been )?reached\b/i.test(failure)
/** The plan as one window of an agent's allowance, and whether it is used up. */
export function grokLimits(u: ReturnType<typeof grokUsage>): { windows: LimitWindow[]; reached: string | null } | undefined {
  if (u.usedPercent === undefined) return undefined
  return { windows: [{ name: "plan", usedPercent: u.usedPercent, ...(u.resetsAt !== undefined ? { resetsAt: u.resetsAt } : {}) }], reached: u.usedPercent >= 100 ? "usage limit" : null }
}

/** What a reply was sent, in the words every route says it in. Nothing when the command sent no count. */
export function grokSent(usage: unknown): string {
  const u = usage as Record<string, unknown> | undefined
  const count = (...names: string[]) => { for (const n of names) { const v = u?.[n]; if (typeof v === "number" && Number.isFinite(v) && v > 0) return v } return 0 }
  const fresh = count("inputTokens", "input_tokens"), read = count("cacheReadTokens", "cache_read_input_tokens"), written = count("cacheWriteTokens", "cache_creation_input_tokens")
  const all = fresh + read + written
  if (!all) return ""
  const n = (v: number) => v.toLocaleString("en-US")
  return `. The whole conversation was sent: ${n(all)} input tokens, ${n(read)} of them read from cache`
}

/** The form of a reply, said at the head of the message: the command takes no system prompt of Rogue Scientist's for this model. */
const HEAD = `${protocol}\nYou may also return your final answer as plain text. Only a standalone JSON tool request can run a tool.\nYou have no tools of your own here: do not try to run, read or search anything yourself. What follows is the input.`
const AGAIN = `${protocol}\nYour last response could not be decoded. Even a short acknowledgement must be JSON, for example {"answer":"Done."}. Output only the object. Nothing of that reply reached the person or the Board, so anything it held (a message, a brief) has to be given again.\nWhat follows is the input.`

async function complete(request: CompletionRequest, wanted?: Effort) {
  try { return await inference(request, wanted, false) }
  catch (err) {
    if (!(err instanceof InvalidReplyFormat) || request.signal.aborted) throw err
    request.emit({ type: "notice", level: "info", text: "Grok returned an unreadable reply. Retrying once." })
    request.emit({ type: "raw", direction: "in", data: err.message })
    return inference(request, wanted, true)
  }
}

type Part = { type?: string; text?: string }
async function inference({ id, model, messages, tools, signal, emit }: CompletionRequest, wanted?: Effort, retry = false) {
  const cli = localClientPath("grok")
  if (!cli) throw new Error("The Grok command was not found.")
  const cwd = await mkdtemp(join(tmpdir(), "roguescientist-grok-"))
  try {
    signal.throwIfAborted()
    await writeFile(join(cwd, "prompt.txt"), `${retry ? AGAIN : HEAD}\n\n${encodeInput({ tools, messages })}`)
    const args = ["--prompt-file", join(cwd, "prompt.txt"), "--verbatim", "--output-format", "stream-json", "--no-auto-update", "--no-memory", "--no-subagents", "--no-plan",
      "--disable-web-search", "--max-turns", "1", "--tools", "", "--cwd", cwd, "-m", model]
    const proc = Bun.spawn([cli, ...args], { cwd, env: grokEnv(), stdin: "ignore", stdout: "pipe", stderr: "pipe" })
    const stop = () => proc.kill("SIGKILL")
    signal.addEventListener("abort", stop, { once: true })
    try {
      let init: any, result: any, said = "", thoughts = "", own = ""
      const take = (line: string) => {
        let e: any
        try { e = JSON.parse(line) } catch { return }
        if (e.type === "system" && e.subtype === "init") init = e
        else if (e.type === "result") result = e
        else if (e.type === "thinking" && e.subtype === "delta" && typeof e.text === "string") thoughts += e.text
        else if (e.type === "assistant") {
          const parts: Part[] = Array.isArray(e.message?.content) ? e.message.content : []
          said = parts.filter(p => p.type === "text").map(p => p.text ?? "").join("\n").trim() || said
          // anything that is neither words nor thinking is a tool of the command's own at work
          own = parts.find(p => p.type !== "text" && p.type !== "thinking")?.type ?? own
        } else if (typeof e.type === "string" && /tool/i.test(e.type)) own = e.type
      }
      const decoder = new TextDecoder()
      let rest = ""
      const errors = new Response(proc.stderr).text().catch(() => "")
      for await (const chunk of proc.stdout as unknown as AsyncIterable<Uint8Array>) {
        rest += decoder.decode(chunk, { stream: true })
        const lines = rest.split("\n")
        rest = lines.pop() ?? ""
        for (const line of lines) if (line.trim()) take(line)
      }
      if (rest.trim()) take(rest)
      const code = await proc.exited
      signal.throwIfAborted()
      // what the plan stands at now: said with the reply, and known to Rogue Scientist as this agent's allowance
      const plan = grokUsage(await run(["usage"]))
      const limits = grokLimits(plan)
      if (limits) emit({ type: "limits", windows: limits.windows, reached: limits.reached })
      if (code || result?.is_error || !result) {
        const why = String(result?.result || result?.subtype || (await errors).trim().split("\n").filter(Boolean).pop() || "check the installed Grok command and its sign-in")
        // its own words for a used-up allowance, whatever its count of the plan says at that moment (grokLimitSaid)
        if (grokLimitSaid(why)) throw new LimitReached(`Grok said its usage limit is reached: ${why.slice(0, 350)}`, plan.resetsAt)
        if (limits?.reached) throw new Error(`Grok's plan is used up: usage limit reached${plan.resetsAt ? `, and it starts afresh on ${new Date(plan.resetsAt).toLocaleString("en-GB", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })}` : ""}.`)
        throw new Error(`Grok model call failed: ${why.slice(0, 350)}`)
      }
      const off = [
        init?.apiKeySource !== "login" ? `it was signed in by ${String(init?.apiKeySource ?? "an unknown way")} and not by the person's sign-in` : "",
        own ? `it used a tool of its own (${own})` : "",
      ].filter(Boolean)
      if (off.length) throw new Error(`Grok did not confirm a single turn on the sign-in with its own tools unused: ${off.join(", ")}.`)
      if (typeof init.model === "string") emit({ type: "session", model: init.model })
      const tokens = Number(result?.usage?.reasoningTokens ?? result?.usage?.reasoning_tokens) || 0
      const share = plan.usedPercent !== undefined ? `. ${plan.usedPercent}% of the Grok plan${plan.plan ? ` (${plan.plan})` : ""} is used` : ""
      emit({ type: "raw", direction: "in", data: `Grok CLI: ${init.model ?? model}, no effort levels${wanted ? ` (${wanted} was asked for and is not passed on)` : ""}, ${tokens ? `${tokens.toLocaleString("en-US")} reasoning tokens, ` : ""}one inference turn, no tool of its own used${grokSent(result?.usage)}${share}` })
      if (thoughts.trim()) emit({ type: "reasoning", id: id + "-r", text: thoughts.trim() })
      const answer = (typeof result.result === "string" ? result.result.trim() : "") || said
      // Plain text is display-only. A structured action must pass the same decoder and tool allowlist as on every route.
      const reply = plainWords(answer) ? { text: answer, calls: [] } : decodeReply(answer, tools, "Grok")
      if (reply.text) emit({ type: "text", id, text: reply.text })
      return reply
    } finally {
      signal.removeEventListener("abort", stop)
      if (proc.exitCode === null) stop()
      await proc.exited
    }
  } finally { await rm(cwd, { recursive: true, force: true }) }
}

export function grokModelProvider(maxRounds: number): Provider {
  const listModels = async () => (await modelsNow()).models.map((id, index) => ({ id, label: id, default: index === 0 }))
  return {
    id: "grok-cli", name: "Grok via Grok Build", kind: "model", category: "hosted",
    description: "Grok answers through xAI's installed command, on the sign-in made there. Rogue Scientist runs every project tool.",
    capabilities: { resume: false, cancel: true, steer: true, permissions: true, models: true, switchModel: true, usage: false, cost: false, streaming: false },
    async availability() {
      if (!localClientPath("grok")) return { installed: false, auth: "missing", detail: "Grok Build is not installed", blocked: "Install Grok Build and sign in: grok" }
      const now = await modelsNow()
      return now.signedIn && now.models.length ? { installed: true, auth: "ok", detail: "Signed in through Grok Build" }
        : { installed: true, auth: "missing", detail: "Grok unavailable", blocked: "Sign in through Grok Build: grok login" }
    },
    listModels,
    open: opts => new ModelSession(opts, { name: "Grok", base_url: "local-cli" }, maxRounds, "grok-cli", undefined, listModels, request => complete(request, opts.effort)),
  }
}
