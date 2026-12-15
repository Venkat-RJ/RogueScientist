/**
 * roguescientist run and resume: one turn of an agent without the interface, ended cleanly by a signal.
 */
import type { Item, PermissionMode } from "../core/types"
import { logError, start } from "./errors"
import { err, plain, quoted } from "./output"
import { findSession } from "./status"

/** The signals that end a headless turn, and the exit status each leaves behind. */
export const SIGNALS = { SIGINT: 130, SIGTERM: 143, SIGHUP: 129, SIGQUIT: 131 } as const
export type Signal = keyof typeof SIGNALS
/** The status of a program ended by a PIPE signal: what a shell expects of a command whose reader has gone away. */
export const UNREAD = 141
/**
 * Set by bin/roguescientist when a hangup was already being ignored as Rogue Scientist started, which is what nohup arranges.
 * A run started that way is meant to outlive its terminal, and a handler for the signal would undo that.
 */
export const hangupIgnored = process.env.ROGUESCIENTIST_HUP_IGNORED === "1"
export async function turn(o: { prompt: string; json: boolean; cwd: string; resume?: string; agent?: string; model?: string; mode?: PermissionMode; allowAll: boolean }): Promise<number> {
  const core = start({ cwd: o.cwd })
  const { lab } = core
  // A turn that cannot be recorded is not started: nothing would remain of it to continue. Asked before anything
  // is started, so that the answer is one sentence about the file and not a failed turn.
  lab.store.writable()
  await lab.refreshProviders()

  let sessionId: string
  if (o.resume) {
    await core.discovery.refresh()
    const record = findSession(core, o.resume)
    if (!record) { err(`No session matches ${quoted(o.resume)} (or the prefix is ambiguous). List them with: roguescientist sessions\n`); return 2 }
    sessionId = record.id
    if (o.agent || o.model) {
      const provider = o.agent ?? record.provider
      if (!lab.usable().some(p => p.id === provider)) { err(`Model provider ${quoted(provider)} is unavailable. Run: roguescientist status\n`); return 2 }
      const result = await lab.retarget(sessionId, { provider, model: o.model ?? (provider === record.provider ? record.model : undefined) })
      if (!result.ok) { err((result.message ?? "Open the session in Rogue Scientist to hand off its history.") + "\n"); return 2 }
    }
  } else {
    const target = o.agent ? { provider: o.agent, model: o.model ?? (o.agent === lab.config.default_agent ? lab.config.default_model : undefined) } : lab.defaultTarget()
    if (!target) { err("No agent is available. Run: roguescientist status\n"); return 1 }
    if (!o.agent && o.model) target.model = o.model
    if (!lab.providers.has(target.provider)) { err(`Unknown agent ${quoted(target.provider)}. Available: ${lab.usable().map(p => p.id).join(", ") || "none"}\n`); return 2 }
    sessionId = lab.createSession({ target, cwd: o.cwd }).record.id
  }
  const s = lab.session(sessionId)!
  // Everything is allowed when the option says so, or when the mode in force is allow-all. The requests are then
  // answered here rather than inside the session engine, so that each one is reported on the way.
  const mode = o.mode ?? lab.config.permission_mode
  const allowAll = o.allowAll || mode === "allow-all"
  s.permissionMode = mode === "allow-all" ? "ask" : mode

  // Whoever reads the output can leave before the run is over (roguescientist run "..." | head). Bun ignores the PIPE
  // signal a program is normally ended by then, and a write neither throws nor returns an error: its failure
  // comes back in the callback, and with no callback as a stack trace for every piece of the answer while the
  // agent works on unheard. So each write is watched. A reader that is gone ends the run the way a signal does,
  // and nothing more is written there. When the terminal itself is gone (EIO), the hangup signal that comes with
  // it ends the run. On stderr, where only remarks go, a reader that is gone is let pass.
  let stopped: number | undefined // the exit status of a run that was told to stop: the first reason counts
  let unread = false, over = false
  const failed = (e: Error | null | undefined, answer: boolean) => {
    const code = (e as { code?: string } | null | undefined)?.code
    if (!e || code === "EIO" || (code === "EPIPE" && (!answer || unread))) return
    if (code !== "EPIPE") throw e // not one of the ways a reader goes away: a defect, and it stays loud
    unread = true
    if (!over) stop(UNREAD, "nobody is reading the output any more: ")
  }
  const print = (text: string) => { if (!unread) process.stdout.write(text, e => failed(e, true)) }
  const remark = (text: string) => { process.stderr.write(text, e => failed(e, false)) }
  // Bun 1.3 also emits the broken pipe as the stream's "error" event, and with no listener prints it with its stack
  // trace under "cancelling…": the same failure, taken the same way
  process.stdout.on("error", e => failed(e, true))
  process.stderr.on("error", e => failed(e, false))
  const stop = (status: number, why = "") => { if (stopped !== undefined) return; stopped = status; remark(`\n  ${why}cancelling…\n`); void lab.cancel(sessionId) }

  const printed = new Map<string, number>()
  const reported = new Set<string>()
  let lastWasText = false
  const before = new Set(s.items.map(i => i.id))
  const asked = new Set<string>()
  let asking: Promise<void> = Promise.resolve()
  let inputEnded = false
  const pump = () => {
    for (const it of s.items as Item[]) {
      if (before.has(it.id)) continue
      if (o.json) {
        const done = it.kind === "assistant" || it.kind === "reasoning" ? !it.streaming : it.kind === "tool" ? !["pending", "running"].includes(it.status) : true
        if (done && !reported.has(it.id)) { reported.add(it.id); print(JSON.stringify({ type: it.kind, ...it }) + "\n") }
        continue
      }
      if (it.kind === "assistant") { const n = printed.get(it.id) ?? 0; if (it.text.length > n) { print(it.text.slice(n)); printed.set(it.id, it.text.length); lastWasText = true } }
      else if (it.kind === "tool" && !["pending", "running"].includes(it.status) && !reported.has(it.id)) { reported.add(it.id); remark(`${lastWasText ? "\n" : ""}  [${it.status}] ${plain(it.title)}\n`); lastWasText = false }
      else if (it.kind === "notice" && !reported.has(it.id)) { reported.add(it.id); remark(`${lastWasText ? "\n" : ""}  ${it.level}: ${plain(it.text)}\n`); lastWasText = false }
    }
    for (const req of s.pending) {
      if (asked.has(req.id)) continue
      asked.add(req.id)
      // one question at a time: an answer must never count for two requests. A request that could not be
      // answered at all would be waited on for good, so the turn is ended instead.
      asking = asking.then(() => decide(req)).catch(e => { logError("permission", e); stop(1, "a permission request could not be answered: ") })
    }
  }
  /** One line typed at the terminal. The end of its input (Ctrl+D) is an answer as well, and that answer is no. */
  const answer = () => new Promise<string>(res => {
    const done = (text: string) => { process.stdin.off("data", onData); process.stdin.off("end", onEnd); process.stdin.off("close", onEnd); process.stdin.pause(); res(text) }
    const onData = (d: unknown) => done(String(d).trim().toLowerCase())
    const onEnd = () => { inputEnded = true; done("") }
    process.stdin.on("data", onData); process.stdin.on("end", onEnd); process.stdin.on("close", onEnd)
    process.stdin.resume()
  })
  const decide = async (req: (typeof s.pending)[number]) => {
    // "Allow?" asks about this one time, so a yes is never turned into the agent's "always". --allow-all means every time anyway.
    const allow = req.options.find(x => x.kind === "allow") ?? (allowAll ? req.options.find(x => x.kind === "allow-always") : undefined)
    const deny = req.options.find(x => x.kind === "deny")
    const title = plain(req.title)
    // A read-only run changes nothing, whoever would say yes: Rogue Scientist refuses such a request before it gets here,
    // and ends the turn when the request has no answer that refuses.
    let choice = deny
    if (allowAll && allow && !req.needsPerson) { choice = allow; remark(`  allowed (allow-all): ${title}\n`) }
    else if (process.stdin.isTTY && !o.json && allow && !inputEnded) {
      // all of it, however long: what a command does last (send, delete) is what must be read before a yes
      remark(`\n  Permission needed: ${title}\n${(req.detail ?? "").split("\n").map(l => "    " + plain(l)).join("\n")}\n  Allow? [y/N] `)
      const reply = await answer()
      if (reply === "y" || reply === "yes") choice = allow
      else if (inputEnded) remark(`\n  denied (end of input): ${title}\n`)
    } else remark(`  denied (${inputEnded ? "end of input" : !allow ? `the request has no answer that allows it${allowAll ? "" : " this once"}` : o.json && process.stdin.isTTY ? "nobody is asked with --json" : "no terminal to ask"}): ${title}\n`)
    if (choice) { await lab.respondPermission(sessionId, req.id, choice.id); return }
    // The agent's request has no answer that refuses it. Any other of its answers would allow what was just
    // denied, so the denial is made the one way that is left: the turn ends.
    stop(1, "that request has no answer that refuses it, so the turn ends here: ")
  }
  const off = lab.bus.subscribe(`session:${sessionId}`, pump)
  // A signal cancels the turn, and the command then leaves the way it always does: the result is reported, the
  // session is closed and the agent is stopped. A second signal does not wait for the agent to confirm.
  let signals = 0
  const onSignal = (sig: Signal) => {
    if (++signals > 1) { void core.shutdown().catch(() => {}).finally(() => process.exit(SIGNALS[sig])); return }
    stop(SIGNALS[sig])
  }
  const handlers = (Object.keys(SIGNALS) as Signal[]).filter(sig => sig !== "SIGHUP" || !hangupIgnored).map(sig => { const h = () => onSignal(sig); process.on(sig, h); return () => process.off(sig, h) })

  await lab.send(sessionId, o.prompt)
  const end = await lab.waitForTurn(sessionId)
  over = true
  pump(); off()
  const usage = s.record.usage
  if (o.json) print(JSON.stringify({ type: "result", reason: end.reason, error: end.error, sessionId, nativeId: s.record.nativeId, provider: s.record.provider, model: s.record.model, usage: usage ?? null }) + "\n")
  else {
    if (lastWasText) print("\n")
    if (end.reason === "error") remark(`\n  failed: ${plain(end.error ?? "")}\n`)
    // only a conversation that was stored can be continued: one whose turns could not be written is gone with this command
    const kept = (() => { try { lab.flush(); return !!lab.store.session(sessionId) } catch { return false } })()
    remark(`\n  session ${sessionId}${usage?.outputTokens !== undefined ? ` · ${usage.outputTokens} output tokens (reported by the provider)` : ""}${kept ? ` · continue with: roguescientist resume ${sessionId}` : " · it could not be saved, so it cannot be continued"}\n`)
  }
  await core.shutdown()
  for (const remove of handlers) remove()
  return end.reason === "completed" ? 0 : end.reason === "cancelled" ? stopped ?? SIGNALS.SIGINT : 1
}
