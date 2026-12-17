/**
 * Direct model execution against any OpenAI-compatible chat-completions
 * endpoint (OpenAI, OpenRouter, Ollama, LM Studio, MLX servers, vLLM, …).
 * Here Rogue Scientist owns the agent loop: it streams the model, runs tools, asks
 * for permission and feeds results back, within a bounded number of rounds.
 *
 * The API key is read from the environment variable named in config at call
 * time. It is never stored, logged or shown.
 */
import type { AgentEvent, AgentSession, Availability, ModelInfo, OpenOptions, Provider } from "../core/types"
import { defaultModelId } from "../core/types"
import type { EndpointConfig } from "../config/schema"
import { Emitter } from "./emitter"
import { num, str } from "../core/json"
import { TOOLS } from "./tools"
import { SCORE_HINT } from "../board/memory"
import { experimentSkill, requestsCompetitionRun, scoreForRun, scoreGoalInstructions } from "../research/score-goal"
import { InvalidReplyFormat, encodeInput, fitHistory, fitNotice } from "./cli-reply"
import { CROWDED, compactNotice, putSummary, spanToSummarise, summaryAsk } from "./compact"

export type ModelMessage = { role: "system" | "user" | "assistant" | "tool"; content: string | null; tool_calls?: any[]; tool_call_id?: string; reasoningItems?: import("openai/resources/responses/responses").ResponseReasoningItem[] }

const SYSTEM = `You are a capable coding and research assistant running inside Rogue Scientist, a terminal workspace.
Use Rogue Scientist tools directly. Delegate only through Rogue Scientist when available. Never launch another coding agent through the shell.
You are working in the directory given below and can use tools to read, search, edit files and run commands there.
Be direct. Use tools when they help; do not narrate tool calls. When you change files, say briefly what changed.`

/** What a conversation that only thinks is told in place of that: it has nothing to run, read or search. */
const THINKS = "You are asked to think and to answer in words. You have no tools here: nothing can be run, read or searched, and nothing has to be. Be direct."

function headersFor(endpoint: EndpointConfig): Record<string, string> {
  const key = endpoint.api_key_env ? process.env[endpoint.api_key_env] : undefined
  return { "content-type": "application/json", ...(key ? { authorization: `Bearer ${key}` } : {}), ...(endpoint.headers ?? {}) }
}
const urlOf = (endpoint: EndpointConfig, path: string) => endpoint.base_url.replace(/\/+$/, "") + path

export interface CompletionRequest {
  id: string
  model: string
  messages: ModelMessage[]
  tools: typeof TOOLS
  signal: AbortSignal
  emit(event: AgentEvent): void
  /** A summary was just put in place of the oldest part of these messages: they are not to be cut again for room. */
  summarised?: boolean
  /** One-shot compaction summary request: must not overwrite live conversation thread or prompt-cache state. */
  summary?: boolean
}
export type ModelReply = { text: string; calls: any[]; finishReason?: string; reasoningItems?: ModelMessage["reasoningItems"] }
/** The endpoint said too many requests were made: a limit that passes, and when, where it said so. */
export class LimitReached extends Error { constructor(message: string, readonly resetsAt?: number) { super(message) } }

/**
 * The endpoint did not take the request now and the same request can be made again shortly: it counts requests or
 * tokens by the minute, or it is overloaded. `waitMs` is the wait it named, where it named one. `gaveUp` is what the
 * turn ends with when it goes on refusing with no time named.
 */
export class AskAgain extends Error { constructor(message: string, readonly waitMs: number | undefined, readonly gaveUp: Error) { super(message) } }

/**
 * The waits before the same request is made again, when the endpoint names no time: 75 seconds together, so that a
 * count kept by the minute has begun anew before the turn is given up. A wait the endpoint names itself is kept as
 * long as it names one.
 */
export const ASK_AGAIN = { waits: [5_000, 10_000, 20_000, 40_000] }
/**
 * The longest wait an endpoint names that is waited out inside a request. A longer one is a limit of the hour or the
 * day: the turn ends with it and the time it is back, and whoever leads decides what to do until then.
 */
export const WAITED_OUT_MS = 120_000

/**
 * How long the endpoint asks to wait, in milliseconds, from what it sent with a refusal: the Retry-After header (in
 * seconds, or as a date), or the words of its answer ("Please try again in 3.99s", "in 1m2.5s", "in 450ms": Groq;
 * "Please retry in 34.2s": the Gemini API).
 */
export function askedToWait(headers: Headers, body: string, now = Date.now()): number | undefined {
  const after = headers.get("retry-after")?.trim()
  if (after) {
    const seconds = Number(after)
    if (Number.isFinite(seconds) && seconds >= 0) return Math.ceil(seconds * 1000)
    const at = Date.parse(after)
    if (Number.isFinite(at)) return Math.max(0, at - now)
  }
  const said = /(?:try again|retry) in\s+((?:[\d.]+\s*(?:ms|h|m|s)\s*)+)/i.exec(body)?.[1]
  if (!said) return undefined
  let ms = 0
  for (const [, n, unit] of said.matchAll(/([\d.]+)\s*(ms|h|m|s)/g)) ms += Number(n) * (unit === "h" ? 3_600_000 : unit === "m" ? 60_000 : unit === "s" ? 1000 : 1)
  return Number.isFinite(ms) ? Math.ceil(ms) : undefined
}
/** A wait in words: "4 s", "1 min 30 s". Less than a second is said as one. */
const waitWords = (ms: number) => { const s = Math.max(1, Math.ceil(ms / 1000)); return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min${s % 60 ? ` ${s % 60} s` : ""}` }
/** Wait, and no longer than until the turn is stopped. */
const pause = (ms: number, signal: AbortSignal) => new Promise<void>(done => {
  if (signal.aborted) return done()
  const stop = () => { clearTimeout(timer); done() }
  const timer = setTimeout(() => { signal.removeEventListener("abort", stop); done() }, ms)
  signal.addEventListener("abort", stop, { once: true })
})

/** The endpoint answered, and its answer was a refusal in words: asking again would get the same. */
export class Refused extends Error {}

/**
 * The endpoint refused the request for its size: asking again gets the same until less is sent. `limit` and
 * `requested` are the sizes it named, where it named them. `gaveUp` is what the turn ends with when nothing more of
 * the conversation can be cut.
 */
export class TooLarge extends Error { constructor(message: string, readonly limit: number | undefined, readonly requested: number | undefined, readonly gaveUp: Error) { super(message) } }

/**
 * Whether a refusal is for the size of the request, and the sizes it names. Groq counts the tokens of a minute and
 * answers 413 to a conversation that is larger than a whole minute's count ("Request too large ... Limit 8000,
 * Requested 13463": a research path ended on it, 2026-12-09). Others answer 400 and speak of the context length
 * ("maximum context length is 8192 tokens. However, your messages resulted in 9000 tokens").
 */
export function tooLarge(status: number, body: string): { limit?: number; requested?: number } | undefined {
  if (status !== 413 && !(status === 400 && SIZE_WORDS.test(body))) return undefined
  return sizesNamed(body)
}
const SIZE_WORDS = /request too large|context[ _]length|context window|maximum (?:context|prompt)|too many (?:input )?tokens|reduce (?:the length|your (?:message|prompt))|(?:input|prompt) is too long|exceeds? the (?:maximum|model's) (?:input|context|length)/i
function sizesNamed(body: string): { limit?: number; requested?: number } {
  const n = (v?: string) => { const x = Number(v?.replace(/,/g, "")); return Number.isFinite(x) && x > 0 ? x : undefined }
  const named = /Limit:?\s*([\d,]+)[^]{0,40}?Requested:?\s*([\d,]+)/i.exec(body)
    ?? /maximum (?:context|prompt) length is ([\d,]+)[^]{0,120}?(?:resulted in|requested|you sent|request contains)\s*([\d,]+)/i.exec(body)
  const limit = n(named?.[1]), requested = n(named?.[2])
  return limit && requested && requested > limit ? { limit, requested } : {}
}
/**
 * The same for a model reached through its own command (Claude, Grok, Codex), which has no status and says a
 * refusal in words: "Claude model call failed: Prompt is too long". Until this was read, such a conversation was
 * never shortened and every turn after the first refusal ended the same way.
 */
export function refusedForSize(said: string): { limit?: number; requested?: number } | undefined {
  return SIZE_WORDS.test(said) ? sizesNamed(said) : undefined
}

export class ModelSession implements AgentSession {
  /** The model a router last said it gave a request to. */
  private routed?: string
  /**
   * The free model a router chose for this conversation, which its later requests name. A router of free models
   * gave each request of one research path to another model, seven changes among five models in six minutes, one
   * of them of 1.7 billion parameters: no model saw the work through, and the path ran nothing (a live run,
   * 2026-12-08). Kept only for a model the router names as free (":free"): the same name without it is paid for.
   */
  private kept?: string
  private em = new Emitter()
  private messages: ModelMessage[] = []
  /** How many characters of a conversation the endpoint takes at once, learned from a refusal for size. */
  private takes?: number
  /** How full the model last said its room is, where it says so: the tokens of the last request and what it takes at once. */
  private full?: { tokens: number; window: number }
  private abort?: AbortController
  private busy = false
  /** The model last said to be the one asked for (see where a turn begins). */
  private announced?: string
  private pending = new Map<string, (optionId: string) => void>()
  /** What was said while a turn ran and the model has not read yet (steer): by the person, or gently by Rogue Scientist (a path's report). */
  private steering: Array<{ text: string; gently?: boolean }> = []
  /** The person spoke: what the last reply still asked for is not run. What Rogue Scientist passes on gently interrupts nothing. */
  private get corrected() { return this.steering.some(s => !s.gently) }
  private turn = 0
  /** Item ids must not repeat when a conversation is reopened in a new process. */
  private tag = Math.random().toString(36).slice(2, 8)
  private totals: { input: number; output: number; cached?: number } = { input: 0, output: 0 }
  subscribe = this.em.subscribe

  constructor(private opts: OpenOptions, private endpoint: EndpointConfig, private maxRounds: number, private id: string, private chatHeaders: ((model: string) => Promise<Record<string, string>>) | undefined, private listModels: () => Promise<ModelInfo[]>, private transport?: (request: CompletionRequest) => Promise<ModelReply>) {
    this.messages.push({ role: "system", content: opts.thinks ? THINKS : `${SYSTEM}\n\nWorking directory: ${opts.cwd}${opts.instructions ? `\n\n${opts.instructions}` : ""}` })
    for (const h of opts.history ?? []) {
      if (h.tool) {
        this.messages.push({ role: "assistant", content: null, tool_calls: [{ id: h.tool.id, type: "function", function: { name: h.tool.name, arguments: h.tool.args } }] })
        this.messages.push({ role: "tool", tool_call_id: h.tool.id, content: h.text })
      } else this.messages.push({ role: h.role, content: h.text })
    }
  }

  /** A size the model's route knows it takes at once, in characters, before any refusal has said so (Codex). */
  takesAtOnce(characters: number) { this.takes = Math.min(this.takes ?? Infinity, characters) }

  async send(prompt: string) {
    if (this.busy) throw new Error("This model is still working on the previous message")
    this.busy = true
    this.abort = new AbortController()
    const signal = this.abort.signal
    const emit = (e: AgentEvent) => this.em.emit(e)
    emit({ type: "turn-start" })
    // said into a turn that ended before the model read it: it is read first now, so it is never lost
    for (const said of this.steering.splice(0)) this.messages.push({ role: "user", content: said.text })
    this.messages.push({ role: "user", content: prompt })
    const transient = new Set<ModelMessage>()
    const instruct = (content: string) => { const m: ModelMessage = { role: "system", content }; this.messages.push(m); transient.add(m) }
    // Outside the Laboratory nothing tells a model how a scored run goes or begins its next turn, so the wording of
    // the prompt decides it here and the turn is held open for a score. In the Laboratory that was a second voice:
    // "The score is still unverified. Continuing the experiment." after the agent had only handed over its brief,
    // against the person's rule that Rogue Scientist is the tool and the lead is the AI (2026-12-07). There the agent knows
    // the way from its start (boot.ts), its turn ends when it stops, and its goal begins the next one.
    const led = this.opts.led === true
    const scored = !led && requestsCompetitionRun(prompt)
    const started = Date.now()
    const jobs = new Set<string>()
    let idleReplies = 0
    let formatRetried = false
    let lengthRetried = false
    if (scored) instruct([SCORE_HINT, experimentSkill, scoreGoalInstructions].join("\n\n"))
    else if (!led && /\b(?:run|conduct|compare|benchmark)\b.{0,80}\b(?:experiments?|trials?|baselines?|benchmarks?)\b/i.test(prompt)) instruct(SCORE_HINT + "\n\n" + experimentSkill)
    const n = ++this.turn
    void (async () => {
      const endTurn = (event: Extract<AgentEvent, { type: "turn-end" }>) => {
        this.messages = this.messages.filter(m => !transient.has(m))
        this.busy = false
        emit(event)
      }
      try {
        if (!this.opts.model) {
          const models = await this.listModels()
          signal.throwIfAborted()
          this.opts.model = defaultModelId(models)
          if (!this.opts.model) throw new Error("No model reported. Specify a model ID or configure endpoints.<provider>.models.")
        }
        // The model asked for is said when it is first asked for and when it changes. Said at every turn, it was
        // written over the name the service had answered with: a conversation of Claude stood as "opus" from the
        // start of a turn to its first reply and as "claude-opus-5-5" after it, and the sums of a run gave the one
        // model as two, with what each had used moving between them (a live run, 2026-12-15).
        const asked = this.announced === this.opts.model ? undefined : this.opts.model
        this.announced = this.opts.model
        emit({ type: "session", ...(asked ? { model: asked } : {}), cwd: this.opts.cwd, contextWindow: this.endpoint.context_window })
        for (let round = 0; ; round++) {
          // no number of tool calls ends a turn unless the person set one (limits.max_tool_rounds, 0: none)
          if (this.maxRounds > 0 && round >= this.maxRounds) { endTurn({ type: "turn-end", reason: "limit", error: `Stopped after ${this.maxRounds} tool rounds (limits.max_tool_rounds).` }); return }
          // What the person said meanwhile is read before the next request: every tool call of the last reply has its
          // answer by now, which a model needs before another message may follow.
          for (const said of this.steering.splice(0)) {
            this.messages.push({ role: "user", content: said.text })
            if (!said.gently) emit({ type: "notice", level: "info", text: "Your message was given to the agent before its next step." })
          }
          let reply: ModelReply
          try {
            reply = await this.complete(`m${this.tag}-${n}-${round}`, emit)
            formatRetried = false
          } catch (error) {
            // a reply that cannot be read is an error of the exchange, said back once whatever the work is: nothing ran
            if (!(error instanceof InvalidReplyFormat) || formatRetried) throw error
            formatRetried = true
            instruct(`The last response could not be parsed${error.why ? ` (${error.why})` : ""}. Retry the intended action using the provider's required JSON format. No action from that response was executed.`)
            continue
          }
          signal.throwIfAborted()
          // A reply cut off before it said or asked anything ran nothing: a free model spent its whole reply
          // thinking, six minutes of it, and its research path ended there (2026-12-07). Said back once, as the
          // error it is. A reply cut off with words in it is kept and ends the turn as before.
          if (reply.finishReason === "length" && !reply.text.trim() && !lengthRetried) {
            lengthRetried = true
            emit({ type: "notice", level: "info", text: "The reply was cut off at the endpoint's token limit before it said anything. Asking once more." })
            instruct("Your last reply was cut off at the endpoint's token limit before it contained an answer or a request for a tool, so nothing was run. Reply again, more briefly.")
            continue
          }
          if (reply.finishReason === "length" || reply.finishReason === "content_filter") {
            if (reply.text) this.messages.push({ role: "assistant", content: reply.text })
            if (reply.finishReason === "length") endTurn({ type: "turn-end", reason: "limit", error: "The endpoint stopped the reply at its token limit." })
            else endTurn({ type: "turn-end", reason: "error", error: "The endpoint's content filter stopped the reply." })
            return
          }
          this.messages.push({ role: "assistant", content: reply.text || null, reasoningItems: reply.reasoningItems, ...(reply.calls.length ? { tool_calls: reply.calls } : {}) })
          // A reply that would end the turn was written without what the person said meanwhile: the turn goes on
          // with it. Not so for a reply that asks for sub agents while only Rogue Scientist's own word waits: that request is
          // acted on when the turn ends. Held open by a notice about unused compute, the one that leads went on to
          // an experiment of its own and the two paths it had asked for waited minutes behind it (a live run,
          // 2026-12-08). What waits is read with the next turn, which the result of the request begins.
          if (!reply.calls.length && this.steering.length && (this.corrected || !reply.text.includes("<roguescientist-delegate"))) continue
          if ((scored || led) && jobs.size && !reply.calls.length) {
            const result = await scoreForRun(this.opts.cwd, started, jobs)
            if (result) {
              emit({ type: "notice", level: "info", text: `Verified local score ${result.score} for ${result.job} by ${result.verifier}.` })
              endTurn({ type: "turn-end", reason: "completed" })
              return
            }
          }
          if (!reply.calls.length) {
            // A reply that asks for sub agents is acted on when the turn ends. Held open here for a score, the request
            // was shown as made, the model was sent on alone, and no path ever started (a live run, 2026-12-07).
            if (!scored || reply.text.includes("<roguescientist-delegate")) { endTurn({ type: "turn-end", reason: "completed" }); return }
            if (/^\s*(?:\*\*)?blocked\s*:/i.test(reply.text)) {
              endTurn({ type: "turn-end", reason: "error", error: reply.text.slice(0, 700) })
              return
            }
            if (++idleReplies > 2) {
              endTurn({ type: "turn-end", reason: "error", error: "Blocked: the model returned three replies without taking another action. No verified score was recorded for this run." })
              return
            }
            emit({ type: "notice", level: "info", text: "The score is still unverified. Continuing the experiment." })
            instruct("The task remains open. Take the next available tool action. " + scoreGoalInstructions)
            continue
          }
          idleReplies = 0
          let answered = 0
          let delegated = false
          try {
            for (const call of reply.calls) {
              signal.throwIfAborted()
              // the person spoke: what this reply still asked for is not run, the model decides again with their words
              if (this.corrected) break
              const ran = await this.runTool(call, emit)
              if (scored || led) for (const id of ran.output.match(/\bjob-[0-9a-f]{16}\b/g) ?? []) jobs.add(id)
              if (call.function.name === "delegate_paths" && ran.ok) delegated = true
              this.messages.push({ role: "tool", tool_call_id: call.id, content: ran.output })
              answered++
            }
            signal.throwIfAborted()
          } finally {
            // Every advertised tool call needs a reply, including calls the turn did not reach.
            const content = signal.aborted ? "The turn was cancelled before this tool returned a result."
              : this.corrected ? "Not run: the person sent a message while you were working. Read it, then decide again whether this is still needed."
              : "This tool did not return a result."
            for (const call of reply.calls.slice(answered)) this.messages.push({ role: "tool", tool_call_id: call.id, content })
          }
          // Ending the turn immediately after a successful delegate_paths call lets Helpers start the paths right away
          // without burning an extra LLM round-trip just to say "paths started".
          if (delegated && !this.corrected) { endTurn({ type: "turn-end", reason: "completed" }); return }
        }
      } catch (err) {
        const e = err as Error
        if (e.name === "AbortError" || signal.aborted) endTurn({ type: "turn-end", reason: "cancelled" })
        else if (e instanceof LimitReached) {
          emit({ type: "limits", windows: e.resetsAt ? [{ name: "requests", usedPercent: 100, resetsAt: e.resetsAt }] : [], reached: "request limit" })
          endTurn({ type: "turn-end", reason: "limit", error: e.message })
        }
        else endTurn({ type: "turn-end", reason: "error", error: e.message })
      } finally { this.messages = this.messages.filter(m => !transient.has(m)); this.busy = false }
    })()
  }

  /**
   * One reply of the model. A request that ends before a single line of the reply arrived, with no word from the
   * endpoint and not stopped from here, is made once more: a free model sent nothing for three minutes, the
   * connection ended ("The operation was aborted"), and a research path was lost for it (2026-12-07). A refusal the
   * endpoint put into words (a limit, a bad request) is not asked again.
   */
  /** The tools this conversation has: none where it only thinks, those that change nothing where it may only read, and delegate_paths only where it may start sub agents. */
  private get tools(): typeof TOOLS {
    if (this.opts.thinks) return []
    const base = this.opts.permissionMode === "read-only" ? TOOLS.filter(t => !t.gated) : TOOLS
    return this.opts.canDelegate ? base : base.filter(t => t.name !== "delegate_paths")
  }
  private async complete(id: string, emit: (e: AgentEvent) => void): Promise<ModelReply> {
    const name = this.endpoint.name ?? this.id
    // how many times in a row the endpoint said "not now" and named no time
    let unnamed = 0
    // a summary is written once for a reply at most: what is still too large after it is cut
    let summarised = false
    const sent = () => ({ tools: this.tools, messages: this.messages })
    const n = (v: number) => v.toLocaleString("en-US")
    const watch = (e: AgentEvent) => {
      if (e.type === "usage" && e.usage.contextTokens && e.usage.contextWindow) this.full = { tokens: e.usage.contextTokens, window: e.usage.contextWindow }
      emit(e)
    }
    for (let attempt = 0; ; ) {
      const began = Date.now(), got = { any: false }
      // A conversation that has grown again past what the model said it takes, or that fills most of the room the
      // model says it has, is shortened before it is sent.
      if (this.takes && encodeInput(sent()).length > this.takes) summarised = (await this.shorten(id, emit, name, this.takes, undefined, !summarised)) === "summary" || summarised
      else if (this.full && this.full.tokens > this.full.window * CROWDED) {
        const { tokens, window } = this.full
        summarised = (await this.shorten(id, emit, name, undefined, `This conversation had grown to ${n(tokens)} tokens, and the model takes ${n(window)} at once.`, !summarised)) === "summary" || summarised
      }
      this.full = undefined
      try {
        return this.transport
          ? await this.transport({ model: this.opts.model!, messages: this.messages, tools: this.tools, signal: this.abort!.signal, id, emit: watch, ...(summarised ? { summarised } : {}) })
          : await this.request(id, watch, got)
      } catch (err) {
        let e = err as Error
        if (this.transport) {
          // a model reached through its own command asks again by itself; all that is done here is for a refusal for size
          const size = this.abort!.signal.aborted ? undefined : refusedForSize(e.message)
          if (!size) throw err
          e = new TooLarge(e.message.replace(/\s+/g, " "), size.limit, size.requested, e)
        }
        if (e instanceof TooLarge && !this.abort!.signal.aborted) {
          // made smaller to the share of its size the endpoint named, or by three tenths where it named none; what
          // the model has not read yet and the task that began the conversation stay, and when nothing else is left
          // the turn ends with what the endpoint said
          const size = encodeInput(sent()).length
          const max = Math.floor(e.limit && e.requested ? size * e.limit / e.requested * 0.95 : size * 0.7)
          const did = await this.shorten(id, emit, name, max, `${name} did not take the request for its size (${e.message.slice(0, 200)}).`, !summarised)
          if (!did) throw e.gaveUp
          summarised ||= did === "summary"
          this.takes = Math.min(this.takes ?? Infinity, max)
          continue
        }
        if (e instanceof AskAgain && !this.abort!.signal.aborted) {
          // a wait the endpoint names is its own pace and is kept as often as it names one: no count of them ends the
          // turn (AGENTS.md: no count or cap ends an agent's work). A wait of nothing or less (a reset time already
          // past) names no time: it would ask again at once, without end. With no time named the waits grow, and after
          // the last of them the turn ends with what the endpoint said.
          const named = e.waitMs !== undefined && e.waitMs > 0
          const baseWait = named ? e.waitMs! : ASK_AGAIN.waits[unnamed++]
          if (baseWait === undefined) throw e.gaveUp
          if (named) unnamed = 0
          const jitter = ASK_AGAIN.waits[0]! >= 1000 && baseWait >= 1000 ? Math.floor(Math.random() * 500) : 0
          const wait = baseWait + jitter
          emit({ type: "notice", level: "info", text: `${name} did not take the request now (${e.message.slice(0, 160)}). ${named ? `It asks to wait ${waitWords(wait)}` : `Waiting ${waitWords(wait)}`}, then asking again.`, wait: { seconds: Math.max(1, Math.ceil(wait / 1000)), tooMany: true } })
          await pause(wait, this.abort!.signal)
          if (this.abort!.signal.aborted) throw new DOMException("The operation was aborted.", "AbortError")
          continue
        }
        if (this.abort!.signal.aborted || got.any || e instanceof LimitReached || e instanceof Refused) throw err
        const said = `${name} sent nothing and the connection ended after ${Math.round((Date.now() - began) / 1000)} s (${e.message})`
        if (attempt >= 1) throw new Error(`${said}, twice.`)
        emit({ type: "notice", level: "info", text: `${said}. Asking once more.` })
        attempt++
      }
    }
  }

  /**
   * Makes the conversation smaller in what the model is sent, and says what was done. First the model writes a
   * summary of the oldest part, which stands in its place (compact.ts); then, where a size is known (`max`
   * characters) and the conversation is still over it, or where no summary could be had, it is cut (fitHistory).
   * Says "summary", "cut", or nothing when nothing could be made smaller.
   */
  private async shorten(id: string, emit: (e: AgentEvent) => void, name: string, max: number | undefined, grown: string | undefined, maySummarise: boolean): Promise<"summary" | "cut" | undefined> {
    const sent = () => ({ tools: this.tools, messages: this.messages })
    const before = encodeInput(sent()).length
    let did: "summary" | "cut" | undefined
    const span = maySummarise ? spanToSummarise(this.messages) : undefined
    // the request for the summary has to fit too: within the size that is known, or in half of what there is
    const task = this.messages.find(m => m.role === "user")?.content
    const ask = span && summaryAsk(this.messages.slice(span.from, span.to), max ?? Math.floor(before / 2), typeof task === "string" ? task : undefined)
    if (span && ask) {
      // what the model writes here is no part of the conversation: only what it costs is passed on
      const quiet = (e: AgentEvent) => {
        if (e.type === "raw") emit(e)
        else if (e.type === "usage") { const { contextTokens: _, contextWindow: __, ...usage } = e.usage; emit({ type: "usage", usage, ...(e.used ? { used: e.used } : {}) }) }
      }
      try {
        emit({ type: "raw", direction: "out", data: `Summary of the ${span.to - span.from} oldest messages asked of ${this.opts.model}: ${encodeInput({ tools: [], messages: ask }).length.toLocaleString("en-US")} characters sent` })
        const reply = this.transport
          ? await this.transport({ model: this.opts.model!, messages: ask, tools: [], signal: this.abort!.signal, id: `${id}-s`, emit: quiet, summary: true })
          : await this.request(`${id}-s`, quiet, { any: false }, ask)
        const summary = reply.text.trim()
        if (summary) {
          const count = putSummary(this.messages, span, summary)
          emit({ type: "raw", direction: "in", data: `Summary put in place of ${count} messages:\n${summary}` })
          emit({ type: "notice", level: "info", text: compactNotice(name, count, before, encodeInput(sent()).length, grown) })
          did = "summary"
        }
      } catch (err) {
        if (this.abort!.signal.aborted) throw err
        emit({ type: "raw", direction: "in", data: `No summary could be had (${(err as Error).message.replace(/\s+/g, " ").slice(0, 200)}). The conversation is cut to fit.` })
      }
    }
    const targetMax = max ?? (!did ? Math.floor(before * 0.7) : undefined)
    if (targetMax !== undefined) {
      const fit = fitHistory(sent(), targetMax)
      if (fit && fit.after < fit.before) { emit({ type: "notice", level: "info", text: fitNotice(name, targetMax, fit, did ? undefined : grown) }); did ??= "cut" }
    }
    return did
  }

  /** One request of the endpoint: for the conversation, or with `other` messages and no tools (the summary of its oldest part). */
  private async request(id: string, emit: (e: AgentEvent) => void, got: { any: boolean }, other?: ModelMessage[]): Promise<ModelReply> {
    if (isAnthropicOrigin(this.endpoint.base_url)) return this.anthropicRequest(id, emit, got, other)
    const named = this.kept ?? this.opts.model
    const rawMessages = other ?? this.messages, tools = other ? [] : this.tools
    // Strict OpenAI-compatible gateways reject mid-conversation "system" messages (such as compaction summaries or
    // transient nudges); convert any system message after the leading system prefix into a user message on the wire.
    let seenNonSystem = false
    const messages = rawMessages.map(m => {
      if (m.role !== "system") { seenNonSystem = true; return m }
      return seenNonSystem ? { ...m, role: "user" as const } : m
    })
    const body = {
      model: named, messages, stream: true, stream_options: { include_usage: true },
      // a conversation that only thinks sends no list of tools at all: an empty one is refused by some services
      ...(tools.length ? { tools: tools.map(toolDef) } : {}),
    }
    emit({ type: "raw", direction: "out", data: `POST ${urlOf(this.endpoint, "/chat/completions")} model=${named} messages=${messages.length}` })
    const headers = this.chatHeaders ? await this.chatHeaders(this.opts.model!) : headersFor(this.endpoint)
    let res: Response
    try { res = await fetch(urlOf(this.endpoint, "/chat/completions"), { method: "POST", headers, body: JSON.stringify(body), signal: this.abort!.signal }) }
    catch (err) {
      if ((err as Error).name === "AbortError") throw err
      throw new Error(`Could not reach ${this.endpoint.base_url}: ${(err as Error).message}`)
    }
    // the model that was kept does not answer any more: the router chooses again, and that one is kept
    if (this.kept && (res.status === 429 || !res.ok || !res.body)) {
      const was = this.kept
      this.kept = undefined
      await res.body?.cancel().catch(() => {})
      emit({ type: "notice", level: "info", text: `${was} did not take this request (HTTP ${res.status}). ${this.endpoint.name ?? this.id} chooses a model again.` })
      return this.request(id, emit, got, other)
    }
    if (res.status === 429) {
      // Too many requests is a usage limit and no fault of the turn: a free allowance of a few requests a day runs
      // out in the middle of a path. When it is back is taken from what the endpoint says, where it says so.
      const whole = await res.text().catch(() => ""), detail = whole.replace(/\s+/g, " ").slice(0, 300)
      const now = Date.now()
      const reset = Number(res.headers.get("x-ratelimit-reset")), wait = askedToWait(res.headers, whole, now)
      // x-ratelimit-reset may be relative seconds (< 1e9), Unix epoch seconds (1e9..1e12), or Unix epoch milliseconds (>= 1e12).
      const resetAt = Number.isFinite(reset) && reset > 0 ? (reset < 1e9 ? now + reset * 1000 : reset < 1e12 ? reset * 1000 : reset) : undefined
      const resetsAt = resetAt && resetAt > now ? resetAt : wait !== undefined && wait > 0 ? now + wait : undefined
      const limit = new LimitReached(`${this.endpoint.name ?? this.id} said its usage limit is reached (HTTP 429)${detail ? `: ${detail}` : ""}`, resetsAt)
      // a count by the minute, or an overloaded service, passes in seconds: the same request is made again then.
      // A time further off than that is a limit of the hour or the day, and the turn ends with it
      const until = resetsAt !== undefined ? resetsAt - now : undefined
      if (until !== undefined && until > WAITED_OUT_MS) throw limit
      throw new AskAgain(`HTTP 429${detail ? `: ${detail}` : ""}`, until !== undefined && until > 0 ? until : undefined, limit)
    }
    if (!res.ok || !res.body) {
      const whole = await res.text().catch(() => ""), detail = whole.slice(0, 400)
      const refused = new Refused(`${this.endpoint.name ?? this.id} returned HTTP ${res.status}${detail ? `: ${detail}` : ""}`)
      const size = tooLarge(res.status, whole)
      if (size) throw new TooLarge(`HTTP ${res.status}${size.limit ? `: it takes ${size.limit.toLocaleString("en-US")} and was sent ${size.requested!.toLocaleString("en-US")}, by its count` : ""}`, size.limit, size.requested, refused)
      // "not now" from a service that is there: overloaded, or its gateway did not get an answer in time
      if (res.status === 502 || res.status === 503 || res.status === 504 || res.status === 529) {
        const wait = askedToWait(res.headers, whole)
        if (wait === undefined || wait <= WAITED_OUT_MS) throw new AskAgain(`HTTP ${res.status}${detail ? `: ${detail.replace(/\s+/g, " ").slice(0, 300)}` : ""}`, wait, refused)
      }
      throw refused
    }
    let text = "", reasoning = ""
    let finishReason: string | undefined
    const calls: any[] = []
    const counted = { input: 0, output: 0, cached: 0 }
    const decoder = new TextDecoder()
    let buffer = ""
    const began = Date.now()
    const processLine = (raw: string) => {
      const line = raw.trim()
      if (!line.startsWith("data:")) return
      got.any = true
      const data = line.slice(5).trim()
      if (data === "[DONE]") return
      let j: any
      try { j = JSON.parse(data) } catch { return }
      if (j.error) throw j.error.code === 429 ? new LimitReached(`${this.endpoint.name ?? this.id} said its usage limit is reached: ${String(j.error.message ?? "too many requests").slice(0, 300)}`) : new Refused(j.error.message ?? "The endpoint reported an error")
      // a router answers with the model it chose: said once, since "the free router" names no model
      if (typeof j.model === "string" && j.model && j.model !== this.routed && !j.model.startsWith(String(this.opts.model).replace(/:free$/, ""))) {
        this.routed = j.model
        const keep = /:free$/.test(j.model)
        if (keep) this.kept = j.model
        emit({ type: "notice", level: "info", text: `${this.endpoint.name ?? this.id} gave this request to ${j.model}.${keep ? " This conversation stays with it." : ""}` })
      }
      if (j.usage) {
        // only numbers are counted: an endpoint may send anything here, and text added to a total makes nonsense of it
        const sent = num(j.usage.prompt_tokens), made = num(j.usage.completion_tokens)
        const cached = num(j.usage.prompt_tokens_details?.cached_tokens) ?? num(j.usage.cached_tokens)
        // a service may say the count of one request more than once (Groq says it with the last words and again at the end): the last said is the request's, and it is counted once
        if (sent !== undefined) { this.totals.input += sent - counted.input; counted.input = sent }
        if (made !== undefined) { this.totals.output += made - counted.output; counted.output = made }
        if (cached !== undefined) { this.totals.cached = (this.totals.cached ?? 0) + cached - counted.cached; counted.cached = cached }
        // what fills the context is what this request sent and what came back; an endpoint that gives no total has given both parts
        const contextTokens = num(j.usage.total_tokens) ?? (sent !== undefined || made !== undefined ? (sent ?? 0) + (made ?? 0) : undefined)
        // a figure that is not known is left out of the event: named without a value, it would take away the one already shown
        emit({ type: "usage", usage: { inputTokens: this.totals.input, outputTokens: this.totals.output, ...(this.totals.cached !== undefined ? { cachedTokens: this.totals.cached } : {}), ...(contextTokens !== undefined ? { contextTokens } : {}),
          ...(num(this.endpoint.context_window) !== undefined ? { contextWindow: this.endpoint.context_window } : {}) } })
      }
      const choice = j.choices?.[0]
      finishReason = str(choice?.finish_reason) ?? finishReason
      const delta = choice?.delta
      if (!delta) return
      const r = delta.reasoning_content ?? delta.reasoning
      if (typeof r === "string" && r) { reasoning += r; emit({ type: "reasoning-delta", id: id + "-r", text: r }) }
      if (typeof delta.content === "string" && delta.content) { text += delta.content; emit({ type: "text-delta", id, text: delta.content }) }
      for (const tc of delta.tool_calls ?? []) {
        // argument fragments arrive keyed by index; fall back to matching by id or next slot when an endpoint omits index
        let idx = typeof tc.index === "number" ? tc.index : (tc.id ? calls.findIndex(c => c?.id === tc.id) : -1)
        if (idx < 0) idx = tc.id ? calls.length : Math.max(0, calls.length - 1)
        const slot = (calls[idx] ??= { id: tc.id ?? `call_${id}_${idx}`, type: "function", function: { name: "", arguments: "" } })
        if (tc.id) slot.id = tc.id
        if (tc.function?.name) slot.function.name += tc.function.name
        if (tc.function?.arguments) slot.function.arguments += tc.function.arguments
        // what a service sends beside a call and wants back with it (Google: the signature of the thought that made the call)
        if (tc.extra_content !== undefined) slot.extra_content = tc.extra_content
      }
    }
    try {
    for await (const chunk of res.body as any as AsyncIterable<Uint8Array>) {
      buffer += decoder.decode(chunk, { stream: true })
      let nl: number
      while ((nl = buffer.indexOf("\n")) >= 0) {
        processLine(buffer.slice(0, nl))
        buffer = buffer.slice(nl + 1)
      }
    }
    const tail = buffer + decoder.decode()
    if (tail.trim()) processLine(tail)
    } catch (err) {
      // A reply that was cut off while it arrived is said as what it was. A free model reasoned for three minutes,
      // the far end closed the connection, and all that was said was "The operation was aborted": nothing by which
      // the one that leads could tell a slow model from a broken one (two live runs, 2026-12-07).
      if (this.abort!.signal.aborted || !got.any || err instanceof LimitReached || err instanceof Refused) throw err
      throw new Error(`${this.endpoint.name ?? this.id} ended the connection after ${Math.round((Date.now() - began) / 1000)} s, in the middle of the reply of ${this.opts.model}: ${reasoning.length ? `${reasoning.length.toLocaleString("en-US")} characters of its reasoning` : "none of its reasoning"} and ${text.length ? `${text.length.toLocaleString("en-US")} characters of its answer` : "none of its answer"} had arrived (${(err as Error).message}).`)
    }
    if (reasoning) emit({ type: "reasoning", id: id + "-r", text: reasoning })
    if (text) emit({ type: "text", id, text })
    return { text, calls: calls.filter(Boolean), finishReason }
  }

  /** Native Anthropic Messages API streaming request for https://api.anthropic.com endpoints. */
  private async anthropicRequest(id: string, emit: (e: AgentEvent) => void, got: { any: boolean }, other?: ModelMessage[]): Promise<ModelReply> {
    const named = this.kept ?? this.opts.model
    const rawMessages = other ?? this.messages, tools = other ? [] : this.tools
    const systemParts: string[] = []
    const anthropicMessages: Array<{ role: "user" | "assistant"; content: unknown }> = []
    let seenNonSystem = false
    const pushMsg = (role: "user" | "assistant", blocks: any[]) => {
      const prev = anthropicMessages.at(-1)
      if (prev && prev.role === role && Array.isArray(prev.content)) { (prev.content as any[]).push(...blocks); return }
      anthropicMessages.push({ role, content: blocks })
    }
    for (const m of rawMessages) {
      if (m.role === "system") {
        if (!seenNonSystem && m.content) systemParts.push(m.content)
        else if (m.content) pushMsg("user", [{ type: "text", text: m.content }])
        continue
      }
      seenNonSystem = true
      if (m.role === "user") {
        pushMsg("user", [{ type: "text", text: m.content ?? "" }])
      } else if (m.role === "assistant") {
        const blocks: any[] = []
        if (m.content) blocks.push({ type: "text", text: m.content })
        for (const tc of m.tool_calls ?? []) {
          let input: unknown = {}
          try { input = tc.function?.arguments ? JSON.parse(tc.function.arguments) : {} } catch { input = {} }
          blocks.push({ type: "tool_use", id: tc.id, name: tc.function?.name ?? "", input })
        }
        if (blocks.length) pushMsg("assistant", blocks)
      } else if (m.role === "tool") {
        pushMsg("user", [{ type: "tool_result", tool_use_id: m.tool_call_id, content: m.content ?? "" }])
      }
    }
    const headers = this.chatHeaders ? await this.chatHeaders(this.opts.model!) : headersFor(this.endpoint)
    if (headers.authorization) {
      headers["x-api-key"] = headers.authorization.replace(/^Bearer\s+/i, "")
      delete headers.authorization
    }
    headers["anthropic-version"] ??= "2023-06-01"
    const body: Record<string, unknown> = {
      model: named,
      max_tokens: 16_384,
      stream: true,
      messages: anthropicMessages,
      ...(systemParts.length ? { system: systemParts.join("\n\n") } : {}),
      ...(tools.length ? { tools: tools.map(t => ({ name: t.name, description: t.description, input_schema: t.parameters })) } : {}),
    }
    emit({ type: "raw", direction: "out", data: `POST ${urlOf(this.endpoint, "/messages")} model=${named} messages=${anthropicMessages.length}` })
    let res: Response
    try { res = await fetch(urlOf(this.endpoint, "/messages"), { method: "POST", headers, body: JSON.stringify(body), signal: this.abort!.signal }) }
    catch (err) {
      if ((err as Error).name === "AbortError") throw err
      throw new Error(`Could not reach ${this.endpoint.base_url}: ${(err as Error).message}`)
    }
    if (res.status === 429) {
      const whole = await res.text().catch(() => ""), detail = whole.replace(/\s+/g, " ").slice(0, 300)
      const now = Date.now()
      const wait = askedToWait(res.headers, whole, now)
      const resetsAt = wait !== undefined && wait > 0 ? now + wait : undefined
      const limit = new LimitReached(`${this.endpoint.name ?? this.id} said its usage limit is reached (HTTP 429)${detail ? `: ${detail}` : ""}`, resetsAt)
      const until = resetsAt !== undefined ? resetsAt - now : undefined
      if (until !== undefined && until > WAITED_OUT_MS) throw limit
      throw new AskAgain(`HTTP 429${detail ? `: ${detail}` : ""}`, until !== undefined && until > 0 ? until : undefined, limit)
    }
    if (!res.ok || !res.body) {
      const whole = await res.text().catch(() => ""), detail = whole.slice(0, 400)
      const refused = new Refused(`${this.endpoint.name ?? this.id} returned HTTP ${res.status}${detail ? `: ${detail}` : ""}`)
      const size = tooLarge(res.status, whole)
      if (size) throw new TooLarge(`HTTP ${res.status}${size.limit ? `: it takes ${size.limit.toLocaleString("en-US")} and was sent ${size.requested!.toLocaleString("en-US")}, by its count` : ""}`, size.limit, size.requested, refused)
      if (res.status === 502 || res.status === 503 || res.status === 504 || res.status === 529) {
        const wait = askedToWait(res.headers, whole)
        if (wait === undefined || wait <= WAITED_OUT_MS) throw new AskAgain(`HTTP ${res.status}${detail ? `: ${detail.replace(/\s+/g, " ").slice(0, 300)}` : ""}`, wait, refused)
      }
      throw refused
    }
    let text = "", reasoning = "", finishReason: string | undefined
    const blocks: Array<{ kind: "text" | "thinking" | "tool_use"; call?: any }> = []
    const calls: any[] = []
    const counted = { input: 0, output: 0, cached: 0 }
    const decoder = new TextDecoder()
    let buffer = ""
    const began = Date.now()
    const processLine = (raw: string) => {
      const line = raw.trim()
      if (!line.startsWith("data:")) return
      got.any = true
      let j: any
      try { j = JSON.parse(line.slice(5).trim()) } catch { return }
      if (j.type === "error") throw new Refused(String(j.error?.message ?? "Anthropic reported an error"))
      if (j.type === "message_start" && j.message?.usage) {
        const u = j.message.usage
        const cached = num(u.cache_read_input_tokens) ?? 0
        const written = num(u.cache_creation_input_tokens) ?? 0
        const sent = (num(u.input_tokens) ?? 0) + cached + written
        this.totals.input += sent - counted.input; counted.input = sent
        this.totals.cached = (this.totals.cached ?? 0) + cached - counted.cached; counted.cached = cached
        const contextWindow = num(this.endpoint.context_window) ?? 200_000
        emit({ type: "usage", usage: { inputTokens: this.totals.input, outputTokens: this.totals.output, cachedTokens: this.totals.cached, contextTokens: sent + counted.output, contextWindow } })
      } else if (j.type === "content_block_start" && j.content_block) {
        const cb = j.content_block, idx = typeof j.index === "number" ? j.index : blocks.length
        if (cb.type === "tool_use") {
          const call = { id: cb.id ?? `call_${id}_${idx}`, type: "function", function: { name: cb.name ?? "", arguments: "" } }
          blocks[idx] = { kind: "tool_use", call }
          calls.push(call)
        } else if (cb.type === "thinking") blocks[idx] = { kind: "thinking" }
        else blocks[idx] = { kind: "text" }
      } else if (j.type === "content_block_delta" && j.delta) {
        const d = j.delta, b = blocks[j.index ?? blocks.length - 1]
        if (d.type === "text_delta" && typeof d.text === "string") { text += d.text; emit({ type: "text-delta", id, text: d.text }) }
        else if (d.type === "thinking_delta" && typeof d.thinking === "string") { reasoning += d.thinking; emit({ type: "reasoning-delta", id: id + "-r", text: d.thinking }) }
        else if (d.type === "input_json_delta" && typeof d.partial_json === "string" && b?.call) b.call.function.arguments += d.partial_json
      } else if (j.type === "message_delta") {
        if (j.delta?.stop_reason === "max_tokens") finishReason = "length"
        else if (j.delta?.stop_reason) finishReason = str(j.delta.stop_reason)
        const made = num(j.usage?.output_tokens)
        if (made !== undefined) {
          this.totals.output += made - counted.output; counted.output = made
          const contextWindow = num(this.endpoint.context_window) ?? 200_000
          emit({ type: "usage", usage: { inputTokens: this.totals.input, outputTokens: this.totals.output, ...(this.totals.cached !== undefined ? { cachedTokens: this.totals.cached } : {}), contextTokens: counted.input + made, contextWindow } })
        }
      }
    }
    try {
      for await (const chunk of res.body as any as AsyncIterable<Uint8Array>) {
        buffer += decoder.decode(chunk, { stream: true })
        let nl: number
        while ((nl = buffer.indexOf("\n")) >= 0) {
          processLine(buffer.slice(0, nl))
          buffer = buffer.slice(nl + 1)
        }
      }
      const tail = buffer + decoder.decode()
      if (tail.trim()) processLine(tail)
    } catch (err) {
      if (this.abort!.signal.aborted || !got.any || err instanceof LimitReached || err instanceof Refused) throw err
      throw new Error(`${this.endpoint.name ?? this.id} ended the connection after ${Math.round((Date.now() - began) / 1000)} s, in the middle of the reply of ${this.opts.model} (${(err as Error).message}).`)
    }
    if (reasoning) emit({ type: "reasoning", id: id + "-r", text: reasoning })
    if (text) emit({ type: "text", id, text })
    return { text, calls, finishReason }
  }

  private async runTool(call: any, emit: (e: AgentEvent) => void): Promise<{ output: string; ok: boolean }> {
    const spec = TOOLS.find(t => t.name === call.function.name)
    let args: any = {}
    try { args = call.function.arguments ? JSON.parse(call.function.arguments) ?? {} : {} }
    catch { emit({ type: "tool-start", id: call.id, tool: call.function.name, toolKind: "other", title: call.function.name }); emit({ type: "tool-end", id: call.id, status: "error", output: "The model sent arguments that are not valid JSON" }); return { ok: false, output: "Error: arguments were not valid JSON" } }
    if (!spec) { emit({ type: "tool-start", id: call.id, tool: call.function.name, toolKind: "other", title: call.function.name, input: args }); emit({ type: "tool-end", id: call.id, status: "error", output: "Unknown tool" }); return { ok: false, output: `Error: unknown tool ${call.function.name}` } }
    emit({ type: "tool-start", id: call.id, tool: spec.name, toolKind: spec.kind, title: spec.title(args), input: args, paths: typeof args.path === "string" ? [args.path] : undefined })
    const diff = spec.preview?.(args, this.opts.cwd)
    if (diff) emit({ type: "tool-update", id: call.id, diff })
    if (spec.gated) {
      const choice = await new Promise<string>(resolve => {
        this.pending.set(call.id, resolve)
        emit({ type: "permission", request: { id: call.id, tool: spec.name, toolKind: spec.kind, title: spec.title(args), detail: diff ?? (spec.name === "run_command" ? String(args.command) : undefined), options: [
          { id: "allow", label: "Allow once", kind: "allow" }, { id: "always", label: `Always allow ${spec.name} this session`, kind: "allow-always" }, { id: "deny", label: "Deny", kind: "deny" } ] } })
      })
      this.abort!.signal.throwIfAborted()
      if (choice === "deny") { emit({ type: "tool-end", id: call.id, status: "denied" }); return { ok: false, output: "The user declined this action." } }
    }
    try {
      const result = await spec.run(args, this.opts.cwd, this.abort!.signal, this.opts.sessionId)
      emit({ type: "tool-end", id: call.id, status: result.ok ? "ok" : "error", output: result.output, exitCode: result.exitCode })
      return { ok: result.ok, output: result.output }
    } catch (err) {
      if ((err as Error).name === "AbortError") throw err
      emit({ type: "tool-end", id: call.id, status: "error", output: (err as Error).message })
      return { ok: false, output: `Error: ${(err as Error).message}` }
    }
  }

  async respondPermission(requestId: string, optionId: string) {
    const resolve = this.pending.get(requestId)
    if (!resolve) return
    this.pending.delete(requestId)
    this.em.emit({ type: "permission-resolved", id: requestId, optionId, by: "user" })
    resolve(optionId)
  }
  /**
   * What the person says while a turn runs, read by the model before its next step and not after the turn (/steer):
   * an agent an hour into the wrong search is put right without stopping it and losing where it was. The tool calls
   * of a reply that had not run yet are not run, and a request for permission still waiting is answered no, since
   * the person spoke instead of answering it. A tool that is already running is not stopped: Ctrl+C does that.
   * Said gently (what Rogue Scientist passes on while the agent works: the report of a research path, one that failed), it
   * interrupts nothing: what the reply asked for runs, and the words are read before the next request.
   */
  steer(text: string, opts: { gently?: boolean } = {}): boolean {
    if (!this.busy || !text.trim()) return false
    this.steering.push({ text: text.trim(), gently: opts.gently })
    if (opts.gently) return true
    for (const [id, resolve] of this.pending) { this.em.emit({ type: "permission-resolved", id, optionId: "deny", by: "user" }); resolve("deny") }
    this.pending.clear()
    return true
  }
  async cancel() {
    this.abort?.abort()
    for (const resolve of this.pending.values()) resolve("deny")
    this.pending.clear()
  }
  async setModel(model: string) { this.opts = { ...this.opts, model } }
  async close() { await this.cancel(); this.em.emit({ type: "closed" }) }
}
const toolDef = (t: (typeof TOOLS)[number]) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.parameters } })

export function endpointProvider(
  id: string,
  endpoint: EndpointConfig,
  maxRounds = 0,
  chatHeaders?: (model: string) => Promise<Record<string, string>>,
  listModelsOverride?: () => Promise<ModelInfo[]>,
): Provider {
  const local = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)/.test(endpoint.base_url)
  const category = endpoint.category ?? (local ? "local" : "custom")
  const provider: Provider = {
    id,
    name: endpoint.name ?? id,
    kind: "model",
    category,
    description: `${endpoint.base_url.replace(/^https?:\/\//, "")} · Rogue Scientist runs the agent loop`,
    capabilities: { resume: false, cancel: true, steer: true, permissions: true, models: true, switchModel: true, usage: true, cost: false, streaming: true },
    async availability(): Promise<Availability> {
      if (endpoint.api_key_env && !process.env[endpoint.api_key_env])
        return { installed: true, auth: "missing", detail: `Set ${endpoint.api_key_env} in your shell to enable`, blocked: `${endpoint.api_key_env} is not set` }
      if (local) {
        try {
          const res = await fetch(urlOf(endpoint, "/models"), { headers: headersFor(endpoint), signal: AbortSignal.timeout(1500) })
          if (!res.ok) return { installed: true, auth: "unknown", detail: `Server answered HTTP ${res.status}`, blocked: `Server answered HTTP ${res.status}` }
          return { installed: true, auth: "ok", detail: "Local server is running" }
        } catch { return { installed: false, auth: "unknown", detail: `Nothing is listening at ${endpoint.base_url}` } }
      }
      return { installed: true, auth: endpoint.api_key_env ? "ok" : "unknown", detail: endpoint.api_key_env ? `Key from ${endpoint.api_key_env}. Usage is billed by the provider.` : "No key configured" }
    },
    async listModels(): Promise<ModelInfo[]> {
      if (endpoint.models?.length) return endpoint.models.map((m, i) => ({ id: m, label: m, default: i === 0 }))
      try {
        const headers = headersFor(endpoint)
        if (new URL(endpoint.base_url).origin === "https://api.anthropic.com" && headers.authorization) {
          headers["x-api-key"] = headers.authorization.slice(7)
          headers["anthropic-version"] = "2023-06-01"
          delete headers.authorization
        }
        const res = await fetch(urlOf(endpoint, "/models"), { headers, signal: AbortSignal.timeout(4000) })
        const json = (await res.json()) as any
        const models: ModelInfo[] = (json.data ?? []).slice(0, 300).filter((m: any) => typeof m?.id === "string").map((m: any) => ({ id: m.id, label: m.display_name ?? m.id }))
        const preferred = new URL(endpoint.base_url).origin === "https://api.openai.com"
          ? models.find(m => m.id === "gpt-4.1-mini") ?? models.find(m => /^gpt-\d+(?:\.\d+)?$/.test(m.id))
          : models[0]
        if (preferred) preferred.default = true
        return models
      } catch { return [] }
    },
    open: options => new ModelSession({ ...options, model: options.model || endpoint.models?.[0] }, endpoint, maxRounds, id, chatHeaders, listModelsOverride ?? (() => provider.listModels())),
  }
  return provider
}
function isAnthropicOrigin(baseUrl: string): boolean {
  try { return new URL(baseUrl).origin === "https://api.anthropic.com" } catch { return false }
}
