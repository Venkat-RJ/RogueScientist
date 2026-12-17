import { randomUUID } from "node:crypto"
import type { CompletionRequest, ModelReply } from "./openai"

export const protocol = [
  "You are the language model for Rogue Scientist. Rogue Scientist supplies the history and runs the tools.",
  "Return exactly one JSON object. To request one listed tool, return {\"tool\":\"name\",\"arguments\":{...}}.",
  "To answer the user, return {\"answer\":\"your answer\"}. Use previous tool results in the history. Never invent results.",
  "Only that JSON object is read. A tool call written any other way (as tags, or inside a sentence) is not run.",
].join("\n")

export class InvalidReplyFormat extends Error {
  /** `why`: what was wrong with it in words for the model that wrote it, where its next try is helped by knowing. */
  constructor(message: string, readonly why?: string) { super(message) }
}

type Tools = CompletionRequest["tools"]
/**
 * The arguments of a request, as an object. A model at times writes them as the text of that object, which is the
 * form a function call has on the wire ("arguments":"{\"command\":...}"). Claude did, twice in a row, ten minutes
 * and 24 steps into a research path, and the path was lost for it (2026-12-07). The text is read: what it holds
 * is as plain as the object itself, and only an object counts.
 *
 * And at times it writes the one argument itself where the object belongs ("arguments":"chmod +x work/run.sh; ..."):
 * the lead of a live run did, and the reply was asked for again (2026-12-15). Where the tool must be given exactly
 * one argument and that one is text, such text can only be that argument, and is read as it. Text that begins as
 * an object or a list and is none is a broken one, and stays refused.
 */
const argsOf = (value: unknown, tool?: Tools[number]): Record<string, unknown> | undefined => {
  let v = value
  if (typeof v === "string") {
    const text = v
    try { v = JSON.parse(text) } catch { try { v = JSON.parse(lineBreaksEscaped(text)) } catch { v = /^\s*[{[]/.test(text) ? undefined : text } }
    if (typeof v === "string") { const only = onlyText(tool); v = only && v.trim() ? { [only]: v } : undefined }
  }
  // Some Claude CLI replies wrap the whole object again in a single "arguments" field.
  // Decode before displaying the permission request. Never extract commands from prose.
  const fields = tool?.parameters?.properties
  if (fields && typeof fields === "object" && !Object.hasOwn(fields, "arguments") &&
      v && typeof v === "object" && Object.keys(v).length === 1 && "arguments" in v && typeof v.arguments === "string") {
    try { v = JSON.parse(v.arguments) } catch { return undefined }
  }
  return v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : undefined
}
/** The argument a tool must be given, where it must be given exactly one and that one is text. */
const onlyText = (tool?: Tools[number]): string | undefined => {
  const p = tool?.parameters as { required?: string[]; properties?: Record<string, { type?: string }> } | undefined
  return p?.required?.length === 1 && p.properties?.[p.required[0]!]?.type === "string" ? p.required[0] : undefined
}
/**
 * The text of an object in which a line break stands inside a string as itself. A command of several lines,
 * written as text by a model, arrives so: the break was escaped once and the text was unpacked once, and what is
 * left is no JSON. Claude sent a Python program of several lines this way and the reply was called unreadable
 * (a live run, 2026-12-07). Inside a string a line break can only mean itself, so it is read as one.
 */
function lineBreaksEscaped(text: string): string {
  let out = "", inside = false, escaped = false
  for (const ch of text) {
    if (inside && !escaped && ch < " ") { out += ch === "\n" ? "\\n" : ch === "\r" ? "\\r" : ch === "\t" ? "\\t" : "\\u" + ch.charCodeAt(0).toString(16).padStart(4, "0"); continue }
    out += ch
    if (escaped) escaped = false
    else if (inside && ch === "\\") escaped = true
    else if (ch === '"') inside = !inside
  }
  return out
}
/** A request for a tool that is offered, with its arguments as an object: the only thing that is ever run. */
const isRequest = (json: any, tools: Tools) => !!json && tools.some(t => t.name === json.tool && !!argsOf(json.arguments, t))
const toCall = (tools: Tools) => (json: any) => ({ id: "call_" + randomUUID(), type: "function" as const, function: { name: json.tool as string, arguments: JSON.stringify(argsOf(json.arguments, tools.find(t => t.name === json.tool))) } })

/**
 * The same protocol for a model whose reply is held to a schema by the program that runs it (structuredSchema): it
 * cannot answer in a form Rogue Scientist cannot read, which a model told to "return JSON" does now and then (prose before
 * the object, a call written as tags, two objects where one was asked for).
 */
export const structuredProtocol = [
  "You are the language model for Rogue Scientist. Rogue Scientist supplies the history and runs the tools.",
  "The tools in the input are Rogue Scientist's. You ask for them, Rogue Scientist runs them, and their results are in the history of your next turn: this turn ends with what you ask for.",
  "Ask through the structured output: put one entry in \"calls\" for each tool, {\"tool\":\"name\",\"arguments\":{...}}. Several entries are run in their order, so ask for all you need now at once.",
  "To answer the user, put your reply in \"answer\" and leave \"calls\" out. Use previous tool results in the history. Never invent results.",
  "The directory this process runs in is empty and is not the project. Paths and commands are as the tools describe them, relative to the project directory.",
].join("\n")

/** The form a reply is held to: requests for listed tools, each with the arguments that tool takes, or an answer. */
export function structuredSchema(tools: Tools) {
  // With no tools (a conversation that only thinks) there is nothing to call, and a list of no alternatives is not
  // a schema: Claude's command ended on it before it asked the model, and the fresh mind on Claude brought nothing
  // (a live run, 2026-12-09).
  if (!tools.length) return { type: "object", properties: { answer: { type: "string", description: "Your reply to the user." } }, required: ["answer"] }
  return {
    type: "object",
    properties: {
      calls: {
        type: "array", description: "The tools to run now, in this order. Leave out when you answer.",
        items: { anyOf: tools.map(t => ({ type: "object", properties: { tool: { type: "string", enum: [t.name] }, arguments: t.parameters ?? { type: "object" } }, required: ["tool", "arguments"] })) },
      },
      answer: { type: "string", description: "Your reply to the user, when no tool is needed now." },
    },
  }
}

/** A reply that came in that form. The list of tools is checked here again: what is run never rests on the other program alone. */
export function decodeStructured(value: unknown, tools: Tools, provider: string): ModelReply {
  const v = value as { calls?: unknown; answer?: unknown } | null
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new InvalidReplyFormat(`${provider} returned a reply that is not in the form asked for.${began(JSON.stringify(value) ?? "")}`)
  const asked: unknown[] = Array.isArray(v.calls) ? v.calls : []
  const text = typeof v.answer === "string" ? v.answer.trim() : ""
  const bad = asked.find(c => !isRequest(c, tools))
  if (bad !== undefined) throw new InvalidReplyFormat(`${provider} asked for a tool that is not offered, or without its arguments.${began(JSON.stringify(bad) ?? "")}`)
  if (!asked.length && !text) throw new InvalidReplyFormat(`${provider} returned neither a request for a tool nor an answer.`)
  // A request written as tags inside the answer is run by nobody: the lead of a live run gave its brief and after it
  // such a request, which stood in the conversation as markup while its turn ended with nothing run (2026-12-15).
  // As in a reply of plain text (decodeReply), it is not taken out of the words and run: the reply is asked for again.
  const written = asked.length ? undefined : askedAsText(text, tools)
  if (written) throw new InvalidReplyFormat(`${provider} wrote a request for the tool ${written} as text inside its answer, where nothing runs it.${began(text.slice(text.search(MARKUP)))}`,
    `It held a request for the tool ${written} written as text inside "answer", where nothing runs it. A tool is asked for in "calls", and words for the person may stand in "answer" beside it.`)
  return { text, calls: asked.map(toCall(tools)) }
}

/**
 * The JSON objects a reply is made of, when it is made of nothing else: objects one after another, with only blank
 * space and the marks of a code fence between them. Claude at times sends its one tool request twice in a reply
 * (the object, a stray fence, the same object again), which is still a reply of standalone requests and not an
 * action quoted inside prose. Anything else between the objects and the reply is not read this way.
 */
function objectsOf(text: string): unknown[] | undefined {
  const out: unknown[] = []
  let i = 0
  while (i < text.length) {
    if (/\s/.test(text[i]!)) { i++; continue }
    // a fence is skipped only where it stands between objects: one inside a string (the content of a file to write)
    // is part of that string and is left as it is
    if (text.startsWith("```", i)) { i += text.startsWith("```json", i) ? 7 : 3; continue }
    if (text[i] !== "{") return undefined
    let depth = 0, quoted = false, end = -1
    for (let j = i; j < text.length; j++) {
      const ch = text[j]!
      if (quoted) { if (ch === "\\") j++; else if (ch === '"') quoted = false; continue }
      if (ch === '"') quoted = true
      else if (ch === "{") depth++
      else if (ch === "}" && --depth === 0) { end = j; break }
    }
    if (end < 0) return undefined
    try { out.push(JSON.parse(text.slice(i, end + 1))) } catch { return undefined }
    i = end + 1
  }
  return out.length ? out : undefined
}

/**
 * A model whose own tools are switched off at times still writes a request the way it would call them: an "invoke"
 * tag with the tool's name and a "parameter" tag for each argument. Shown as an answer, that ended a turn at the
 * work with a line of markup and nothing done (a live run, 2026-12-07). When the whole reply is such requests and
 * nothing else, they are read as the requests they are, and pass the same list of tools as any other. A value is
 * text unless the tool says that argument is something else.
 */
export const MARKUP = /<(?:antml:)?invoke\s+name="/
/**
 * The tool an answer asks for as text: a line outside any code fence that begins such a tag with the name of a
 * listed tool. An answer that quotes one (in a fence, in the middle of a sentence, or of a tool that is not offered)
 * is an answer.
 */
export function askedAsText(text: string, tools: CompletionRequest["tools"]): string | undefined {
  let fenced = false
  for (const line of text.split("\n")) {
    if (/^\s*```/.test(line)) { fenced = !fenced; continue }
    if (fenced) continue
    const m = /^\s*<(?:antml:)?invoke\s+name="([^"]+)"/.exec(line)
    if (m && tools.some(t => t.name === m[1])) return m[1]
  }
  return undefined
}
function invokesOf(value: string, tools: CompletionRequest["tools"]): unknown[] | undefined {
  let rest = value.trim().replace(/^<(?:antml:)?function_calls>\s*/, "").replace(/\s*<\/(?:antml:)?function_calls>$/, "")
  const out: unknown[] = []
  while (rest.trim()) {
    const m = /^\s*<(?:antml:)?invoke\s+name="([^"]+)"\s*>([\s\S]*?)<\/(?:antml:)?invoke>/.exec(rest)
    if (!m) return undefined
    const kinds = (tools.find(t => t.name === m[1])?.parameters as { properties?: Record<string, { type?: string }> } | undefined)?.properties ?? {}
    const args: Record<string, unknown> = {}
    let inner = m[2]!
    while (inner.trim()) {
      const p = /^\s*<(?:antml:)?parameter\s+name="([^"]+)"\s*>([\s\S]*?)<\/(?:antml:)?parameter>/.exec(inner)
      if (!p) return undefined
      let v: unknown = p[2]!
      if (kinds[p[1]!]?.type && kinds[p[1]!]!.type !== "string") { try { v = JSON.parse(p[2]!.trim()) } catch { /* it stays text, and the tool says what is wrong with it */ } }
      args[p[1]!] = v
      inner = inner.slice(p[0].length)
    }
    out.push({ tool: m[1], arguments: args })
    rest = rest.slice(m[0].length)
  }
  return out.length ? out : undefined
}

/**
 * Whether a reply in words is an answer to show as it is, and no attempt at the form of a request: an object or a
 * list, a fence of JSON or of nothing, the keys of the form, or the markup of a tool call. Those go through
 * decodeReply and the list of tools; nothing is ever taken out of prose.
 *
 * Until 2026-12-15 any reply that began with a backtick counted as such an attempt. A brief is handed over as a
 * fence named roguescientist at the start of a reply, so the reply that held a run's brief was refused as "an
 * invalid Rogue Scientist reply", the model went on without giving it again, and the run had no brief, no survey,
 * no views and no goal (a live run of that day). A fence with another name, or a word in backticks, is words.
 */
export const plainWords = (answer: string): boolean => !!answer && !/^(?:[{[]|```(?:json)?[ \t]*(?:\n|$))/.test(answer) && !/"(?:tool|arguments|answer)"\s*:/.test(answer) && !MARKUP.test(answer)

/** The start of a reply that could not be read, so a failed turn says what came instead of only that it failed. */
export const began = (value: string) => ` It began: ${JSON.stringify(value.trim().slice(0, 160))}`

export function decodeReply(value: string, tools: CompletionRequest["tools"], provider: string): ModelReply {
  const match = /^\s*```(?:json)?\s*\n([\s\S]*?)\n```\s*$/.exec(value)
  const request = (json: any) => isRequest(json, tools), call = toCall(tools)
  let json: any
  let parsed = false
  try { json = JSON.parse(match?.[1] ?? value); parsed = true } catch { /* fall through to markup / multi-object check */ }
  if (!parsed) {
    if (MARKUP.test(value)) {
      const parts: any[] | undefined = /^\s*<(?:antml:)?(?:function_calls|invoke)\b/.test(value) ? invokesOf(value, tools) : undefined
      if (!parts?.every(request)) throw new InvalidReplyFormat(`${provider} wrote a tool call that is not a standalone request for a listed tool.${began(value)}`)
      return { text: "", calls: parts.map(call) }
    }
    // the same request said more than once is one request
    const seen = new Map((objectsOf(value) ?? []).map(o => [JSON.stringify(o), o]))
    const parts: any[] = [...seen.values()]
    if (!parts.length) throw new InvalidReplyFormat(`${provider} returned an invalid Rogue Scientist reply.${began(value)}`)
    // Requests that differ are several requests, as a model asks for when it wants to read three files at once.
    // Each is a standalone object and passes the same list of tools; nothing is taken out of prose and nothing is
    // chosen between. A reply that mixes an answer with requests stays unreadable. (A live run, 2026-12-07: a
    // model brought in to take a turn at the work failed twice on its second reply.)
    if (parts.length > 1) {
      if (!parts.every(request)) throw new InvalidReplyFormat(`${provider} returned an invalid Rogue Scientist reply: ${parts.length} objects that are not all requests for a tool.${began(value)}`)
      return { text: "", calls: parts.map(call) }
    }
    json = parts[0]
  }
  if (json && typeof json.answer === "string" && !("tool" in json)) return { text: json.answer, calls: [] }
  if (!request(json)) throw new Error(`${provider} requested an unavailable or invalid Rogue Scientist action.`)
  return { text: "", calls: [call(json)] }
}

/** How much of an older output or request stays when the rest is cut (fitHistory). */
const FIT_KEEP = 300
/** The ids of Rogue Scientist Compute jobs named in a text, each once, in the order they come. */
const jobIds = (text: string) => [...new Set(text.match(/\bjob-[0-9a-f]{16}\b/g) ?? [])]
/**
 * Makes a conversation fit what a model takes at once (`max` characters of the input Rogue Scientist hands over), and says
 * what it cut, or nothing when it fitted already. An agent kept at a goal sends its whole conversation with every
 * call: after 83 minutes that was 1,051,892 characters, Codex takes 1,048,576, two turns failed on it and the goal
 * ended (a live run, 2026-12-08). Cut, oldest first and only as far as needed: the outputs of commands the model
 * has read, then what it wrote into its own older requests (a file's text), then the oldest messages themselves.
 * What the person and the model said stays whole as long as it can, and the task that began it always.
 *
 * The messages are the conversation's own and are changed where they stand: what was cut stays cut, so the next
 * call is not cut anew and the beginning of what the service is sent stays the same from call to call. It is cut
 * to well under the limit (`to`) for the same reason. What the person sees in Rogue Scientist is another record and is not
 * touched.
 */
export function fitHistory(request: Pick<CompletionRequest, "tools" | "messages">, max: number, to = Math.floor(max * 0.7)): { before: number; after: number; outputs: number; requests: number; removed: number } | undefined {
  const before = encodeInput(request).length
  if (before <= max) return undefined
  const { messages } = request
  const written = (text: string) => JSON.stringify(text).length
  let size = before, outputs = 0, requests = 0, removed = 0
  // what came after the model's last reply it has not read yet: that is never cut
  const read = messages.findLastIndex(m => m.role === "assistant")
  for (let i = 0; i < read && size > to; i++) {
    const m = messages[i]!
    if (m.role !== "tool" || typeof m.content !== "string" || m.content.length <= FIT_KEEP * 3 || m.content.includes("[Rogue Scientist cut ")) continue
    // The end of an output is kept with its beginning: that is where a command says how it ended, and why it failed.
    // And the jobs named in the middle are named still: an agent whose older outputs were cut no longer knew the ids
    // of the jobs it had started, and started them again.
    const middle = m.content.slice(FIT_KEEP, -FIT_KEEP), jobs = jobIds(middle)
    const next = `${m.content.slice(0, FIT_KEEP)}\n[Rogue Scientist cut ${middle.length.toLocaleString("en-US")} characters of this older output here, so that the conversation fits what the model takes at once. Run the command again if you need it.${jobs.length ? ` Jobs named in what was cut: ${jobs.join(", ")}.` : ""}]\n${m.content.slice(-FIT_KEEP)}`
    size -= written(m.content) - written(next)
    m.content = next; outputs++
  }
  for (let i = 0; i < read && size > to; i++) {
    for (const call of messages[i]!.tool_calls ?? []) {
      const args = call?.function?.arguments
      if (typeof args !== "string" || args.length <= FIT_KEEP * 2 || args.includes("cut_by_roguescientist")) continue
      const next = JSON.stringify({ cut_by_roguescientist: `${(args.length - FIT_KEEP).toLocaleString("en-US")} characters of this older request were cut so that the conversation fits what the model takes at once. It began: ${args.slice(0, FIT_KEEP)}` })
      size -= written(args) - written(next)
      call.function.arguments = next; requests++
    }
  }
  if (size > to) {
    // the oldest messages themselves, after the instructions and the task that began the conversation
    const first = messages.findIndex(m => m.role === "user")
    const from = first < 0 ? messages.findIndex(m => m.role !== "system") : first + 1
    const sizeOf = (m: (typeof messages)[number]) => JSON.stringify({ role: m.role, content: m.content, tool_call_id: m.tool_call_id, tool_calls: m.tool_calls }).length + 1
    const jobs = new Set<string>()
    // First what the model asked for and what came back, a request together with its results, so that no result is
    // left without its request. What was said to the model (the person's words, and what Rogue Scientist and the sub agents
    // told it) stays where it is while that is enough: a constraint the person gave an hour ago still holds. Only
    // when it is not enough do the oldest of those go too, as before.
    for (const spoken of [false, true]) {
      let i = from
      while (i >= 0 && i < read - removed && messages.length > i + 1 && size > to) {
        const m = messages[i]!
        if (!spoken && (m.role === "user" || m.role === "system")) { i++; continue }
        let end = i + 1
        while (end < read - removed && messages[end]!.role === "tool") end++
        for (const gone of messages.slice(i, end)) { size -= sizeOf(gone); for (const id of jobIds(JSON.stringify(gone))) jobs.add(id) }
        messages.splice(i, end - i); removed += end - i
      }
    }
    if (removed) messages.splice(from, 0, { role: "system", content: `[Rogue Scientist removed the ${removed.toLocaleString("en-US")} oldest messages of this conversation here, so that it fits what the model takes at once. What they led to is in the project's files and in the messages that follow.${jobs.size ? ` Jobs named in them: ${[...jobs].join(", ")}.` : ""}]` })
  }
  return { before, after: encodeInput(request).length, outputs, requests, removed }
}

/** What the person is told when a conversation was cut to fit (fitHistory): once each time, in plain words. */
export function fitNotice(name: string, max: number, fit: NonNullable<ReturnType<typeof fitHistory>>, grown?: string): string {
  const n = (v: number) => v.toLocaleString("en-US")
  const what = [fit.outputs ? `shortened ${n(fit.outputs)} of its oldest command outputs` : "", fit.requests ? `shortened ${n(fit.requests)} of the model's own older requests` : "", fit.removed ? `left out its ${n(fit.removed)} oldest messages` : ""].filter(Boolean)
  return `${grown ?? `This conversation had grown to ${n(fit.before)} characters, and ${name} takes ${n(max)} at once.`} In what the model is sent, Rogue Scientist ${what.join(", and ") || "could cut nothing"} (now ${n(fit.after)} characters). The conversation shown here is unchanged.`
}

export function encodeInput({ tools, messages }: Pick<CompletionRequest, "tools" | "messages">) {
  return JSON.stringify({ tools: tools.map(t => ({ name: t.name, description: t.description, parameters: t.parameters })),
    history: messages.map(({ role, content, tool_call_id, tool_calls }) => ({ role, content, tool_call_id, tool_calls })) })
}
