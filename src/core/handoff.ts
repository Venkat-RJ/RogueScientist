/**
 * What Rogue Scientist and the agents write to each other: an agent's request for sub agents
 * (<roguescientist-delegate>), the task a sub agent is handed and the report that carries results back, read again
 * from the text that was sent, and how each reads in a conversation. The hour of a research path is here too.
 */
import { keptFor } from "./kept"
import { EFFORTS, type Effort, type Item } from "./types"

export interface HelperAsk {
  agent: string; model?: string; task: string
  /** The research path this helper works on, by the short name the asking agent gave it. */
  path?: string
  /** How long the asking agent gives it. Rogue Scientist ends it then. */
  minutes?: number
  /** The compute the asking agent allots to the path, as it wrote it: "local:6 kaggle" (src/compute/share.ts). */
  compute?: string
  /** The reasoning effort the asking agent wants this one run at, where its agent takes one. */
  effort?: Effort
  /** The direction a mind from outside named that this path takes up, as the asking agent wrote it (board/directions.ts). */
  from?: string
}
/** Said to a path whose turn ended at the number of tool calls of one turn while its time is not over. */
/**
 * The time every research path has (ROGUESCIENTIST_PATH_MINUTES): Rogue Scientist ends it then, and the one that leads may give it
 * less and never more. Until 2026-12-09 a path had no time unless the one that leads named one, and was sent on
 * with "take your next idea" after every report: in a live run of 12 hours 48 paths were started, the one that led
 * ended 7 of them, none could end itself, and the rest worked until a restart of Rogue Scientist cut them. One wrote 6,378
 * rows without a full score among them, one read 100 million tokens for no gain. The person decided, of that run,
 * that a path is to be ended, and that every sub agent has a budget so that none is stuck in a loop for ever: one
 * hour at most for each, and the lead can end it before that.
 */
export const PATH_MINUTES = Number(process.env.ROGUESCIENTIST_PATH_MINUTES) || 60
/**
 * What begins a turn of the one that leads while its research paths are at work, said in one place. It was said in
 * four places in three ways, and one of them (besideText, src/board/keep.ts) said that every report of a path begins a
 * turn, which it has not done since 2026-12-09 (src/collab/reports.ts): a review of the research loop, 2026-12-15.
 */
export const TURN_BEGINS = "a path ends, fails or asks for compute, the best score makes a real gain, or it has hardly moved for long"
/** The minutes a path has, from those its request named: its budget where none was named or more was asked for. */
export const pathMinutes = (asked: number) => (asked > 0 && asked < PATH_MINUTES ? asked : PATH_MINUTES)
/**
 * A path's name as it is kept: what a person can read in a title and a program can put in a row, at most 24
 * letters. A longer name keeps its beginning and ends in four letters worked out from the whole of it, so that two
 * names stay two. Cut at 24 letters, "gradient-boosted-trees-with-folds" and "gradient-boosted-trees-with-groups"
 * were one name: one path's rows were counted for both, and both were given the same folder to work in (an outside
 * review, 2026-12-15). The same name gives the same letters every time, so a name the one that leads uses again
 * is the same path's line of work, as before.
 */
export const pathName = (text: string | undefined) => {
  const clean = text?.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "")
  if (!clean) return undefined
  if (clean.length <= 24) return clean
  let h = 0x811c9dc5
  for (let i = 0; i < clean.length; i++) { h ^= clean.charCodeAt(i); h = Math.imul(h, 0x01000193) }
  return `${clean.slice(0, 19).replace(/-+$/, "")}-${(h >>> 0).toString(36).padStart(4, "0").slice(-4)}`
}
/** How much of a task the asking conversation shows, and how much of a reply its results message shows. */
export const ASK_SHOWN = 240, REPLY_SHOWN = 200, TASK_LABEL = 72
export function parseDelegates(text: string): HelperAsk[] {
  // Ignore example tags quoted inside fenced code blocks or inline code spans.
  const outsideCode = text.replace(/```[\s\S]*?(?:```|$)/g, "").replace(/`[^`\n]*`/g, "")
  const out: HelperAsk[] = []
  for (const m of outsideCode.matchAll(/<roguescientist-delegate\s+([^>]*)>([\s\S]*?)<\/roguescientist-delegate>/g)) {
    const agent = /agent="([^"]+)"/.exec(m[1]!)?.[1]?.trim(), model = /model="([^"]+)"/.exec(m[1]!)?.[1]?.trim()
    const path = pathName(/path="([^"]+)"/.exec(m[1]!)?.[1]), minutes = Number(/minutes="([^"]+)"/.exec(m[1]!)?.[1])
    const compute = /compute="([^"]*)"/.exec(m[1]!)?.[1]?.trim()
    const effort = EFFORTS.find(level => level === /effort="([^"]*)"/.exec(m[1]!)?.[1]?.trim().toLowerCase())
    const from = /from="([^"]*)"/.exec(m[1]!)?.[1]?.trim()
    const task = m[2]!.trim()
    if (agent && task) out.push({ agent, model: model || undefined, task, ...(path ? { path, minutes: pathMinutes(minutes) } : minutes > 0 && minutes <= 24 * 60 ? { minutes } : {}), ...(compute ? { compute } : {}), ...(effort ? { effort } : {}), ...(from ? { from } : {}) })
  }
  return out
}

/**
 * A task of one word, which a sub agent cannot work from: it sees nothing of the conversation that asked, so its task
 * is all it is told. A lead's first delegate_paths call gave four paths the task "TASK_PLACEHOLDER", and all four
 * started on it (a live run, 2026-12-16).
 */
export const oneWordTask = (task: string) => task.trim().split(/\s+/).filter(Boolean).length < 2

/** Validate and normalize structured delegate_paths tool input into HelperAsk[]. */
export function normalizeDelegateAsks(raw: unknown): { asks: HelperAsk[]; error?: string } {
  if (!Array.isArray(raw) || raw.length === 0) {
    return { asks: [], error: 'delegate_paths requires a non-empty "paths" array of { agent, task, ... } objects.' }
  }
  const asks: HelperAsk[] = []
  for (let i = 0; i < raw.length; i++) {
    const entry = raw[i]
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      return { asks: [], error: `paths[${i}] must be an object with "agent" and "task".` }
    }
    const o = entry as Record<string, unknown>
    const agent = typeof o.agent === "string" ? o.agent.trim() : ""
    const task = typeof o.task === "string" ? o.task.trim() : ""
    if (!agent) return { asks: [], error: `paths[${i}] is missing a non-empty "agent" provider ID.` }
    if (!task) return { asks: [], error: `paths[${i}] is missing a non-empty "task".` }
    if (oneWordTask(task)) return { asks: [], error: `paths[${i}] has the one word "${oneLine(task, 60)}" as its task. A sub agent sees nothing of this conversation: its task is all it is told. Nothing was requested.` }
    const model = typeof o.model === "string" && o.model.trim() ? o.model.trim() : undefined
    const path = typeof o.path === "string" ? pathName(o.path) : undefined
    const minutesRaw = typeof o.minutes === "number" ? o.minutes : typeof o.minutes === "string" ? Number(o.minutes) : NaN
    const compute = typeof o.compute === "string" && o.compute.trim() ? o.compute.trim() : undefined
    const effort = typeof o.effort === "string" ? EFFORTS.find(level => level === o.effort!.toString().trim().toLowerCase()) : undefined
    const from = typeof o.from === "string" && o.from.trim() ? o.from.trim() : undefined
    asks.push({
      agent,
      model,
      task,
      ...(path ? { path, minutes: pathMinutes(minutesRaw) } : minutesRaw > 0 && minutesRaw <= 24 * 60 ? { minutes: Math.round(minutesRaw) } : {}),
      ...(compute ? { compute } : {}),
      ...(effort ? { effort } : {}),
      ...(from ? { from } : {}),
    })
  }
  return { asks }
}

/** Validate and normalize a delegate_paths tool call ({ why, paths }). */
export function normalizeDelegateCall(raw: unknown): { asks: HelperAsk[]; why?: string; error?: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { asks: [], error: 'delegate_paths requires an object with "why" and "paths".' }
  }
  const o = raw as Record<string, unknown>
  const why = typeof o.why === "string" ? o.why.trim() : ""
  if (!why) {
    return { asks: [], error: 'delegate_paths requires a non-empty "why" explaining why this work goes to these sub agents and why these models and count fit.' }
  }
  const res = normalizeDelegateAsks(o.paths)
  return res.error ? { asks: [], error: res.error } : { asks: res.asks, why }
}

/** The plain-sentence reason on a delegate_paths tool call, if present. */
export function delegateWhy(item: Item): string | undefined {
  if (item.kind !== "tool" || item.tool !== "delegate_paths" || item.status !== "ok") return undefined
  const raw = (item.input as { why?: unknown } | undefined)?.why
  return typeof raw === "string" && raw.trim() ? raw.trim() : undefined
}

/** Extract HelperAsk[] from either a delegate_paths tool item or an assistant reply with <roguescientist-delegate> tags. */
export function itemDelegates(item: Item): HelperAsk[] {
  if (item.kind === "tool" && item.tool === "delegate_paths" && item.status === "ok") {
    return normalizeDelegateAsks((item.input as { paths?: unknown } | undefined)?.paths).asks
  }
  if (item.kind === "assistant" && !item.streaming && item.text.includes("<roguescientist-delegate")) {
    return parseDelegates(item.text)
  }
  return []
}

/** Collect all delegation requests across a turn's items (native delegate_paths tool calls and XML tags). */
export function delegatesInItems(items: readonly Item[]): { asks: HelperAsk[]; key?: string } {
  const asks: HelperAsk[] = []
  let key: string | undefined
  for (const item of items) {
    const found = itemDelegates(item)
    if (found.length) { asks.push(...found); key = item.id }
  }
  return { asks, key }
}

export const hasDelegates = (items: readonly Item[]): boolean => items.some(i => itemDelegates(i).length > 0)
export const oneLine = (text: string, max: number) => { const t = text.replace(/\s+/g, " ").trim(); return t.length > max ? t.slice(0, max - 1).trimEnd() + "…" : t }
/**
 * The beginning of a reply as one line of plain words: no headings, list marks or emphasis. Code and tables are
 * left out, since a row of a table cut off in the middle says nothing; a name with an underscore in it stays whole.
 * A link is its words without its address, and a line drawn across the reply is not part of what it says.
 */
export function excerpt(markdown: string, max: number): string {
  // a line drawn across the reply (a rule, or a heading with a rule beside it) is decoration, and a link reads as its words
  const lines = markdown.replace(/```[\s\S]*?(?:```|$)/g, " ").replace(/!?\[([^\]\n]*)\]\([^)\n]*\)/g, "$1").split("\n").filter(l => !/^\s*\|/.test(l) && !/^\s*[-─═*_]{3,}\s*$/.test(l) && !/[─═━]{5,}/.test(l))
  // the entries of a list were on lines of their own: a mark between them keeps them apart on one line
  const plain = lines.map(l => (/^\s*(?:[-*+]|\d+\.)\s+/.test(l) ? "\u0001" : "") + l.replace(/^\s*(?:#{1,6}|[-*+]|\d+\.|>)\s+/, "").replace(/[*`]/g, "").replace(/(^|[^\p{L}\p{N}_])_+|_+(?![\p{L}\p{N}_])/gu, "$1").trim())
    .filter(l => l.replace("\u0001", "")).join(" ").replace(/([.:;,]?) \u0001/g, (_m, end: string) => (end === ":" ? ": " : `${end} · `)).replace(/\u0001/g, "")
  return oneLine(plain, max)
}
/** A task as the asking conversation shows it: its beginning, and how much more there is. */
function askShown(task: string): string {
  const line = task.trim().replace(/\s+/g, " ")
  if (line.length <= ASK_SHOWN + 40) return line
  const head = line.slice(0, ASK_SHOWN), at = head.lastIndexOf(" ")
  const kept = (at > ASK_SHOWN * 0.6 ? head.slice(0, at) : head).trimEnd()
  const more = line.slice(kept.length).trim().split(" ").length
  return `${kept} … (${more} more words, the whole task is in that agent's conversation)`
}
export const BRIEF_OPENING = "You are helping another agent inside Rogue Scientist."
/**
 * How the report of a model that Rogue Scientist brought in by itself begins (Helpers.report), and why it was brought
 * in where the agent's claim was put to it (src/boot.ts). The keeper of a goal tells by them that the answer to a
 * check of a claim has begun a turn of the agent, which is when the agent has been given it (board/keep.ts).
 */
export const BROUGHT_IN = "Rogue Scientist brought in another model because "
export const SAID_FINISHED = "the agent said the work is finished"
export const SAID_CANNOT = "the agent said the goal cannot be reached"
const REPORT_OPENING = /^(?:The (?:agents? you asked for ha(?:s|ve)|helper selected by the user has) finished\.|Rogue Scientist brought in another model because )/
/**
 * How the messages Rogue Scientist itself carries between agents read in the transcript. A helper's pane shows its task
 * rather than the standing preamble around it; the asking pane shows one line per helper rather than every reply
 * in full, since each reply is already on screen in that helper's own pane. What was sent stays stored word for word.
 */
/** One helper's part of the message that carries the results back, as it was sent. */
export interface ReportRow { name: string; agent: string; status: "finished" | "stopped" | "failed"; error?: string; task: string; reply: string } 
/**
 * The results message taken apart again: who answered, how it ended, and its own words. Read from the text that was
 * sent, so a conversation opened again later shows what one in progress shows. Undefined for any other message.
 */
export function parseReport(text: string): { rows: ReportRow[]; extra: string[] } | undefined {
  return readReport(text)
}
/**
 * The results a message carried back, read once for the message as it stands (keptFor): the conversation asks of
 * every message whether it is one, each time it is drawn. For reading only.
 */
export const reportOf = keptFor((message: Extract<Item, { kind: "user" }>) => readReport(message.text))
function readReport(text: string): { rows: ReportRow[]; extra: string[] } | undefined {
  if (!REPORT_OPENING.test(text)) return undefined
  const heads = [...text.matchAll(/^## (.+?) \(([^)\n]*)\): (finished|stopped|failed)([^\n]*)\nTask: ([^\n]*)/gm)]
  if (!heads.length) return undefined
  const tail = /^(?:Not available here, so never started:|\d+ more helpers? (?:was|were) asked for|These are the helpers' own reports)/m
  const rows = heads.map((m, i): ReportRow => {
    // what the helper answered: from under its heading to the next heading, or to the closing lines of the report
    let body = text.slice(m.index! + m[0].length, heads[i + 1]?.index ?? text.length)
    if (i === heads.length - 1) { const end = body.search(tail); if (end >= 0) body = body.slice(0, end) }
    const reply = body.trim()
    return { name: m[1]!, agent: m[2]!, status: m[3] as ReportRow["status"], error: m[3] === "failed" ? m[4]!.replace(/^:\s*/, "") || undefined : undefined, task: m[5]!, reply: reply === "(no reply)" ? "" : reply }
  })
  return { rows, extra: text.split("\n").filter(l => /^Not available here, so never started:|^\d+ more helpers? (was|were) asked for/.test(l)) }
}
/** The task a helper was handed, without the standing preamble around it. Undefined for any other message. */
export function parseBrief(text: string): string | undefined {
  if (!text.startsWith(BRIEF_OPENING)) return undefined
  return /\n\nTask:\n([\s\S]+)$/.exec(text)?.[1]?.trim() || undefined
}

export function presentHandoff(text: string): { label: string; text: string } | undefined {
  if (text.startsWith(BRIEF_OPENING)) { const task = parseBrief(text); return task ? { label: "task", text: task } : undefined }
  const report = parseReport(text)
  if (!report) return undefined
  const rows = report.rows.flatMap(r => {
    const reply = excerpt(r.reply, REPLY_SHOWN)
    return [`${r.status === "finished" ? "✓" : r.status === "stopped" ? "■" : "✗"} ${r.name} ${r.status}${r.error ? `: ${r.error}` : ""} · ${oneLine(r.task, TASK_LABEL)}`, ...(reply ? [`  ${reply}`] : [])]
  })
  return { label: "results", text: [...rows, ...report.extra, report.rows.length === 1 ? "The full reply is in that agent's own conversation." : "The full replies are in those agents' own conversations."].join("\n") }
}
/**
 * How an agent's protocol lines read in the transcript. What is stored stays exactly what the agent wrote;
 * this only changes how it is shown, so a request for help reads as one instead of as stray markup.
 */
export function presentable(text: string): string {
  if (!text.includes("<roguescientist")) return text
  const who = (attrs: string, key: string) => new RegExp(`${key}="([^"]+)"`).exec(attrs)?.[1] ?? "another agent"
  return text
    // while the reply is still arriving, a request that has not been closed yet already reads as one
    .replace(/<roguescientist-delegate\s+([^>]*)>((?:(?!<\/roguescientist-delegate>)[\s\S])*)$/, (_m, attrs: string, body: string) => `<roguescientist-delegate ${attrs}>${body.replace(/<\/?[a-z-]*$/, "")}</roguescientist-delegate>`)
    .replace(/<\/?roguescientist[a-z-]*(\s[^>]*)?$/, "")
    .replace(/<roguescientist-delegate\s+([^>]*)>([\s\S]*?)<\/roguescientist-delegate>/g, (_m, attrs: string, body: string) => `\n\n> **Asks ${who(attrs, "agent")} for help:** ${askShown(body)}\n\n`)
    .replace(/<roguescientist-message\s+([^>]*)>([\s\S]*?)<\/roguescientist-message>/g, (_m, attrs: string, body: string) => `\n\n> **To ${who(attrs, "to")}:** ${body.trim().replace(/\n+/g, " ")}\n\n`)
    .replace(/<roguescientist-blocker>([\s\S]*?)<\/roguescientist-blocker>/g, (_m, body: string) => `\n\n> **Blocked:** ${body.trim().replace(/\n+/g, " ")}\n\n`)
    .replace(/\n{3,}/g, "\n\n").trim()
}
