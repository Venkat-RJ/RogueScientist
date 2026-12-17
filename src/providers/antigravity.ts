/** Google's signed-in Antigravity CLI owns its native tools and conversations. */
import { execFile } from "node:child_process"
import { mkdtempSync, rmSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import { join } from "node:path"
import { promisify } from "node:util"
import { localClientPath, localClientSearchPath } from "../discovery/local-login"
import type { AgentEvent, AgentSession, Availability, ModelInfo, OpenOptions, PermissionOption, Provider, ToolKind } from "../core/types"
import { antigravityLimit, antigravityUsage } from "../core/limits"
import { CLIENT_INFO, Emitter, reportUnread } from "./emitter"
import { asText, list, num, obj, str } from "../core/json"
import { endChild, ownFirst, readLines, requireCwd, toolEnv } from "../core/process"

type Json = Record<string, any>
const KIND: Record<string, ToolKind> = { read: "read", edit: "edit", delete: "edit", move: "edit", search: "search", execute: "exec", think: "think", fetch: "fetch", other: "other", switch_mode: "other" }
// What an agent sends is read as JSON whose fields can be missing or of another type (see emitter.ts).
const kindOf = (kind: unknown): ToolKind => (typeof kind === "string" && Object.hasOwn(KIND, kind) ? KIND[kind]! : "other")
/** The id a message names. Without one there is nothing to attach it to: this throws, and the line handler leaves the message out and says so. */
const idOf = (v: unknown): string => { const id = str(v); if (!id) throw new Error("the message names no id"); return id }

/**
 * What one turn used, by Antigravity's own count: its answer to a prompt ends with it ("usage": inputTokens,
 * outputTokens, cachedReadTokens, cachedWriteTokens). Until this only the size of the conversation was read, from
 * the messages on the way, and the sums of a conversation of Antigravity stood at 0 while it had said 13,556 tokens
 * in and 5,120 out for one answer (a live run, 2026-12-15). Whether its inputTokens include what was read from the
 * cache is not known: none was read in the turns looked at.
 */
export function antigravityUsed(usage: unknown): { input: number; cached: number; written: number; output: number } | undefined {
  const u = obj(usage), n = (v: unknown) => { const x = num(v); return x !== undefined && Number.isFinite(x) && x > 0 ? x : 0 }
  const input = n(u.inputTokens), cached = n(u.cachedReadTokens), written = n(u.cachedWriteTokens), output = n(u.outputTokens)
  return input || output ? { input, cached, written, output } : undefined
}

function contentText(content: unknown): { text?: string; diff?: string } {
  if (!Array.isArray(content)) return {}
  const text: string[] = [], diff: string[] = []
  for (const c of content) {
    if (c?.type === "content" && c.content?.type === "text") text.push(asText(c.content.text))
    else if (c?.type === "diff") {
      const path = asText(c.path), a = asText(c.oldText).split("\n"), b = asText(c.newText).split("\n")
      diff.push(`--- a/${path}\n+++ b/${path}\n@@ -1,${c.oldText ? a.length : 0} +1,${b.length} @@\n${c.oldText ? a.map(l => "-" + l).join("\n") + "\n" : ""}${b.map(l => "+" + l).join("\n")}\n`)
    }
  }
  return { text: text.length ? text.join("\n") : undefined, diff: diff.length ? diff.join("\n") : undefined }
}

class AntigravitySession implements AgentSession {
  private em = new Emitter()
  private proc?: ReturnType<typeof Bun.spawn>
  private closed = false
  private nextId = 1
  private waiting = new Map<number, { resolve: (v: Json) => void; reject: (e: Error) => void }>()
  private ready?: Promise<void>
  private sessionId?: string
  private busy = false
  private receivedText = false
  /** The last message of the turn, whole: where Antigravity writes that its allowance is used up. */
  private lastText?: string
  private asks = new Map<string, { rpcId: number | string; options: Json[] }>()
  private msgSeq = 0
  /** for the ids Rogue Scientist makes up where the agent gives none: they must not repeat when the session is picked up again in another process */
  private tag = Math.random().toString(36).slice(2, 8)
  private streaming?: { id: string; text: string }
  private sentInstructions = false
  /** kinds of message already reported as unreadable */
  private unread = new Set<string>()
  subscribe = this.em.subscribe

  private readonly name = "Antigravity"
  constructor(private opts: OpenOptions) {}

  private write(obj: Json) {
    const stdin = this.proc?.stdin as any
    if (!stdin) throw new Error(`${this.name} is not running`)
    const line = JSON.stringify({ jsonrpc: "2.0", ...obj })
    this.em.emit({ type: "raw", direction: "out", data: line })
    stdin.write(line + "\n")
    stdin.flush?.()
  }
  private request(method: string, params: Json, timeoutMs?: number): Promise<Json> {
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      const timer = timeoutMs ? setTimeout(() => { this.waiting.delete(id); reject(new Error(`${this.name} did not answer ${method}`)) }, timeoutMs) : undefined
      this.waiting.set(id, { resolve: v => { clearTimeout(timer); resolve(v) }, reject: e => { clearTimeout(timer); reject(e) } })
      try { this.write({ id, method, params }) } catch (e) { clearTimeout(timer); this.waiting.delete(id); reject(e as Error) }
    })
  }

  /**
   * The folder this command works in. One that only thinks is started in an empty folder of its own: the command
   * has tools of its own that Rogue Scientist cannot take from it, and with nothing there to read it has seen nothing of
   * the work, which is what its question says of it (board/second.ts).
   */
  private empty?: string
  private get dir(): string { return this.opts.thinks ? (this.empty ??= mkdtempSync(join(tmpdir(), "roguescientist-thinks-"))) : this.opts.cwd }

  private start(): Promise<void> {
    if (this.ready) return this.ready
    requireCwd(this.opts.cwd)
    const path = localClientPath("agy")
    if (!path) throw new Error("Antigravity CLI (agy) is unavailable")
    const cmd = [path, "acp"]
    this.em.emit({ type: "raw", direction: "out", data: `spawn ${cmd.join(" ")}` })
    const proc = Bun.spawn(cmd, { cwd: this.dir, env: googleEnv(this.opts.sessionId), stdin: "pipe", stdout: "pipe", stderr: "pipe" })
    this.proc = proc
    let lastErr = ""
    void readLines(proc.stdout as any, line => this.onLine(line))
    void readLines(proc.stderr as any, line => { lastErr = line; this.em.emit({ type: "raw", direction: "stderr", data: line }) })
    void proc.exited.then(code => {
      if (this.proc !== proc) return
      this.proc = undefined; this.ready = undefined; this.busy = false
      const error = this.closed ? undefined : `${this.name} exited with code ${code}${lastErr ? `: ${lastErr.slice(0, 300)}` : ""}`
      for (const w of this.waiting.values()) w.reject(new Error(error ?? "closed"))
      this.waiting.clear()
      this.em.emit({ type: "closed", error })
    })
    this.ready = (async () => {
      const init = await this.request("initialize", { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false }, clientInfo: CLIENT_INFO }, 30_000)
      const caps = obj(init.agentCapabilities)
      let res: Json
      if (this.opts.resume) {
        const method = obj(caps.sessionCapabilities).resume ? "session/resume" : caps.loadSession ? "session/load" : undefined
        if (!method) throw new Error(`${this.name} cannot reopen earlier sessions`)
        res = await this.request(method, { sessionId: this.opts.resume, cwd: this.dir, mcpServers: [] }, 60_000)
        this.sessionId = this.opts.resume
      } else {
        res = await this.request("session/new", { cwd: this.dir, mcpServers: [] }, 60_000)
        this.sessionId = str(res.sessionId)
        if (!this.sessionId) throw new Error(`${this.name} did not return a session id`)
      }
      // Existing sessions can remember a permissive native mode. Route permission
      // decisions back through Rogue Scientist each time a connection is opened.
      const modeId = this.opts.permissionMode === "read-only" ? "plan" : "default"
      if (obj(res.modes).currentModeId !== modeId)
        await this.request("session/set_mode", { sessionId: this.sessionId, modeId }, 15_000)
      const current = str(obj(res.models).currentModelId)
      const model = this.opts.model
      if (model && model !== "default" && model !== current) await this.selectModel(model)
      this.em.emit({ type: "session", nativeId: this.sessionId, cwd: this.opts.cwd, model: model && model !== "default" ? model : current })
    })()
    // a program that does not leave when asked is stopped outright a few seconds later
    this.ready.catch(() => { this.ready = undefined; try { proc.kill() } catch { /* already gone */ } void endChild(proc) })
    return this.ready
  }

  private settle() {
    const s = this.streaming
    if (!s) return
    this.streaming = undefined
    this.lastText = s.text
    this.em.emit({ type: "text", id: s.id, text: s.text })
  }

  async send(prompt: string) {
    if (this.closed) throw new Error("This session was closed")
    this.busy = true
    this.em.emit({ type: "turn-start" })
    try { await this.start() } catch (err) { this.busy = false; throw err }
    if (this.cancelRequested) { this.cancelRequested = false; this.busy = false; this.em.emit({ type: "turn-end", reason: "cancelled" }); return } // cancelled while the agent was starting
    const blocks = []
    if (!this.sentInstructions && this.opts.instructions) blocks.push({ type: "text", text: this.opts.instructions })
    blocks.push({ type: "text", text: prompt })
    this.sentInstructions = true
    this.receivedText = false
    this.lastText = undefined
    this.request("session/prompt", { sessionId: this.sessionId, prompt: blocks }).then(res => {
      this.settle()
      this.busy = false
      void this.readUsage()
      const used = antigravityUsed(res.usage)
      if (used) this.em.emit({ type: "usage", usage: {}, used })
      const reason = res.stopReason
      // a used-up allowance comes as a reply and a turn that ended well: it is a limit, and no answer
      const limit = reason === "end_turn" ? antigravityLimit(this.lastText, Date.now()) : undefined
      if (limit) {
        this.em.emit({ type: "limits", windows: limit.windows, reached: limit.reached })
        this.em.emit({ type: "turn-end", reason: "limit", error: `${this.name} said its usage limit is reached and stopped before it finished: ${limit.said}` })
        return
      }
      if (reason === "end_turn" && this.receivedText) this.em.emit({ type: "limits", windows: [], reached: null }) // it answered, so no limit holds
      if (reason === "cancelled") this.em.emit({ type: "turn-end", reason: "cancelled" })
      else if (reason === "max_tokens" || reason === "max_turn_requests") this.em.emit({ type: "turn-end", reason: "limit", error: `Stopped: ${reason.replace(/_/g, " ")}` })
      else if (reason === "refusal") this.em.emit({ type: "turn-end", reason: "error", error: "The agent refused the request" })
      else if (reason === "end_turn" && this.receivedText) this.em.emit({ type: "turn-end", reason: "completed" })
      else if (reason === "end_turn") this.em.emit({ type: "turn-end", reason: "error", error: "Antigravity ended the turn without a reply. Check the tool results above." })
      else this.em.emit({ type: "turn-end", reason: "error", error: `Antigravity stopped: ${reason ?? "unknown reason"}` })
    }, err => {
      this.settle()
      if (!this.busy) return
      this.busy = false
      this.em.emit({ type: "turn-end", reason: "error", error: (err as Error).message })
    })
  }

  private onLine(line: string) {
    let parsed: unknown
    try { parsed = JSON.parse(line) } catch { this.em.emit({ type: "raw", direction: "in", data: line }); return }
    const m = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Json) : undefined
    const chunk = m?.method === "session/update" && /_chunk$/.test(asText(obj(obj(m.params).update).sessionUpdate))
    if (!chunk) this.em.emit({ type: "raw", direction: "in", data: line })
    if (!m) return // valid JSON, but not a message: kept for the execution log and passed over
    // One message that cannot be handled must cost that message only: reading goes on, or the turn would never end.
    try { this.onMessage(m) }
    catch {
      const kind = str(m.method) ?? (m.method === undefined ? "a reply" : "unknown")
      if (m.id === undefined || m.method === undefined || this.asks.has(asText(m.id))) { reportUnread(this.em, this.unread, this.name, kind, chunk ? line : undefined); return }
      // the agent waits for an answer to each request of its, so this one is declined: said every time, a request is never left out quietly
      this.refuse(m.id, "Rogue Scientist could not read this request")
      this.em.emit({ type: "notice", level: "warn", text: `${this.name} sent a request that Rogue Scientist could not read (${kind}), so it was declined. The line is in the execution log.` })
    }
  }
  /** Tell the agent that a request of its gets no answer, so that it does not wait for one. If it has gone by then, nobody is waiting. */
  private refuse(rpcId: unknown, message: string, code = -32603) {
    try { this.write({ id: rpcId, error: { code, message } }) } catch { /* not running any more */ }
  }

  private onMessage(m: Json) {
    if (m.id !== undefined && !m.method) {
      const w = this.waiting.get(m.id)
      if (!w) return
      this.waiting.delete(m.id)
      if (m.error) w.reject(new Error(str(obj(m.error).message) ?? "ACP request failed")); else w.resolve(obj(m.result))
      return
    }
    if (m.method === "session/update") { this.onUpdate(obj(obj(m.params).update)); return }
    if (m.method === "session/request_permission" && m.id !== undefined) {
      const p = obj(m.params), call = obj(p.toolCall), key = asText(m.id)
      // Every answer the agent offers has to be one that can be given, and there has to be one: a request that would
      // reach the person with a choice missing is not put to them (this throws, and the request is declined).
      const options = list(p.options).map((o): PermissionOption => {
        const option = obj(o), id = idOf(option.optionId)
        return { id, label: str(option.name) ?? id, kind: option.kind === "allow_once" ? "allow" : option.kind === "allow_always" ? "allow-always" : "deny" }
      })
      if (!options.length) throw new Error("the request offers no answer")
      const c = contentText(call.content)
      this.asks.set(key, { rpcId: m.id, options: list(p.options) })
      // an "always" option is the agent's own, worded by the agent, and the agent is the one that remembers it.
      // agentRemembers stops Rogue Scientist from turning it into "every later request of this kind".
      this.em.emit({ type: "permission", request: { id: key, tool: str(call.kind) ?? "tool", toolKind: kindOf(call.kind), title: str(call.title) ?? "Permission requested", detail: c.diff ?? c.text ?? (call.rawInput ? JSON.stringify(call.rawInput, null, 2) : undefined), options, agentRemembers: true, toolId: str(call.toolCallId) } })
      return
    }
    if (m.id !== undefined && m.method) this.refuse(m.id, `Rogue Scientist does not provide ${asText(m.method)}`, -32601)
  }

  private onUpdate(u: Json) {
    const emit = (e: AgentEvent) => this.em.emit(e)
    switch (u.sessionUpdate) {
      case "agent_message_chunk": {
        const content = obj(u.content)
        if (content.type !== "text" || typeof content.text !== "string" || !content.text) return
        if (content.text.trim()) this.receivedText = true
        if (!this.streaming) this.streaming = { id: str(u.messageId) ?? `agy-${this.tag}-${++this.msgSeq}`, text: "" }
        this.streaming.text += content.text
        emit({ type: "text-delta", id: this.streaming.id, text: content.text })
        return
      }
      case "tool_call": {
        const id = idOf(u.toolCallId)
        this.settle()
        emit({ type: "tool-start", id, by: this.name, tool: str(u.kind) ?? "tool", toolKind: kindOf(u.kind), title: str(u.title) ?? "Tool call", input: u.rawInput, paths: list(u.locations).flatMap(l => str(obj(l).path) ?? []) })
        this.applyToolUpdate(u, emit)
        return
      }
      case "tool_call_update": this.applyToolUpdate(u, emit); return
      case "plan": {
        const text = list(u.entries).flatMap(e => {
          const content = typeof e === "string" ? e : asText(obj(e).content), status = obj(e).status
          return content ? [`${status === "completed" ? "[x]" : status === "in_progress" ? "[~]" : "[ ]"} ${content}`] : []
        }).join("\n")
        if (text) { const id = `plan-${this.tag}-${++this.msgSeq}`; emit({ type: "tool-start", id, by: this.name, tool: "plan", toolKind: "think", title: "Update plan" }); emit({ type: "tool-end", id, status: "ok", output: text }) }
        return
      }
      case "usage_update": {
        const used = num(u.used), size = num(u.size), cost = obj(u.cost).currency === "USD" ? num(obj(u.cost).amount) : undefined
        // the window and the cost only when they are given: where the figures are added up, one that is there but empty would wipe the one shown before
        if (used !== undefined) emit({ type: "usage", usage: { contextTokens: used, ...(size !== undefined ? { contextWindow: size } : {}), ...(cost !== undefined ? { costUsd: cost } : {}) } })
        return
      }
    }
  }
  private applyToolUpdate(u: Json, emit: (e: AgentEvent) => void) {
    const id = idOf(u.toolCallId), c = contentText(u.content)
    const output = c.text ?? (typeof u.rawOutput === "string" ? u.rawOutput : u.rawOutput ? JSON.stringify(u.rawOutput, null, 2) : undefined)
    if (u.status === "completed" || u.status === "failed") emit({ type: "tool-end", id, status: u.status === "completed" ? "ok" : "error", output, diff: c.diff })
    else if (u.sessionUpdate === "tool_call_update" || output || c.diff) emit({ type: "tool-update", id, title: str(u.title), output, diff: c.diff })
  }

  async respondPermission(requestId: string, optionId: string) {
    const ask = this.asks.get(requestId)
    if (!ask) return
    this.asks.delete(requestId)
    this.write({ id: ask.rpcId, result: { outcome: { outcome: "selected", optionId } } })
    this.em.emit({ type: "permission-resolved", id: requestId, optionId, by: "user" })
  }
  private cancelRequested = false
  async cancel() {
    if (!this.busy || !this.proc) return
    if (!this.sessionId) { this.cancelRequested = true; return }
    for (const [id, ask] of [...this.asks]) { this.asks.delete(id); this.write({ id: ask.rpcId, result: { outcome: { outcome: "cancelled" } } }) }
    this.write({ method: "session/cancel", params: { sessionId: this.sessionId } })
  }
  /**
   * What is left of the allowance after a turn, as `agy usage` says it: Antigravity sends nothing of it while it
   * works, as Codex and Claude Code do. Once a turn, so the screen and the one that leads know it as they know theirs.
   */
  private async readUsage() {
    const path = localClientPath("agy")
    if (!path || this.closed) return
    try {
      const u = antigravityUsage((await probe(path, "usage")).stdout)
      if (u && !this.closed) this.em.emit({ type: "limits", windows: u.windows, ...(u.reached !== undefined ? { reached: u.reached } : {}) })
    } catch { /* read again after the next turn */ }
  }
  private selectModel(model: string) {
    return this.request("session/set_model", { sessionId: this.sessionId, modelId: model }, 15_000)
  }
  async setModel(model: string) {
    if (this.sessionId) await this.selectModel(model)
    this.opts = { ...this.opts, model }
  }
  async close() {
    if (this.closed) return
    this.closed = true
    if (this.empty) { try { rmSync(this.empty, { recursive: true, force: true }) } catch { /* left to the system */ } }
    const proc = this.proc
    if (!proc) { this.em.emit({ type: "closed" }); return }
    // asked to stop well inside the time Rogue Scientist waits on exit, so the request is always made; stopped outright if it stays
    await endChild(proc)
  }
}

const run = promisify(execFile)

/**
 * What Antigravity runs with. Its own tools run the commands of Rogue Scientist, which read the home this window runs
 * on (ROGUESCIENTIST_HOME) and the conversation they are run for, as every other agent's do. Without them each command
 * of an Antigravity lead opened ~/.roguescientist: on a run with a home of its own it found no goal, was refused the
 * survey and the allotting of compute, read another home's machines and kept its jobs there (run sr2, 2026-12-17).
 * Of Rogue Scientist's own variables it gets those its tools pass on (toolEnv: none that looks like a key), and a
 * conversation id only its own.
 */
export function googleEnv(sessionId?: string): NodeJS.ProcessEnv {
  // "roguescientist" on its path is this one, the copy of the code agents' commands run (core/pin.ts)
  const env: NodeJS.ProcessEnv = { HOME: homedir(), PATH: ownFirst(localClientSearchPath()) }
  for (const key of ["USER", "LOGNAME", "TMPDIR", "LANG", "LC_ALL", "SystemRoot", "USERPROFILE", "LOCALAPPDATA", "APPDATA", "XDG_CONFIG_HOME", "XDG_DATA_HOME"]) {
    if (process.env[key]) env[key] = process.env[key]
  }
  for (const [key, value] of Object.entries(toolEnv())) if (key.startsWith("ROGUESCIENTIST_") && key !== "ROGUESCIENTIST_SESSION_ID") env[key] = value
  if (sessionId) env.ROGUESCIENTIST_SESSION_ID = sessionId
  return env
}

function probe(path: string, command: string) {
  return run(path, [command], { cwd: homedir(), env: googleEnv(), timeout: 15000, killSignal: "SIGKILL", maxBuffer: 131072 })
}

export const antigravityProvider: Provider = {
  id: "antigravity", name: "Antigravity", kind: "native", category: "native",
  description: "Google sign-in through Antigravity CLI. Antigravity runs its own tools.",
  capabilities: { resume: true, cancel: true, steer: false, permissions: true, models: true, switchModel: true, usage: true, cost: false, streaming: true },
  async availability(): Promise<Availability> {
    const path = localClientPath("agy")
    if (!path) return { installed: false, auth: "unknown", detail: "Install Antigravity CLI (agy) to use your Google sign-in." }
    let signedOut = false
    try {
      const { stdout } = await probe(path, "usage")
      if (/^[^\t\n]+\t[^\t\n]*remaining\t\d+(?:\.\d+)?%/im.test(stdout)) {
        const limits = antigravityUsage(stdout)
        return { installed: true, path, auth: "ok", localLogin: "Antigravity", detail: "Google sign-in confirmed by Antigravity CLI.", ...(limits ? { limits } : {}) }
      }
      signedOut = /signed out|not (?:logged|signed) in|please (?:log|sign) in|agy auth login/i.test(stdout)
    } catch (e) {
      const err = e as { stderr?: string; stdout?: string }
      signedOut = /signed out|not (?:logged|signed) in|please (?:log|sign) in|agy auth login|unauthenticated/i.test([err.stderr, err.stdout].join(" "))
    }
    const detail = signedOut ? "Sign in with the Antigravity CLI, then refresh providers." : "Antigravity could not confirm your Google sign-in. Refresh providers to retry."
    return { installed: true, path, auth: signedOut ? "missing" : "unknown", detail, blocked: detail }
  },
  async listModels(): Promise<ModelInfo[]> {
    const path = localClientPath("agy")
    if (!path) return []
    const { stdout } = await probe(path, "models")
    return stdout.split(/\r?\n/).flatMap(line => {
      const [id, label] = line.split("\t")
      return id && label && /^[\w./:-]+$/.test(id) ? [{ id, label: label.trim() }] : []
    })
  },
  open: options => new AntigravitySession(options),
}
