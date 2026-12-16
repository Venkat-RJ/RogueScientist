import { execFile } from "node:child_process"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { homedir, tmpdir } from "node:os"
import { join } from "node:path"
import { promisify } from "node:util"
import { effortFor, type Effort, type Provider } from "../core/types"
import { detectLocalLogin, localClientPath, localClientSearchPath } from "../discovery/local-login"
import { decodeReply, encodeInput, fitHistory, fitNotice, InvalidReplyFormat } from "./cli-reply"
import { CodexServer, CodexServerGone, CodexThread, CodexTurnFailed, type CodexPlan } from "./codex-thread"
import { CLIENT_INFO } from "./emitter"
import { endChild } from "../core/process"
import { LimitReached, ModelSession, type CompletionRequest } from "./openai"

const exec = promisify(execFile)
// The CLI's tool registry is version-specific. Recheck the wire test before adding a version.
export const verifiedCodex = "codex-cli 0.174.0"

function clientEnv() {
  const env: Record<string, string> = { PATH: localClientSearchPath() }
  for (const key of ["HOME", "USER", "LOGNAME", "TMPDIR", "LANG", "LC_ALL", "CODEX_HOME"]) {
    if (process.env[key]) env[key] = process.env[key]!
  }
  return env
}

async function version(cli: string) {
  const result = await exec(cli, ["--version"], { cwd: homedir(), env: clientEnv(), timeout: 3500 })
  return result.stdout.trim()
}

interface CatalogEntry { slug: string; display_name: string; visibility: string; default_reasoning_level?: string; supported_reasoning_levels?: Array<{ effort?: string } | string> }

/**
 * The reasoning effort a Codex model is run at. Rogue Scientist starts Codex without the person's Codex settings, so without
 * this every model ran at its own default, which is "low" for the newest ones, whatever was asked for elsewhere.
 */
export function codexEffort(entry: CatalogEntry, wanted: Effort): Effort | undefined {
  const offered = (entry.supported_reasoning_levels ?? []).map(level => typeof level === "string" ? level : level.effort ?? "")
  return effortFor(wanted, offered) ?? (entry.default_reasoning_level as Effort | undefined)
}
async function catalog(cli: string) {
  const result = await exec(cli, ["debug", "models", "-c", 'model_provider="openai"'], { cwd: tmpdir(), env: clientEnv(), timeout: 5000, maxBuffer: 8 * 1024 * 1024 })
  const entries: CatalogEntry[] = JSON.parse(result.stdout).models
  return entries.filter(m => m.visibility === "list" && typeof m.slug === "string")
}

const replyProtocol = "You are the language model for Rogue Scientist. Rogue Scientist supplies the history and executes its tools. In the reply object, use the key answer for a final answer, or the requested tool's name for its arguments. Set unused optional arguments to null. Use the tool results in the history. A later message holds only what was added to the history since your last reply."

// Structured Outputs requires every property on every object (including nested objects inside arrays) to be required.
// Represent optional tool arguments with null on the wire and omit them recursively before invoking a tool.
function strictNode(schema: unknown): unknown {
  if (!schema || typeof schema !== "object" || Array.isArray(schema)) return schema
  const s = schema as Record<string, unknown>
  if (s.type === "object" && s.properties && typeof s.properties === "object") {
    const required = Array.isArray(s.required) ? s.required as string[] : []
    const props = Object.entries(s.properties as Record<string, unknown>).map(([key, field]) => {
      const strictField = strictNode(field)
      return [key, required.includes(key) ? strictField : { anyOf: [strictField, { type: "null" }] }]
    })
    return { ...s, type: "object", properties: Object.fromEntries(props), required: Object.keys(s.properties as Record<string, unknown>), additionalProperties: false }
  }
  if (s.type === "array" && s.items) {
    return { ...s, items: strictNode(s.items) }
  }
  return s
}

function stripNulls(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripNulls)
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).filter(([, v]) => v !== null).map(([k, v]) => [k, stripNulls(v)]))
  }
  return value
}

function replySchema(tools: CompletionRequest["tools"]) {
  const object = (properties: Record<string, unknown>) => ({
    type: "object", properties, required: Object.keys(properties), additionalProperties: false,
  })
  const choices = tools.map(tool => object({ [tool.name]: strictNode(tool.parameters) }))
  return object({ reply: { anyOf: [object({ answer: { type: "string" } }), ...choices] } })
}

export function decodeCodexReply(text: string, tools: CompletionRequest["tools"]) {
  let reply
  try { reply = JSON.parse(text)?.reply } catch { /* An incomplete response is never an action. */ }
  if (!reply || typeof reply !== "object" || Array.isArray(reply) || Object.keys(reply).length !== 1)
    throw new InvalidReplyFormat("Codex returned an invalid Rogue Scientist reply.")
  const [name, value] = Object.entries(reply)[0]!
  if (name === "answer" && typeof value === "string") return { text: value, calls: [] }
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new InvalidReplyFormat("Invalid Codex tool arguments.")
  const args = stripNulls(value)
  return decodeReply(JSON.stringify({ tool: name, arguments: args }), tools, "Codex")
}

/** A model of Codex's list as Rogue Scientist runs it: with Rogue Scientist's own instructions and none of Codex's tools. */
const withoutCodexTools = (entry: CatalogEntry) => ({ ...entry, base_instructions: replyProtocol, model_messages: null,
  include_skills_usage_instructions: false, include_plugin_usage_instructions: false, include_apps_usage_instructions: false,
  shell_type: "disabled", experimental_supported_tools: [], apply_patch_tool_type: null, tool_mode: "direct",
  multi_agent_version: null, node_repl_disabled: true, supports_search_tool: false })

/** The settings Codex is started with, so that it is a language model and nothing more: the list of models at
 *  `file`, the ChatGPT sign-in, no tool, no instruction of its own and nothing of the project. */
function codexSettings(file: string, effort?: Effort): string[] {
  const features = ["apps", "plugins", "multi_agent", "multi_agent_v2", "shell_tool", "unified_exec", "apply_patch_freeform",
    "view_image", "image_generation", "memories", "hooks", "shell_snapshot", "sleep_tool", "default_mode_request_user_input",
    "send_message_to_user_async", "code_mode", "code_mode_only", "js_repl", "goals"]
  return ['model_provider="openai"', `model_catalog_json=${JSON.stringify(file)}`, 'forced_login_method="chatgpt"', 'approval_policy="never"',
    'web_search="disabled"', ...(effort ? [`model_reasoning_effort="${effort}"`] : []), "tools.update_plan.enabled=false", "tools.experimental_request_user_input.enabled=false",
    "skills.include_instructions=false", "project_doc_max_bytes=0", "include_apps_instructions=false",
    "include_collaboration_mode_instructions=false", "include_permissions_instructions=false", "include_environment_context=false",
    ...features.map(key => `features.${key}=false`)]
}

export async function codexModelArgs(dir: string, entry: CatalogEntry, tools: CompletionRequest["tools"], effort?: Effort) {
  const file = join(dir, "model.json")
  const schema = join(dir, "reply.json")
  await writeFile(schema, JSON.stringify(replySchema(tools)), { mode: 0o600 })
  await writeFile(file, JSON.stringify({ models: [withoutCodexTools(entry)] }), { mode: 0o600 })
  return ["exec", "--strict-config", "--ignore-user-config", "--ignore-rules", "--skip-git-repo-check", "--ephemeral",
    "--sandbox", "read-only", "--json", "--model", entry.slug, "--output-schema", schema, ...codexSettings(file, effort).flatMap(setting => ["-c", setting]), "-"]
}

/** The tool servers of the person's Codex settings that would start. Only their names are read, to switch each off.
 *  They are listed under Rogue Scientist's own settings: Codex lists the servers of its plugins too, which those settings
 *  leave out already and which have no entry to switch off (a server so named did not start, 2026-12-09). */
async function toolServers(cli: string, env: Record<string, string>, settings: string[]): Promise<string[]> {
  const result = await exec(cli, ["mcp", "list", "--json", ...settings.flatMap(setting => ["-c", setting])], { cwd: tmpdir(), env, timeout: 8000, maxBuffer: 4 * 1024 * 1024 })
  const listed = JSON.parse(result.stdout || "[]")
  return (Array.isArray(listed) ? listed : []).filter(server => server?.enabled !== false).map(server => String(server?.name ?? "")).filter(Boolean)
}

async function* linesOf(stream: AsyncIterable<Uint8Array>) {
  const decoder = new TextDecoder()
  let rest = ""
  for await (const chunk of stream) {
    rest += decoder.decode(chunk, { stream: true })
    const lines = rest.split("\n")
    rest = lines.pop() ?? ""
    yield* lines
  }
  if (rest) yield rest
}

/**
 * Codex in its server mode, set up as the language model it is for Rogue Scientist (see codex-thread.ts for why). The server
 * mode has no way to leave the person's Codex settings unread, as a single call has (--ignore-user-config). What of
 * them would reach a conversation is switched off one by one: each tool server by its name, and the program the
 * person has Codex start when a turn ends. Their sign-in is used and nothing is written into their Codex folder: a
 * thread here is kept in memory only. `more` are further settings, for a test that sends the calls elsewhere.
 */
export async function startCodexServer(cli: string, entries: CatalogEntry[], env: Record<string, string> = clientEnv(), more: string[] = []): Promise<{ server: CodexServer; dir: string }> {
  const dir = await mkdtemp(join(tmpdir(), "roguescientist-codex-server-"))
  let server: CodexServer | undefined
  try {
    const file = join(dir, "model.json")
    await writeFile(file, JSON.stringify({ models: entries.map(withoutCodexTools) }), { mode: 0o600 })
    const own = [...codexSettings(file), "notify=[]"]
    const names = await toolServers(cli, env, own)
    if (names.some(name => !/^[A-Za-z0-9_-]+$/.test(name))) throw new Error("a tool server in the Codex settings has a name that cannot be switched off from outside")
    const settings = [...own, ...names.map(name => `mcp_servers.${name}.enabled=false`), ...more]
    const proc = Bun.spawn([cli, "app-server", "--strict-config", ...settings.flatMap(setting => ["-c", setting])], { cwd: dir, env, stdin: "pipe", stdout: "pipe", stderr: "pipe" })
    let logged = ""
    void (async () => { try { for await (const line of linesOf(proc.stderr as unknown as AsyncIterable<Uint8Array>)) { const plain = line.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").trim(); if (plain) logged = plain } } catch { /* what Codex logs never fails a call */ } })()
    const quit = () => { if (proc.exitCode === null) void endChild(proc) }
    const quitOnExit = () => { if (proc.exitCode === null) { try { proc.kill("SIGTERM") } catch { /* gone */ } } }
    process.once("exit", quitOnExit)
    void proc.exited.then(() => { process.off("exit", quitOnExit); return rm(dir, { recursive: true, force: true }) }).catch(() => {})
    server = new CodexServer({ write: line => { proc.stdin.write(line + "\n"); proc.stdin.flush() }, lines: linesOf(proc.stdout as unknown as AsyncIterable<Uint8Array>), stop: quit })
    let late: ReturnType<typeof setTimeout> | undefined
    try {
      await Promise.race([server.ask("initialize", { clientInfo: CLIENT_INFO }),
        new Promise((_, reject) => { late = setTimeout(() => reject(new Error(`it did not answer in 20 s${logged ? `. The last line it logged: ${logged.slice(0, 240)}` : ""}`)), 20_000) })])
    } catch (e) {
      const why = (e instanceof Error ? e.message : String(e)).replace(/\.$/, "")
      throw new Error(why.includes("The last line it logged") || !logged ? why : `${why}. The last line it logged: ${logged.slice(0, 240)}`)
    } finally { clearTimeout(late) }
    server.tell("initialized")
    return { server, dir }
  } catch (e) {
    server?.stop()
    await rm(dir, { recursive: true, force: true }).catch(() => {})
    throw new CodexServerGone(`Codex's server mode could not be started: ${e instanceof Error ? e.message : String(e)}`)
  }
}

/** Why a Codex call failed, or nothing when it did not. A line of type "error" is not a failure by itself: Codex
 *  writes one for every reconnect ("Reconnecting... 2/5") and then goes on, and a reply that came after it is a
 *  reply. Taken as failures, a dropped connection that Codex had recovered from ended the turn of the agent that
 *  leads and a research path with it (a live run, 2026-12-07). What fails a call is Codex saying the turn failed,
 *  ending with an error code, or ending with an error and no completed turn. */
export function codexCallFailure(code: number, events: any[], logged?: string): string | undefined {
  const failed = events.findLast(e => e.type === "turn.failed")
  const said = events.findLast(e => e.type === "error")
  const done = events.some(e => e.type === "turn.completed")
  if (!code && !failed && (done || !said)) return undefined
  const told = failed?.error?.message || said?.message
  if (told) return String(told).slice(0, 350)
  // its reason, when it gave one only in its log ("Error: turn/start failed: Input exceeds the maximum length ...")
  const error = /^Error: (.+)$/.exec(logged ?? "")?.[1]
  if (error) return error.slice(0, 350)
  // Codex ended with an error code and no word of why. This used to read "check codex login status", a guess: a
  // path that had just lowered the score ended on it while Codex was signed in (a live run, 2026-12-08).
  return `${CODEX_NO_REASON} (exit code ${code})${logged ? `. The last line it logged: ${logged.slice(0, 240)}` : ""}`
}
/** The most Codex takes as the input of one call, as its service says when given more ("max_chars":1048576). */
export const CODEX_MAX_INPUT = Number(process.env.ROGUESCIENTIST_CODEX_MAX_INPUT) || 1_048_576
/** How a failure begins when Codex ended without saying why: such a call is asked once more (see complete). */
export const CODEX_NO_REASON = "Codex ended without a reply and gave no reason"

/** The one reply out of the messages of a Codex turn. The first message that asks for a tool counts, and without
 *  one the last (see where this is called). Words the model wrote before it, in a message of their own, are part
 *  of the reply and are kept as its text: an agent that leads wrote its brief that way before each command, the
 *  brief was dropped every time, and the Board went on saying it was not written (a live run, 2026-12-07). */
export function codexReplyOf(texts: string[], tools: CompletionRequest["tools"]) {
  let reply: ReturnType<typeof decodeCodexReply> | undefined, failed: unknown
  const words: string[] = []
  const withWords = (read: ReturnType<typeof decodeCodexReply>) => ({ ...read, text: [...words, read.text].filter(Boolean).join("\n\n") })
  for (const text of texts) {
    try {
      const read = decodeCodexReply(text, tools)
      if (read.calls.length) return withWords(read)
      if (reply?.text) words.push(reply.text)
      reply = read
    } catch (error) {
      failed = error
      // words, and not a reply in the agreed form that came out broken
      const said = text.trim()
      if (said && !/^\{\s*"reply"/.test(said)) words.push(said)
    }
  }
  if (!reply) throw failed
  return withWords(reply)
}

/**
 * Whether a failed call says the allowance of the subscription is used up ("You've hit your usage limit. Visit ... to
 * purchase more credits or try again at Dec 10th, 2026 1:48 PM."), and the time it names. Read as any failure, four
 * paths and the one that leads ended as "failed" within a minute and nothing said that GPT was out until that time
 * (a live run, 2026-12-08). A time that cannot be read leaves the limit without one.
 */
export function codexUsageLimit(failure: string): { resetsAt?: number } | undefined {
  if (!/\bhit your usage limit\b|\busage limit (?:is |was |has been )?reached\b/i.test(failure)) return undefined
  const m = /\btry again at ([A-Z][a-z]{2,8}) (\d{1,2})(?:st|nd|rd|th)?,? (\d{4}),? (\d{1,2}):(\d{2}) ?([AP]M)?/i.exec(failure)
  if (!m) return {}
  const at = Date.parse(`${m[1]} ${m[2]}, ${m[3]} ${m[4]}:${m[5]}${m[6] ? ` ${m[6].toUpperCase()}` : ""}`)
  return Number.isFinite(at) ? { resetsAt: at } : {}
}

/** What a line of Codex's own log says about a wait (a retry, a reconnect, a limit of the service), in its words
 *  and without the clock and the labels around them; nothing for a line about anything else. */
export function codexWaitReason(line: string): string | undefined {
  const plain = line.replace(/\x1b\[[0-9;]*m/g, "").trim()
  if (!/retry|reconnect|disconnect|rate.?limit|overloaded|too many requests|\b429\b|usage limit|waiting/i.test(plain)) return undefined
  const said = plain.replace(/^\S*\d{4}-\d\d-\d\dT\S+\s+/, "").replace(/^(WARN|ERROR|INFO)\s+/, "").replace(/^[\w:]+:\s+/, "").replace(/\s+turn_id=\S+/, "").replace(/\s+/g, " ")
  return said.slice(0, 300) || undefined
}

/** A wait that Codex logged, in plain words for the person, with how long it is and whether the service said
 *  "too many requests" (HTTP 429): that one comes from how many calls run at once on the one subscription. */
export function codexWait(why: string): { text: string; seconds?: number; tooMany: boolean } {
  const tooMany = /\b429\b|too many requests/i.test(why)
  const time = /\bin (\d+(?:\.\d+)?)(ms|s)\b/.exec(why), tries = /\((\d+)\/(\d+)\b/.exec(why)
  const seconds = time ? Math.round(Number(time[1]) / (time[2] === "ms" ? 1000 : 1)) : undefined
  const cause = tooMany ? "its service answered that there are too many requests at once (429)" : /disconnect|connection|reconnect/i.test(why) ? "the connection to its service dropped" : why.slice(0, 200)
  return { text: `Codex waits${seconds !== undefined ? ` ${seconds} s` : ""} and asks again${tries ? ` (try ${tries[1]} of ${tries[2]})` : ""}: ${cause}.`, ...(seconds !== undefined ? { seconds } : {}), tooMany }
}

/** What one conversation keeps from call to call: its thread in Codex, the tokens counted so far, what was said once. */
interface CodexRoute { thread: CodexThread; inputTokens: number; outputTokens: number; cachedTokens: number; saidOtherWay?: boolean; plan?: CodexPlan }

/** Codex's server, one for every conversation: started when the first of them calls, and again after it ended. */
let serving: Promise<{ server: CodexServer; dir: string; models: CatalogEntry[] }> | undefined
/** A start that failed is not tried again with every call: the calls go the other way meanwhile. */
let notServing: { error: CodexServerGone; at: number } | undefined
export const CODEX_SERVER_AGAIN_MS = 5 * 60_000
function codexServing() {
  const before = serving
  const next = (async () => {
    const now = await before?.catch(() => undefined)
    if (now && !now.server.gone) return now
    if (notServing && Date.now() - notServing.at < CODEX_SERVER_AGAIN_MS) throw notServing.error
    try {
      const cli = localClientPath("codex")
      if (!cli || await version(cli) !== verifiedCodex) throw new CodexServerGone(`This model route requires ${verifiedCodex}.`)
      const models = await catalog(cli)
      const started = { ...await startCodexServer(cli, models), models }
      notServing = undefined
      return started
    } catch (e) {
      const error = e instanceof CodexServerGone ? e : new CodexServerGone(`Codex's server mode could not be started: ${e instanceof Error ? e.message : String(e)}`)
      notServing = { error, at: Date.now() }
      throw error
    }
  })()
  serving = next
  return next
}

/** One reply from Codex. A call that ended with no reply and no reason is asked once more: nothing says it would
 *  fail again, and the turn of an agent, with all it had done in it, ends with a call that fails. */
async function complete(request: CompletionRequest, wanted: Effort, route?: CodexRoute) {
  const once = async () => {
    if (route && !request.summary) {
      try { return await callInThread(route, request, wanted) }
      catch (err) {
        if (!(err instanceof CodexServerGone) || request.signal.aborted) throw err
        // The server mode is one way to reach the same model. Without it the call is made as it was before threads.
        if (!route.saidOtherWay) request.emit({ type: "notice", level: "info", text: `${err.message.replace(/\.$/, "")}. Rogue Scientist starts Codex for each reply instead and sends it the whole conversation, which its service counts in full each time.` })
        route.saidOtherWay = true
      }
    }
    return await call(request, wanted)
  }
  try { return await once() }
  catch (err) {
    const why = err instanceof Error ? err.message : String(err)
    if (!why.includes(CODEX_NO_REASON) || request.signal.aborted) throw err
    request.emit({ type: "notice", level: "info", text: `${why.replace(/^Codex model call failed: /, "").replace(/\.$/, "")}. Rogue Scientist asks it once more.` })
    return await once()
  }
}

/** One reply from Codex in the thread of its conversation: see codex-thread.ts. */
async function callInThread(route: CodexRoute, request: CompletionRequest, wanted: Effort) {
  const { thread } = route
  const { models } = await codexServing()
  const entry = models.find(m => m.slug === request.model)
  if (!entry) throw new Error("Choose a model from the installed Codex catalog.")
  const effort = codexEffort(entry, wanted)
  const n = (v: number) => v.toLocaleString("en-US")
  // A conversation that has outgrown what Codex takes in one message is cut to fit: a new thread begins with the
  // whole of it. And one that fills what the model takes at once is cut before Codex shortens the thread itself.
  const fit = fitHistory(request, Math.floor(CODEX_MAX_INPUT * 0.95))
  if (fit) request.emit({ type: "notice", level: "info", text: fitNotice("Codex", CODEX_MAX_INPUT, fit) })
  // not where a summary was just put in place of its oldest part (openai.ts): that made the room already
  else if (thread.crowded && !request.summarised) {
    const { tokens, window } = thread.crowded
    const cut = fitHistory(request, encodeInput(request).length - 1)
    if (cut) request.emit({ type: "notice", level: "info", text: fitNotice("Codex", CODEX_MAX_INPUT, cut, tokens && window ? `This conversation had grown to ${n(tokens)} tokens, and the model takes ${n(window)} at once.` : "Codex shortened its own copy of this conversation, which had grown to what the model takes at once.") })
  }
  thread.crowded = undefined
  let last = ""
  const waits = (message: string) => {
    const why = codexWaitReason(message) ?? message.replace(/\s+/g, " ").slice(0, 300)
    if (!why || why === last) return
    last = why
    const wait = codexWait(why)
    request.emit({ type: "notice", level: "info", text: wait.text, wait: { ...(wait.seconds !== undefined ? { seconds: wait.seconds } : {}), tooMany: wait.tooMany } })
  }
  let turn
  try { turn = await thread.turn(request, { effort, schema: replySchema(request.tools), waits }) }
  catch (error) {
    if (!(error instanceof CodexTurnFailed) || request.signal.aborted) throw error
    const failure = error.message.slice(0, 350)
    const limit = codexUsageLimit(failure) ?? (error.kind === "usageLimitExceeded" ? {} : undefined)
    if (limit) throw new LimitReached(`Codex said its usage limit is reached: ${failure}`, limit.resetsAt)
    throw new Error(`Codex model call failed: ${failure}`)
  }
  request.signal.throwIfAborted()
  const other = [...new Set(turn.other)]
  const off = [!turn.texts.length ? "no reply" : "", other.length ? `it used ${other.join(", ")}` : ""].filter(Boolean)
  if (off.length) { thread.leave(); throw new Error(`Unexpected native activity during a Codex model call: ${off.join(", ")}.`) }
  const tokens = turn.tokens
  if (turn.plan) route.plan = turn.plan
  if (tokens) {
    route.inputTokens += tokens.inputTokens; route.outputTokens += tokens.outputTokens; route.cachedTokens += tokens.cachedInputTokens
    request.emit({ type: "usage", usage: { inputTokens: route.inputTokens, outputTokens: route.outputTokens, cachedTokens: route.cachedTokens, contextTokens: tokens.inputTokens + tokens.outputTokens, ...(turn.window ? { contextWindow: turn.window } : {}) } })
  }
  const thought = tokens?.reasoningOutputTokens ?? 0
  const plan = route.plan?.usedPercent !== undefined ? `. ${route.plan.usedPercent}% of the ChatGPT plan's allowance${route.plan.windowMinutes ? ` of ${Math.round(route.plan.windowMinutes / 1440)} days` : ""} is used` : ""
  request.emit({ type: "raw", direction: "in", data: `Codex CLI: ${entry.slug}, ${effort ?? "its own"} reasoning effort, ${thought} reasoning tokens, one model reply, no native tool events. ${turn.whole ? `The whole conversation was sent${turn.began ? ` (a new thread: ${turn.began})` : ""}` : "Only what was new was sent"}${tokens ? `: ${n(tokens.inputTokens)} input tokens, ${n(tokens.cachedInputTokens)} of them read from cache` : ""}${plan}` })
  // read after the count is said: a reply that cannot be read was paid for like any other
  const reply = codexReplyOf(turn.texts, request.tools)
  if (turn.texts.length > 1) request.emit({ type: "raw", direction: "in", data: `Codex CLI: ${turn.texts.length} messages in one reply; taken: ${reply.calls.length ? "the first that asks for a tool" : "the last"}. They began: ${turn.texts.map(text => JSON.stringify(text.slice(0, 120))).join(" | ")}` })
  if (thought) request.emit({ type: "reasoning", id: request.id + "-r", text: `Reasoned for ${thought.toLocaleString("en-US")} tokens at ${effort ?? "its own"} effort\nThis model does not give the text of its reasoning, only how much of it there was.` })
  if (reply.text) request.emit({ type: "text", id: request.id, text: reply.text })
  return reply
}

async function call(request: CompletionRequest, wanted: Effort) {
  const cli = localClientPath("codex")
  if (!cli || await version(cli) !== verifiedCodex) throw new Error(`This model route requires ${verifiedCodex}.`)
  const entry = (await catalog(cli)).find(m => m.slug === request.model)
  if (!entry) throw new Error("Choose a model from the installed Codex catalog.")
  const dir = await mkdtemp(join(tmpdir(), "roguescientist-codex-model-"))
  try {
    const effort = codexEffort(entry, wanted)
    const args = await codexModelArgs(dir, entry, request.tools, effort)
    request.signal.throwIfAborted()
    // a conversation that has outgrown what Codex takes is cut to fit before it is sent, with some room to spare
    const fit = fitHistory(request, Math.floor(CODEX_MAX_INPUT * 0.95))
    if (fit) request.emit({ type: "notice", level: "info", text: fitNotice("Codex", CODEX_MAX_INPUT, fit) })
    // Codex is asked to say its warnings (RUST_LOG): when the service tells it to wait, or the connection drops, it
    // waits without a word on the other channel, and a call of a few tokens took seven minutes with nothing to
    // show for it (a live run, 2026-12-07). What it says of a wait is shown as it comes.
    const proc = Bun.spawn([cli, ...args], { cwd: dir, env: { ...clientEnv(), RUST_LOG: "error,codex_core=warn,codex_api=warn,codex_client=warn" }, stdin: new Blob([encodeInput(request)]), stdout: "pipe", stderr: "pipe" })
    const stop = () => proc.kill("SIGKILL")
    request.signal.addEventListener("abort", stop, { once: true })
    let logged = ""
    const warned = (async () => {
      let rest = "", last = ""
      const decoder = new TextDecoder()
      const take = (line: string) => {
        const plain = line.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").trim()
        if (plain) logged = plain
        const why = codexWaitReason(line)
        if (!why || why === last) return
        last = why
        const wait = codexWait(why)
        request.emit({ type: "notice", level: "info", text: wait.text, wait: { ...(wait.seconds !== undefined ? { seconds: wait.seconds } : {}), tooMany: wait.tooMany } })
      }
      try {
        for await (const chunk of proc.stderr as unknown as AsyncIterable<Uint8Array>) {
          rest += decoder.decode(chunk, { stream: true })
          const lines = rest.split("\n")
          rest = lines.pop() ?? ""
          for (const line of lines) take(line)
        }
        take(rest)
      } catch { /* what Codex says beside its reply is never what fails a call */ }
    })()
    try {
      // Read line by line, as they come: while Codex reconnects it says so in a line of its own, and a call can stay
      // in that for minutes. Said at once, a long quiet stretch has its reason on the screen (a live run, 2026-12-07).
      const events: any[] = []
      let rest = ""
      const take = (line: string) => {
        if (!line.trim()) return
        let event: any
        try { event = JSON.parse(line) } catch { return }
        events.push(event)
        if (event.type === "error" && typeof event.message === "string") request.emit({ type: "notice", level: "info", text: `Codex: ${event.message.slice(0, 300)}` })
      }
      const decoder = new TextDecoder()
      for await (const chunk of proc.stdout as unknown as AsyncIterable<Uint8Array>) {
        rest += decoder.decode(chunk, { stream: true })
        const lines = rest.split("\n")
        rest = lines.pop() ?? ""
        for (const line of lines) take(line)
      }
      take(rest + decoder.decode())
      const code = await proc.exited
      await warned
      request.signal.throwIfAborted()
      const failure = codexCallFailure(code, events, logged)
      const limit = failure ? codexUsageLimit(failure) : undefined
      if (limit) throw new LimitReached(`Codex said its usage limit is reached: ${failure}`, limit.resetsAt)
      if (failure) throw new Error(`Codex model call failed: ${failure}`)
      const items = events.filter(e => e.type === "item.completed")
      const answers = items.filter(e => e.item?.type === "agent_message")
      // which of the checks failed is said with the error: without it a sub agent that failed in seconds left
      // nothing to go on (a live run, 2026-12-07)
      const turns = events.filter(e => e.type === "turn.completed").length
      const other = [...new Set(items.map(e => String(e.item?.type)).filter(kind => !["agent_message", "reasoning"].includes(kind)))]
      // A lighter model may say a line before its reply: words only, and the reply held to the schema is the last
      // message. That is no activity of its own. No reply at all, a second turn, or anything that is not words, is.
      const off = [turns !== 1 ? `${turns} turns completed` : "", !answers.length ? "no reply" : "", other.length ? `it used ${other.join(", ")}` : ""].filter(Boolean)
      if (off.length) throw new Error(`Unexpected native activity during a Codex model call: ${off.join(", ")}.`)
      // More than one message in the one turn: the model asked for a tool, was not given its result there (Rogue Scientist
      // runs the tools, after this call), and went on to a closing message that says it did nothing. What it asked
      // for is its reply; read from the last message, a sub agent ended after one command with "nothing was tested"
      // (a live run, 2026-12-07). So the first message that asks for a tool counts, and without one the last.
      const reply = codexReplyOf(answers.map(answer => String(answer.item.text ?? "")), request.tools)
      if (answers.length > 1) request.emit({ type: "raw", direction: "in", data: `Codex CLI: ${answers.length} messages in one reply; taken: ${reply.calls.length ? "the first that asks for a tool" : "the last"}. They began: ${answers.map(answer => JSON.stringify(String(answer.item.text).slice(0, 120))).join(" | ")}` })
      // Codex gives no text of what a model thought on this route, asked for or not (tried 2026-12-07): only how
      // much it thought. That is said, so that a reply that came without thought is told from one that came with it.
      const thought = Number(events.findLast(e => e.type === "turn.completed")?.usage?.reasoning_output_tokens) || 0
      request.emit({ type: "raw", direction: "in", data: `Codex CLI: ${entry.slug}, ${effort ?? "its own"} reasoning effort, ${thought} reasoning tokens, one model reply, no native tool events` })
      if (thought) request.emit({ type: "reasoning", id: request.id + "-r", text: `Reasoned for ${thought.toLocaleString("en-US")} tokens at ${effort ?? "its own"} effort\nThis model does not give the text of its reasoning, only how much of it there was.` })
      if (reply.text) request.emit({ type: "text", id: request.id, text: reply.text })
      return reply
    } finally {
      request.signal.removeEventListener("abort", stop)
      if (proc.exitCode === null) stop()
      await proc.exited
    }
  } finally { await rm(dir, { recursive: true, force: true }) }
}

export function codexModelProvider(maxRounds: number, wanted: Effort): Provider {
  const listModels = async () => {
    const cli = localClientPath("codex")
    return cli ? (await catalog(cli)).map((m, i) => ({ id: m.slug, label: m.display_name || m.slug, default: i === 0, effort: codexEffort(m, wanted) })) : []
  }
  return {
    id: "codex-cli", name: "GPT via Codex", kind: "model", category: "hosted",
    description: "Use the ChatGPT subscription signed into Codex. Rogue Scientist runs project tools.",
    capabilities: { resume: false, cancel: true, steer: true, permissions: true, models: true, switchModel: true, usage: true, cost: false, streaming: false },
    async availability() {
      const cli = localClientPath("codex")
      if (!cli || !await detectLocalLogin("openai")) return { installed: !!cli, auth: "missing", detail: "ChatGPT subscription unavailable", blocked: "Sign in through Codex" }
      if (await version(cli).catch(() => "") !== verifiedCodex) return { installed: true, auth: "ok", detail: "Codex version unverified", blocked: `Tool-disabled model calls require ${verifiedCodex}.` }
      return { installed: true, auth: "ok", detail: "Signed in through Codex" }
    },
    listModels,
    open: opts => {
      // ROGUESCIENTIST_CODEX_THREADS=off: Codex started for each reply with the whole conversation, as before 2026-12-09
      const route: CodexRoute | undefined = process.env.ROGUESCIENTIST_CODEX_THREADS === "off" ? undefined
        : { thread: new CodexThread(codexServing), inputTokens: 0, outputTokens: 0, cachedTokens: 0 }
      const session = new ModelSession(opts, { name: "GPT via Codex", base_url: "local-cli" }, maxRounds, "codex-cli", undefined, listModels, request => complete(request, opts.effort ?? wanted, route))
      // What Codex takes in one message is known, so a conversation near it gets its summary before it is sent;
      // the cutting in the call itself stays for what is still too large.
      session.takesAtOnce(Math.floor(CODEX_MAX_INPUT * 0.95))
      const close = session.close.bind(session)
      session.close = async () => { route?.thread.leave(); await close() }
      return session
    },
    async shutdown() {
      const current = serving
      serving = undefined
      if (!current) return
      const running = await current.catch(() => undefined)
      running?.server.stop()
    },
  }
}
