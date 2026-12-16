import { began, decodeReply, decodeStructured, encodeInput, InvalidReplyFormat, plainWords, protocol, structuredProtocol, structuredSchema } from "./cli-reply"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { effortFor, type Effort, type Provider } from "../core/types"
import { detectLocalLogin, localClientPath } from "../discovery/local-login"
import { claudeEnv } from "../discovery/claude-env"
import { ModelSession, type CompletionRequest } from "./openai"
import { encodeMore, markOf } from "./codex-thread"

/** The efforts the Claude command takes (`claude --help`, 2026-12-07). */
const CLAUDE_EFFORTS = ["low", "medium", "high", "xhigh", "max"]
export const claudeEffort = (wanted: Effort) => effortFor(wanted, CLAUDE_EFFORTS)

export async function complete(request: CompletionRequest, effort?: Effort, route?: ClaudeRoute) {
  try { return await inference(request, effort, false, route) }
  catch (err) {
    if (!(err instanceof InvalidReplyFormat) || request.signal.aborted) throw err
    request.emit({ type: "notice", level: "info", text: "Claude returned an unreadable reply. Retrying once." })
    // how it began goes to the activity log: a reply that cannot be read is the first thing to look at when a turn fails
    request.emit({ type: "raw", direction: "in", data: err.message })
    return inference(request, effort, err.why ?? true, route)
  }
}
// A reply that could not be read reached nobody: after one such, the lead wrote "the brief and goal are above" of a
// brief that was only in it, and the Board stayed without one (a live run, 2026-12-14)
const LOST = " Nothing of that reply reached the person or the Board, so anything it held (a message, a brief) has to be given again."
/** What Claude is told with its next try after a reply through the structured output that could not be used: why, where that is known. */
export const againSaid = (why?: string) => `\nYour last reply could not be used. ${why ?? 'Give either "calls" or "answer", through the structured output and nothing else.'}${LOST}`

/**
 * Whether the installed Claude command can hold its reply to a schema (`--json-schema`): asked of its help, once.
 * ROGUESCIENTIST_CLAUDE_REPLY=text keeps to a reply in text, as before.
 */
let helpAsked: Promise<string> | undefined
const helpOf = (cli: string, env: Record<string, string>) => {
  if (!helpAsked) {
    helpAsked = (async () => {
      try {
        const proc = Bun.spawn([cli, "--help"], { env, stdin: "ignore", stdout: "pipe", stderr: "ignore" })
        const help = await new Response(proc.stdout).text()
        await proc.exited
        if (!help) helpAsked = undefined
        return help
      } catch {
        helpAsked = undefined
        return ""
      }
    })()
  }
  return helpAsked
}
const holdsSchema = async (cli: string, env: Record<string, string>) => process.env.ROGUESCIENTIST_CLAUDE_REPLY !== "text" && (await helpOf(cli, env)).includes("--json-schema")
/** Whether the command takes a message in parts (`--input-format stream-json`). ROGUESCIENTIST_CLAUDE_INPUT=text sends one text, as before. */
const takesParts = async (cli: string, env: Record<string, string>) => process.env.ROGUESCIENTIST_CLAUDE_INPUT !== "text" && (await helpOf(cli, env)).includes("--input-format")

/**
 * What one conversation was sent with its last reply, in the parts it was sent in.
 *
 * The command is started for every reply and is sent the whole conversation. Sent as one text, none of it was read
 * from Claude's cache: the service reads from cache what is the same up to the end of a part of a message, and one
 * text that has grown is another text. Measured on 2026-12-09 with two requests, the second the first with 30 lines
 * more: 0 of 24,980 input tokens read from cache and all of them written to it again, which costs more than reading
 * them anew. Every reply of a conversation on Claude was paid in full, as on the Codex route before its thread.
 *
 * So the conversation is sent as parts that stay as they were: the first is the tools and the history as it stood,
 * and each reply since adds one part with what came after. Nothing follows the last part. Measured the same day:
 * 23,637 of 25,051 input tokens read from cache on the second request, and the same with 300 parts and two more.
 * The cache is kept for 5 minutes after it was last read.
 */
export interface ClaudeRoute { parts: string[]; count: number; mark: string; shape: string }
/** A message of more parts than this is begun anew as one part: 300 were taken in the measurement, more were not tried. */
const MOST_PARTS = 200
export const PARTS_NOTE = "The input comes in parts, in the order things happened: first the tools and the history as it stood at one of your earlier replies, then a part with the history since, for each reply after it. Read them as one history."

export function claudeParts(request: Pick<CompletionRequest, "tools" | "messages">, route?: ClaudeRoute): string[] {
  const { messages } = request
  const shape = JSON.stringify(request.tools.map(t => t.name))
  if (!route) return [encodeInput(request)]
  // The beginning must be what was sent before, to the letter: a conversation cut to fit, or with other tools, is begun anew.
  const same = route.parts.length > 0 && route.shape === shape && route.count <= messages.length && markOf(messages, route.count) === route.mark
  if (same && route.count === messages.length) return route.parts
  if (same && route.parts.length < MOST_PARTS) route.parts.push(encodeMore(messages, route.count))
  else route.parts = [encodeInput(request)]
  route.shape = shape; route.count = messages.length; route.mark = markOf(messages, messages.length)
  return route.parts
}
/** How the part begins that says, after a conversation sent in parts, why the reply to it could not be used. */
export const AGAIN_PART = "This last part is not history. It is from Rogue Scientist, about the reply you just gave to the history above, which is not in it: "
/**
 * What a request to the command is made of: the words of the system, and the parts of the conversation where it
 * goes in parts.
 *
 * A second request, after a reply that could not be used, says why. Said in the words of the system, it stood
 * before the whole conversation, and the service reads from its cache only what is the same from the first letter
 * on: the second request read 2,599 of 21,523 tokens from the cache, and through one night the 23 second requests
 * were a third of everything that night sent outside the cache (1.2 of 3.7 million tokens; 2026-12-15). So where
 * the conversation goes in parts the words of the system stay what they were and the reason is one more part
 * after the last. The parts kept for the conversation are not changed by it: the next reply is sent them as before.
 */
export function claudeAsk(held: boolean, parts: readonly string[] | undefined, retry: boolean | string = false): { system: string; parts?: readonly string[] } {
  const first = held ? structuredProtocol : protocol + "\nYou may also return your final answer as plain text. Only a standalone JSON tool request can run a tool."
  const again = !retry ? "" : held ? againSaid(typeof retry === "string" ? retry : undefined) : `\nYour last response could not be decoded. Even a short acknowledgement must be JSON, for example {"answer":"Done."}. Output only the object.${LOST}`
  if (parts) return { system: `${first}\n${PARTS_NOTE}`, parts: again ? [...parts, AGAIN_PART + again.trim()] : parts }
  return { system: again ? (held ? structuredProtocol : protocol) + again : first }
}
/**
 * What was handed over through the reply tool. Where the command could not read what the model wrote there as
 * JSON, it hands it over as the text it was ("__unparsedToolInput", with "raw"). Nothing was taken from that, and
 * it came to "neither a request for a tool nor an answer": 16 of the 23 replies of one night that could not be
 * used (2026-12-15), the one looked at a command with quoted words inside it. Text that is JSON after all is read
 * as what it says, and passes the same checks and the same list of tools as any reply. Text that is not is
 * refused with what the reading of it says and how it ended, which is where a text cut short shows: nothing is
 * mended or guessed, since what would run is a command.
 */
export function handedOver(input: unknown): { calls?: unknown; answer?: unknown } | null {
  const raw = (input as { __unparsedToolInput?: { raw?: unknown } } | null)?.__unparsedToolInput?.raw
  if (typeof raw !== "string") return input as { calls?: unknown; answer?: unknown } | null
  let read: unknown
  try { read = JSON.parse(raw) } catch (err) {
    const how = err instanceof Error ? err.message.replace(/^JSON Parse error: /, "") : "it could not be read"
    // The command keeps no more than the first 2,048 characters of what it could not read: every reply said to be
    // "not JSON (Unterminated string), 2,048 characters" in three live runs (2026-12-15 and 16) was a file being
    // written, cut there. Read so, the cut was taken for the fault, and Claude was told its quotes were wrong.
    if (raw.length === COMMAND_KEPT) throw new InvalidReplyFormat(
      `Claude handed over a reply that the Claude command could not read, and kept only its first ${COMMAND_KEPT.toLocaleString("en-US")} characters: why it could not be read is not in them.${began(raw)}`,
      `What you handed over through the structured output could not be read, and only its first ${COMMAND_KEPT.toLocaleString("en-US")} characters came through, so why is not known. Inside a text of JSON a double quote is written \\" and the end of a line \\n.`)
    throw new InvalidReplyFormat(
      `Claude handed over a reply that is not JSON (${how}), ${raw.length.toLocaleString("en-US")} characters.${began(raw)}${raw.trim().length > 160 ? ` It ended: ${JSON.stringify(raw.trim().slice(-160))}` : ""}`,
      `What you handed over through the structured output was not JSON, so nothing in it could be read: ${how}. Inside a text of JSON a double quote is written \\" and the end of a line \\n.`)
  }
  return read !== null && typeof read === "object" && !Array.isArray(read) ? read as { calls?: unknown; answer?: unknown } : null
}
/** How much of a reply it could not read the Claude command hands over as text (`__unparsedToolInput.raw`). */
const COMMAND_KEPT = 2048
/** How long the command's closing line, with the count of what came back, is waited for after the reply itself. */
const CLOSING_MS = 2000
/** The one tool of its own the command has when a schema is set: the reply itself is handed over through it. */
const REPLY_TOOL = "StructuredOutput"
type Part = { type: string; name?: string; input?: unknown; text?: string; thinking?: unknown }

/**
 * One reply from Claude. What it asks for is read from the message itself, as it is written, and the command is
 * ended there.
 *
 * With a schema set, Claude has one tool, through which it hands over its reply, and so it can make real tool
 * calls. It makes them in two ways: through that tool ("calls" or "answer"), or by calling one of Rogue Scientist's tools by
 * its name as if it were its own. The command cannot run the second kind (it has no such tool, which is checked
 * below) but the call is whole and well formed: a name and its arguments. Both are requests, and both pass
 * Rogue Scientist's own list of tools before anything is run. Read as text, the same wish came out as prose before an
 * object, as tags, or as a refusal of the turn, and failed every turn at the work of a live run (2026-12-07).
 */
async function inference({ id, model, messages, tools, signal, emit }: CompletionRequest, effort?: Effort, retry: boolean | string = false, route?: ClaudeRoute) {
  const cli = localClientPath("claude")
  if (!cli) throw new Error("Claude Code was not found.")
  const env = claudeEnv()
  // The cache is asked to be kept for an hour: kept for 5 minutes, as the command does by itself, a reply that comes
  // later than that after the one before pays for the whole conversation again, and the replies of a path that asks
  // for many steps at once came 7 to 20 minutes apart (2026-12-09). Writing to the cache of an hour costs more, and
  // only what is new is written. A person who set the command to 5 minutes keeps that.
  if (process.env.FORCE_PROMPT_CACHING_5M) env.FORCE_PROMPT_CACHING_5M = process.env.FORCE_PROMPT_CACHING_5M
  else env.ENABLE_PROMPT_CACHING_1H = "1"
  const held = await holdsSchema(cli, env)
  const { system, parts } = claudeAsk(held, route && await takesParts(cli, env) ? claudeParts({ tools, messages }, route) : undefined, retry)
  const args = ["-p", "--safe-mode", "--setting-sources", "", "--no-session-persistence", "--disable-slash-commands",
    "--strict-mcp-config", "--mcp-config", '{"mcpServers":{}}', "--tools", "", "--max-turns", "1", ...(parts ? ["--input-format", "stream-json"] : []), "--output-format", "stream-json", "--verbose",
    "--model", model, ...(effort ? ["--effort", effort] : []), "--system-prompt", system, ...(held ? ["--json-schema", JSON.stringify(structuredSchema(tools))] : [])]
  const input = parts ? JSON.stringify({ type: "user", message: { role: "user", content: parts.map(text => ({ type: "text", text })) } }) + "\n" : encodeInput({ tools, messages })
  const cwd = await mkdtemp(join(tmpdir(), "roguescientist-claude-"))
  try {
    signal.throwIfAborted()
    const proc = Bun.spawn([cli, ...args], { cwd, env, stdin: new Blob([input]), stdout: "pipe", stderr: "pipe" })
    const stop = () => proc.kill("SIGKILL")
    signal.addEventListener("abort", stop, { once: true })
    let stderrTail = ""
    const stderrRead = (async () => {
      try {
        const text = await new Response(proc.stderr).text()
        stderrTail = text.trim().slice(-300)
      } catch { /* ignore stderr errors */ }
    })()
    try {
      // The events are read as they come. The first message that asks for something is the reply: the command is
      // ended there, before it answers the call itself ("no such tool") and Claude tries again in another form.
      let init: any, result: any, asked: Part[] | undefined, said = "", spoke = "", thought = false, thoughts = "", used: unknown
      const take = (line: string) => {
        let e: any
        try { e = JSON.parse(line) } catch { return }
        if (e.type === "system" && e.subtype === "init") init = e
        else if (e.type === "result") result = e
        else if (e.type === "assistant" && !asked) {
          // what this reply was sent, by Claude's count: the command is ended at the reply, before its own closing
          // line with the sums, so the count is taken from the message
          used = e.message?.usage ?? used
          const parts: Part[] = Array.isArray(e.message?.content) ? e.message.content : []
          // what it thought before its reply comes as parts of their own, most often with the text held back
          for (const part of parts) if (part.type === "thinking") { thought = true; if (typeof part.thinking === "string" && part.thinking.trim()) thoughts += (thoughts ? "\n\n" : "") + part.thinking.trim() }
          if (parts.some(part => part.type === "tool_use")) { asked = parts.filter(part => part.type === "tool_use"); said = parts.filter(part => part.type === "text").map(part => part.text ?? "").join("\n").trim() }
          // words and no call: kept, in case they are all there is (see `overrun` below)
          // Each part of a reply is a message of its own, so there may be several of them: all are kept, in their order.
          else { const words = parts.filter(part => part.type === "text").map(part => part.text ?? "").join("\n").trim(); if (words && !spoke.includes(words)) spoke = words.includes(spoke) ? words : `${spoke}\n\n${words}` }
        }
      }
      const decoder = new TextDecoder()
      let rest = ""
      // What came back is counted in the command's closing line and nowhere else: the message carries the count as
      // it stood when the reply began (20 of 102 tokens in a reply looked at). Ended at the message, the command
      // gave that line only when both came in one piece, and the output of a run's lead was counted as 158 tokens
      // where it had written some 15,000 (a live run, 2026-12-15). The closing line follows the message at once and
      // with no second call to the model, since the command ends at its one turn: it is waited for, a moment.
      let closing: ReturnType<typeof setTimeout> | undefined
      for await (const chunk of proc.stdout as unknown as AsyncIterable<Uint8Array>) {
        rest += decoder.decode(chunk, { stream: true })
        const lines = rest.split("\n")
        rest = lines.pop() ?? ""
        for (const line of lines) if (line.trim()) take(line)
        if (asked && result) break
        if (asked) closing ??= setTimeout(stop, CLOSING_MS)
      }
      if (closing) clearTimeout(closing)
      if (!asked && rest.trim()) take(rest)
      if (asked) stop()
      const code = await proc.exited
      await stderrRead
      signal.throwIfAborted()
      // With a schema set, Claude sometimes answers in words and does not hand its reply over through the tool. The
      // command then asks it again, which is a second turn, and ends with "error_max_turns": the call was thrown
      // away though the answer was there (a live run, 2026-12-07). Its words are the reply, read as any reply in text.
      const overrun = !asked && result?.subtype === "error_max_turns" && !!spoke
      if (!asked && !overrun && (code || result?.is_error || !result)) throw new Error(`Claude model call failed: ${String(result?.result || result?.subtype || stderrTail || "check the installed Claude CLI and its login").slice(0, 350)}`)
      // which of the checks failed is said with the error: "did not confirm" alone left a failed turn at the work
      // (a live run, 2026-12-07) with nothing to go on
      const own: string[] = Array.isArray(init?.tools) ? init.tools : ["?"]
      const off = [
        own.some(name => !(held && name === REPLY_TOOL)) ? `it had ${own.length} tools of its own` : "",
        init?.mcp_servers?.length !== 0 ? `it had ${init?.mcp_servers?.length ?? "an unknown number of"} MCP servers` : "",
        init?.apiKeySource !== "none" ? `it was signed in by ${String(init?.apiKeySource ?? "an unknown way")} and not by the subscription` : "",
        !asked && !overrun && result?.num_turns !== 1 ? `it took ${result?.num_turns ?? "an unknown number of"} turns` : "",
      ].filter(Boolean)
      if (off.length) throw new Error(`Claude did not confirm a single subscription turn with all native tools disabled: ${off.join(", ")}.`)
      if (typeof init.model === "string") emit({ type: "session", model: init.model })
      const tokens = Number(result?.usage?.output_tokens_details?.thinking_tokens) || 0
      emit({ type: "raw", direction: "in", data: `Claude CLI: ${init.model}, ${effort ?? "its own"} reasoning effort, ${tokens ? `${tokens} reasoning tokens, ` : ""}one inference turn, ${held ? "no tool of its own but the one its reply is handed over through" : "zero native tools"}, no MCP servers${claudeSent(result?.usage ?? used)}` })
      // the same as numbers, for the sums of the conversation (Lab.count): until this the tokens of a Claude reply
      // stood in that sentence of the log alone, and no number of a run held them
      const tokensUsed = claudeUsed(result?.usage ?? used)
      if (tokensUsed) emit({ type: "usage", usage: { contextTokens: tokensUsed.input + tokensUsed.output, contextWindow: 200_000 }, used: tokensUsed })
      if (thoughts) emit({ type: "reasoning", id: id + "-r", text: thoughts })
      else if (thought || tokens) emit({ type: "reasoning", id: id + "-r", text: `Reasoned${tokens ? ` for ${tokens.toLocaleString("en-US")} tokens` : ""} at ${effort ?? "its own"} effort\nThis model did not give the text of its reasoning${tokens ? ", only how much of it there was" : ""}.` })
      let reply
      // Plain text is display-only. A structured action must pass the same decoder
      // and tool allowlist as before. Never extract an action embedded in prose.
      const inWords = (text: string) => plainWords(text) ? { text, calls: [] } : decodeReply(text, tools, "Claude")
      if (asked) {
        // every call of the message, in its order: the reply tool's own entries, and a tool of Rogue Scientist's called by its name
        const calls: unknown[] = []
        let answer = ""
        for (const part of asked) {
          if (part.name === REPLY_TOOL) {
            const given = handedOver(part.input)
            if (Array.isArray(given?.calls)) calls.push(...given.calls)
            if (typeof given?.answer === "string") answer = given.answer
          } else calls.push({ tool: part.name, arguments: part.input })
        }
        // What came instead is said with it. Only a list in "calls" and text in "answer" are taken from what was
        // handed over, so anything else came to "neither a request for a tool nor an answer": five times in a live
        // run, with nothing in the log to tell what those replies had held (2026-12-15).
        const empty = !calls.length && !(answer || said)
        if (empty && !spoke) throw new InvalidReplyFormat(`Claude returned neither a request for a tool nor an answer.${began(JSON.stringify(asked.map(part => ({ [part.name ?? "?"]: part.input }))))}`)
        // Words, and then a form with nothing in it. Each part of a reply comes as a message of its own, so the
        // words stood before the call and not beside it, where alone they were looked for: 3 of the 25 replies of a
        // run's lead were thrown away so and asked for again, each a whole call to the model (a live run,
        // 2026-12-15). Its words are the reply, read as where it made no call at all. The log says how much it wrote.
        if (empty) emit({ type: "raw", direction: "in", data: `Claude wrote its reply in words, ${spoke.length.toLocaleString("en-US")} characters, and handed over a form with nothing in it. The words are the reply.${began(spoke)}` })
        // Words, and then a form that holds something. Only the form was read, so the words before it were lost: the
        // lead of a live run wrote its brief in words and handed over four sentences that began "The plan above", no
        // brief and so no goal reached Rogue Scientist, and the run stood still from its first minute (2026-12-16).
        // The words are part of the reply and stand before what was handed over. What says the same is said once.
        const handed = answer || said
        const whole = empty || !spoke || handed.includes(spoke) ? handed : spoke.includes(handed) ? spoke : `${spoke}\n\n${handed}`
        if (whole !== handed) emit({ type: "raw", direction: "in", data: `Claude wrote ${spoke.length.toLocaleString("en-US")} characters in words before what it handed over. They are kept as the beginning of its reply.${began(spoke)}` })
        reply = empty ? inWords(spoke) : decodeStructured({ calls, answer: whole }, tools, "Claude")
      } else reply = inWords(overrun ? spoke : typeof result.result === "string" ? result.result.trim() : "")
      if (reply.text) emit({ type: "text", id, text: reply.text })
      return reply
    } finally {
      signal.removeEventListener("abort", stop)
      if (proc.exitCode === null) stop()
      await proc.exited
    }
  } finally { await rm(cwd, { recursive: true, force: true }) }
}

/**
 * What a reply was sent, in the words every route says it in: the whole conversation goes to Claude with each reply
 * (the command is started for each), and how much of it Claude read from its cache is what decides how much of the
 * person's plan a long conversation uses. Claude counts three parts: what it read anew, what it read
 * from cache, and what it wrote to cache for the next reply. Nothing is said when it sent no count.
 */
/** What one reply used, by Claude's count: all that was sent, what of it was read from the cache and written to it, and what came back. */
export function claudeUsed(usage: unknown): { input: number; cached: number; written: number; output: number } | undefined {
  const u = usage as { input_tokens?: unknown; cache_read_input_tokens?: unknown; cache_creation_input_tokens?: unknown; output_tokens?: unknown } | undefined
  const count = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0)
  const cached = count(u?.cache_read_input_tokens), written = count(u?.cache_creation_input_tokens), input = count(u?.input_tokens) + cached + written, output = count(u?.output_tokens)
  return input || output ? { input, cached, written, output } : undefined
}
export function claudeSent(usage: unknown): string {
  const u = usage as { input_tokens?: unknown; cache_read_input_tokens?: unknown; cache_creation_input_tokens?: unknown } | undefined
  const count = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0)
  const fresh = count(u?.input_tokens), read = count(u?.cache_read_input_tokens), written = count(u?.cache_creation_input_tokens)
  const all = fresh + read + written
  if (!all) return ""
  const n = (v: number) => v.toLocaleString("en-US")
  return `. The whole conversation was sent: ${n(all)} input tokens, ${n(read)} of them read from cache${written ? `, ${n(written)} written to it for the next reply` : ""}`
}

export function claudeModelProvider(maxRounds: number, wanted: Effort): Provider {
  const effort = claudeEffort(wanted)
  // the short names the Claude command takes for the newest model of each kind (`claude --help`, 2026-12-08: "fable" is among them)
  const listModels = async () => ["sonnet", "opus", "haiku", "fable"].map((id, index) => ({ id, label: id, default: index === 0, effort }))
  return {
    id: "claude-cli", name: "Claude subscription", kind: "model", category: "hosted",
    description: "Claude answers through the installed CLI. Rogue Scientist runs every project tool.",
    capabilities: { resume: false, cancel: true, steer: true, permissions: true, models: true, switchModel: true, usage: false, cost: false, streaming: false },
    async availability() {
      const signedIn = await detectLocalLogin("anthropic")
      return signedIn ? { installed: true, auth: "ok", detail: "Signed in through Claude Code" }
        : { installed: !!localClientPath("claude"), auth: "missing", detail: "Claude subscription unavailable", blocked: "Sign in through Claude Code" }
    },
    listModels,
    open: opts => {
      // one conversation, one record of the parts it was sent in
      const route: ClaudeRoute = { parts: [], count: 0, mark: "", shape: "" }
      return new ModelSession(opts, { name: "Claude", base_url: "local-cli" }, maxRounds, "claude-cli", undefined, listModels, request => complete(request, opts.effort ? claudeEffort(opts.effort) : effort, request.summary ? undefined : route))
    },
  }
}
