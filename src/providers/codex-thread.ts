import { encodeInput } from "./cli-reply"
import { CROWDED } from "./compact"
import type { CompletionRequest } from "./openai"

/**
 * One conversation of Rogue Scientist as one thread of Codex, kept open from reply to reply.
 *
 * Rogue Scientist used to start Codex anew for every reply and hand it the whole conversation. Codex names what it has read
 * by its thread, and a new thread each time meant that nothing was ever served from the cache of its service: in a
 * run of 3.4 hours 2,040 replies carried about 263 million input tokens, every one of them counted in full, and a
 * third of the week of the largest ChatGPT plan went on it (measured 2026-12-09: three calls of the same text, one
 * after the other, each reported 0 tokens from cache; three turns in one thread reported 39,552 of 39,706).
 *
 * Here Codex runs once, in its server mode (`codex app-server`), and each conversation is a thread in it. The first
 * call of a thread carries the whole conversation, as before. Each later call carries only what was added since the
 * model's last reply, and the thread holds the rest: what the service is sent begins the same from call to call and
 * is read from its cache. Rogue Scientist stays the keeper of the conversation. Whenever what Rogue Scientist holds is no longer what
 * the thread was given (Rogue Scientist shortened it, a message was taken out, the model or the tools changed, the server
 * ended, a call failed), the thread is left and the next call begins a new one with the whole conversation.
 */

/** The connection to Codex's server: lines of JSON, one message each. */
export interface CodexWire { write(line: string): void; lines: AsyncIterable<string>; stop(): void }
type Note = { method: string; params?: any }

/** A turn that Codex ended as failed, in its own words, with the kind of failure where it named one. */
export class CodexTurnFailed extends Error { constructor(message: string, readonly kind?: string) { super(message) } }
/** Codex's server could not be reached or ended: nothing about the conversation, and the call can go another way. */
export class CodexServerGone extends Error {}

/** Requests answered by number, and what the server says of a thread handed to whoever listens for that thread. */
export class CodexServer {
  private next = 1
  private waiting = new Map<number, { resolve(v: any): void; reject(e: Error): void }>()
  private listeners = new Map<string, (note: Note) => void>()
  gone: Error | undefined
  constructor(private wire: CodexWire) { void this.read() }

  private async read() {
    try {
      for await (const line of this.wire.lines) {
        if (!line.trim()) continue
        let m: any
        try { m = JSON.parse(line) } catch { continue }
        if (m.id !== undefined && !m.method) {
          const asked = this.waiting.get(m.id)
          this.waiting.delete(m.id)
          if (asked) m.error ? asked.reject(new Error(String(m.error.message ?? JSON.stringify(m.error)))) : asked.resolve(m.result)
          continue
        }
        const thread = typeof m.params?.threadId === "string" ? m.params.threadId : undefined
        if (m.id !== undefined) {
          // Codex asks its client for something (leave to run a command, a tool of the client). Rogue Scientist gives Codex
          // nothing to run, so it is refused, and the turn it came from is told: that is activity of Codex's own.
          this.wire.write(JSON.stringify({ id: m.id, error: { code: -32601, message: "Rogue Scientist does not answer this." } }))
          if (thread) this.listeners.get(thread)?.({ method: "roguescientist/asked", params: { method: m.method } })
          continue
        }
        if (thread) this.listeners.get(thread)?.(m)
        // how much of the plan is used is said for the account, not for a thread: every open turn hears it
        else if (m.method === "account/rateLimits/updated") for (const hear of this.listeners.values()) hear(m)
      }
      this.end(new CodexServerGone("Codex's server ended."))
    } catch (e) { this.end(new CodexServerGone(`Codex's server ended: ${e instanceof Error ? e.message : String(e)}`)) }
  }
  private end(error: Error) {
    if (this.gone) return
    this.gone = error
    for (const asked of this.waiting.values()) asked.reject(error)
    this.waiting.clear()
    for (const hear of [...this.listeners.values()]) hear({ method: "roguescientist/gone", params: { message: error.message } })
  }
  ask(method: string, params: unknown): Promise<any> {
    if (this.gone) return Promise.reject(this.gone)
    const id = this.next++
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject })
      try { this.wire.write(JSON.stringify({ method, id, params })) } catch (e) { this.waiting.delete(id); reject(new CodexServerGone(`Codex's server took no request: ${e instanceof Error ? e.message : String(e)}`)) }
    })
  }
  tell(method: string) { if (!this.gone) try { this.wire.write(JSON.stringify({ method })) } catch { /* said to a server that is gone */ } }
  listen(thread: string, hear: (note: Note) => void) {
    this.listeners.set(thread, hear)
    return () => { if (this.listeners.get(thread) === hear) this.listeners.delete(thread) }
  }
  stop() { this.end(new CodexServerGone("Codex's server was stopped.")); this.wire.stop() }
}

/** The tokens of one reply, as Codex counts them: what was read, how much of that came from cache, what was written. */
export interface CodexTokens { inputTokens: number; cachedInputTokens: number; outputTokens: number; reasoningOutputTokens: number }
/** How much of the plan's allowance is used, as Codex's service says with a reply. */
export interface CodexPlan { usedPercent?: number; windowMinutes?: number; resetsAt?: number; plan?: string }
export interface CodexTurn {
  /** The messages the model wrote in the turn, in order. */
  texts: string[]
  /** Anything Codex did in the turn that is not words: there should be none, Rogue Scientist runs the tools. */
  other: string[]
  tokens?: CodexTokens
  /** How many tokens the model takes at once, where Codex said. */
  window?: number
  plan?: CodexPlan
  /** Whether the whole conversation was sent (a thread was begun) or only what was new. */
  whole: boolean
  /** Why a thread was begun where one was open before. */
  began?: string
}

type Messages = CompletionRequest["messages"]
const wireOf = ({ role, content, tool_call_id, tool_calls }: Messages[number]) => ({ role, content, tool_call_id, tool_calls })
/** A mark of the first `count` messages as the model is sent them: the same mark, the same beginning. */
export const markOf = (messages: Messages, count: number) => String(Bun.hash(JSON.stringify(messages.slice(0, count).map(wireOf))))

/** What is added to a thread: the messages since the model's last reply, and for a tool's result which tool it was. */
export function encodeMore(messages: Messages, from: number) {
  const named = new Map<string, string>()
  for (const m of messages) for (const call of m.tool_calls ?? []) if (call?.id) named.set(call.id, call.function?.name)
  return JSON.stringify({ history: messages.slice(from).map(m => ({ ...wireOf(m), ...(m.role === "tool" && m.tool_call_id && named.get(m.tool_call_id) ? { tool: named.get(m.tool_call_id) } : {}) })) })
}

export class CodexThread {
  private server?: CodexServer
  private id?: string
  private model = ""
  private shape = ""
  private sent = 0
  private mark = ""
  /** The thread holds nearly all the model takes at once, or Codex shortened it on its own: Rogue Scientist shortens what it
   *  holds before the next call, and begins a new thread with that. */
  crowded: { tokens?: number; window?: number } | undefined

  /** `connect` gives Codex's server and the empty folder its threads are opened in: Codex is shown nothing of a project. */
  constructor(private connect: () => Promise<{ server: CodexServer; dir: string }>) {}

  /** Leave the thread: the next call begins a new one with the whole conversation. */
  leave() {
    const { server, id } = this
    this.id = undefined; this.server = undefined; this.sent = 0; this.mark = ""
    if (server && id && !server.gone) server.ask("thread/unsubscribe", { threadId: id }).catch(() => {})
  }

  /** Why the open thread cannot take the next call, or nothing when it can. */
  private why(server: CodexServer, request: Pick<CompletionRequest, "model" | "messages">, shape: string): string | undefined {
    if (!this.id) return "no thread was open"
    if (this.server !== server || server.gone) return "Codex's server was started anew"
    if (this.model !== request.model) return "the model changed"
    if (this.shape !== shape) return "the tools changed"
    if (this.sent > request.messages.length || markOf(request.messages, this.sent) !== this.mark) return "what the conversation holds before the last reply changed"
    return undefined
  }

  async turn(request: Pick<CompletionRequest, "model" | "messages" | "tools" | "signal">, opts: { effort?: string; schema: unknown; waits?(message: string): void }): Promise<CodexTurn> {
    const { server, dir } = await this.connect()
    request.signal.throwIfAborted()
    const shape = JSON.stringify(opts.schema)
    const had = !!this.id
    let began = this.why(server, request, shape)
    // the model's own last reply is in the thread already, as it wrote it
    let from = this.sent
    if (!began && request.messages[from]?.role === "assistant") from++
    if (!began && from >= request.messages.length) began = "nothing was added since the last reply"
    try {
      if (began) {
        this.leave()
        const started = await server.ask("thread/start", { ephemeral: true, model: request.model, cwd: dir, sandbox: "read-only", approvalPolicy: "never" })
        const id = started?.thread?.id
        if (typeof id !== "string") throw new CodexServerGone("Codex's server opened no thread.")
        this.server = server; this.id = id; this.model = request.model; this.shape = shape
      }
      const thread = this.id!
      const text = began ? encodeInput(request) : encodeMore(request.messages, from)
      const out: CodexTurn = { texts: [], other: [], whole: !!began, ...(began && had ? { began } : {}) }
      let turnId: string | undefined, compacted = false, over = () => {}
      const ended = new Promise<void>((resolve, reject) => {
        const hear = (note: Note) => {
          const p = note.params ?? {}
          if (note.method === "item/completed") {
            const kind = String(p.item?.type)
            if (kind === "agentMessage") out.texts.push(String(p.item.text ?? ""))
            else if (kind === "contextCompaction") compacted = true
            else if (kind !== "reasoning" && kind !== "userMessage") out.other.push(kind)
          } else if (note.method === "thread/compacted") compacted = true
          else if (note.method === "thread/tokenUsage/updated") {
            const last = p.tokenUsage?.last
            if (last) out.tokens = { inputTokens: Number(last.inputTokens) || 0, cachedInputTokens: Number(last.cachedInputTokens) || 0, outputTokens: Number(last.outputTokens) || 0, reasoningOutputTokens: Number(last.reasoningOutputTokens) || 0 }
            if (Number(p.tokenUsage?.modelContextWindow) > 0) out.window = Number(p.tokenUsage.modelContextWindow)
          } else if (note.method === "account/rateLimits/updated") {
            const first = p.rateLimits?.primary
            out.plan = { ...(typeof first?.usedPercent === "number" ? { usedPercent: first.usedPercent } : {}), ...(typeof first?.windowDurationMins === "number" ? { windowMinutes: first.windowDurationMins } : {}), ...(typeof first?.resetsAt === "number" ? { resetsAt: first.resetsAt * 1000 } : {}), ...(typeof p.rateLimits?.planType === "string" ? { plan: p.rateLimits.planType } : {}) }
          } else if (note.method === "error") {
            // an error Codex goes on from by itself is a wait; one it does not go on from ends the turn below
            if (p.willRetry) opts.waits?.(String(p.error?.message ?? ""))
          } else if (note.method === "roguescientist/asked") out.other.push(`a request to its client (${p.method})`)
          else if (note.method === "roguescientist/gone") reject(new CodexServerGone(String(p.message)))
          else if (note.method === "turn/completed") {
            const status = p.turn?.status
            if (status === "completed") resolve()
            else if (status === "interrupted") reject(new CodexTurnFailed("Codex's turn was interrupted.", "interrupted"))
            else reject(new CodexTurnFailed(String(p.turn?.error?.message ?? "Codex ended the turn as failed and gave no reason."), typeof p.turn?.error?.codexErrorInfo === "string" ? p.turn.error.codexErrorInfo : undefined))
          }
        }
        const unhear = server.listen(thread, hear)
        const stop = () => {
          if (turnId) server.ask("turn/interrupt", { threadId: thread, turnId }).catch(() => {})
          reject(request.signal.reason instanceof Error ? request.signal.reason : new DOMException("The call was stopped.", "AbortError"))
        }
        request.signal.addEventListener("abort", stop, { once: true })
        over = () => { unhear(); request.signal.removeEventListener("abort", stop) }
        server.ask("turn/start", { threadId: thread, input: [{ type: "text", text, text_elements: [] }], ...(opts.effort ? { effort: opts.effort } : {}), outputSchema: opts.schema })
          .then(r => { turnId = r?.turn?.id; if (request.signal.aborted) stop() }, reject)
      })
      try { await ended } finally { over() }
      this.sent = request.messages.length
      this.mark = markOf(request.messages, this.sent)
      // Codex shortens a thread on its own when it nears what the model takes. What the model then knows is no
      // longer what Rogue Scientist holds, so Rogue Scientist shortens its own record first, and where Codex was quicker, right after.
      if (compacted || (out.tokens && out.window && out.tokens.inputTokens > out.window * CROWDED)) this.crowded = { ...(out.tokens ? { tokens: out.tokens.inputTokens } : {}), ...(out.window ? { window: out.window } : {}) }
      if (compacted) this.leave()
      return out
    } catch (error) {
      this.leave()
      throw error
    }
  }
}

/** The share of what the model takes at once from which Rogue Scientist shortens what it holds, before Codex does. */
export { CROWDED }
