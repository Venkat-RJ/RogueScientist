import React, { memo, useContext, useEffect, useMemo, useState } from "react"
import { agentMark } from "../core/marks"
import type { Item, JobState, SessionRecord, SubagentState, ToolKind } from "../core/types"
import { PaneFramedContext, useTheme } from "./context"
import { BOLD, ITALIC, Markdown, Spinner, UNDERLINE, clock, compact, crop, cropStart, subagentTokens } from "./primitives"
import { purposeOf, shownTitle as calmTitle, span, titleOf } from "./status-text"
import { rowId, segments, type Hit, type ItemFind, type Mark } from "./find-text"
import type { Theme } from "../config/theme"
import { parseBrief, parseReport, presentHandoff, presentable, reportOf } from "../core/handoff"
import { keptFold, keptFor, keptSome } from "../core/kept"
import { wrapLine } from "./request-text"
import { bestInShort, withinInShort } from "../board/provenance-text"
import { diffKinds, diffStat } from "./diff-text"
import { FoldCue, Mark as StateMark, RichText } from "./kit/components"
import { asksOf, isSteps, localLinks, planSteps, quietRows, stepsSummary, type Delegation, type Outcome, type Steps } from "./kit/derive"
import { exitSays, within } from "../core/stretch"
import { FOLD_TASK, wrapText } from "./kit/layout"
import { latestBoard, latestBrief, type State } from "../core/blocks"
import { flat } from "../core/format"
import { bestNote, cutRows, isStretch, lineOf, newestReply, stretchRows, stretchSays, type Stretch, type Voice } from "./kit/stretch"
import { AgentIcon } from "./agent-icon"
import { KEEP_OPENING } from "../board/keep"
import { ChangedRow, DelegationCard, HANG, MARK_W, PlanCard, UNDER, ResultsCard, TaskCard, outcomeLine, planCount, writtenCount } from "./kit/runtime"
import { NAME } from "../core/name"
import { looksSaid, toolLooks, toolSaid, toolsChanged } from "./kit/acts"
import { OwnIcon, PathsCard, Placed, SkillCard, ViewsCard, placedExtra, usePlaceWidth } from "./chat-cards"
import { bestMoved, bestValue, dayOf, isSurveyNote, isViewsNote, sameDay, spark, surveyCard, surveyNoteWho, viewsOf, withHeadline, type SurveyCard, type ViewRow } from "./kit/chat"
import type { PriorRow } from "../prior/store"

// A call about other agents (wait for them, write to them, end them) has a mark of its own: "↳" is what goes before
// the name of a subagent that made a call, and "↳ Wait for lines, words" read as one more of theirs when it was the
// lead's (Experiment 036).
const ICON: Record<ToolKind, string> = { exec: "$", edit: "±", read: "→", search: "✱", fetch: "%", think: "∴", agent: "⇄", mcp: "⚙", other: "⚙" }

export { diffStat }
type Tool = Extract<Item, { kind: "tool" }>
/** How long a tool ran, once it has ended: from when the agent says it began, where it says so. A minute or more reads as a running row reads. */
const duration = (it: Tool) => {
  if (!it.endedAt || !it.ts) return ""
  const ms = it.endedAt - (it.runningSince ?? it.ts)
  return ms < 1000 ? "" : ms < 60_000 ? `${(ms / 1000).toFixed(1)}s` : span(ms)
}

/** Colours, cursor moves and other control codes: a terminal acts on them, and a row would show them as marks. */
const CONTROL = /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[0-?]*[ -\/]*[@-~]|\x1b[@-Z\\-_]|[\x00-\x08\x0b-\x1f\x7f]/g
/** A line of output as a terminal leaves it: what a carriage return went back over is gone (a progress bar writes itself again and again on one line), and so are control codes. */
const visible = (line: string) => line.split("\r").map(part => part.replace(CONTROL, "").replace(/\t/g, "  ")).filter(part => part.trim()).pop()?.trim() ?? ""

/** The last line of output that says anything: what a running command is doing now, without opening its row. */
export function lastOutputLine(output: string): string {
  for (let end = output.length; end > 0;) {
    const start = output.lastIndexOf("\n", end - 1)
    const line = visible(output.slice(start + 1, end))
    if (line) return line
    end = start
  }
  return ""
}

const NAN = "[-+]?(?:nan|inf(?:inity)?)"
const NAN_VALUE = new RegExp(`[=:]\\s*${NAN}\\b|[\\[(,]\\s*${NAN}\\s*(?:[,\\])]|$)|^${NAN}$`, "i"), NAN_AMONG = new RegExp(`(?:^|\\s)${NAN}\\s*(?:[,;\\])]|$)`, "i")
/** An array of nothing but nan and inf, as numpy prints one: `[nan nan nan]`. One that runs over several lines counts by its first. */
const NAN_ARRAY = new RegExp(`^\\[+\\s*(?:${NAN}[\\s,]*)+\\]*$`, "i")
/**
 * nan or inf where a value stands: after `=` or `:`, in a list, as the whole line, or, in a line of figures, as a word
 * that a separator or the end of the line follows (`epoch 3 loss nan`). Not as a word among words: `checking for nan`.
 */
const notANumber = (line: string) => NAN_VALUE.test(line) || NAN_ARRAY.test(line) || (/\d/.test(line) && NAN_AMONG.test(line))
/** The words programs use to say that something went wrong. An error is a report when it starts its line, and not a value: `Error: 0.12` is a figure. */
const WARNED: Array<(line: string) => boolean> = [
  // WARNING and WARN in capitals are a log level wherever they stand (`- root - WARNING - disk almost full`, `| WARNING  |`)
  /\b(?:[A-Z][A-Za-z]*)?Warning\b/, /\bwarning\b\s*[:\]]/, /\bWARNING\b/, /\bWARN\b/, /\[ERROR\]/,
  /^(?:[\w.]+\.)?(?:[A-Z]\w*)?Error\b(?::(?!\s*[-+]?\.?\d)|$)/, /^(?:error|ERROR)(?:\[\w+\])?\s*:(?!\s*[-+]?\.?\d)/,
  /:\d+(?::\d+)?:\s*(?:fatal )?(?:error|warning):/,
].map(re => (line: string) => re.test(line)).concat(notANumber)
/** A count of none, as a build's summary says it: `    0 Warning(s)`, `0 errors`. It says that nothing went wrong. */
const NONE_COUNTED = /(?:^|[\s,(])0\s+(?:warnings?|errors?)(?:\(s\))?(?![\w(])/gi
const TRACEBACK = /^Traceback \(most recent call last\):/
/** Python's own form of a warning, `file.py:12: UserWarning: message`, which the line of code that warned follows, indented. */
const PY_WARNING = /:\d+: \w*Warning: /
const indentOf = (raw: string) => /^\s*/.exec(raw.replace(CONTROL, "").replace(/\t/g, "  "))![0].length
/**
 * The lines of output in which a program says that something went wrong, in plain words: a warning (`UserWarning`,
 * `warning:`, `WARNING`, `WARN`), an error reported at the start of a line (`ValueError: ...`, `error: ...`), a
 * compiler's `file:3:5: error:`, a traceback, and nan or inf where a value stands. A traceback counts once: its frames
 * and the exception that ends it are part of it. So does a warning in Python's form: the line of code under it, more
 * indented, is that warning's (and when it is the `warnings.warn(..., UserWarning)` call, it names a Warning again).
 * A count of none (`0 Warning(s)`) is not a warning. Nothing is read into anything else.
 */
export function warningLines(output: string): string[] {
  const found: string[] = []
  let traceback = false, warned = -1
  for (const raw of output.split("\n")) {
    const line = visible(raw), indent = indentOf(raw)
    if (warned >= 0) { if (line && indent > warned) continue; warned = -1 }
    if (TRACEBACK.test(line)) { found.push(line); traceback = true; continue }
    if (traceback) { if (!line || indent > 0) continue; traceback = false; continue }
    const said = line.replace(NONE_COUNTED, " ")
    if (!WARNED.some(says => says(said))) continue
    found.push(line)
    if (PY_WARNING.test(line)) warned = indent
  }
  return found
}
/** What a command that ended well says of the warnings in its output. When the output was too long to keep whole, more may have been in what was left out. */
export function warningCount(lines: string[], output: string, exitCode?: number): string {
  if (!lines.length) return ""
  const cut = /\n… \d+ characters omitted …\n/.test(output) ? "+" : ""
  return `${exitCode === 0 ? "exit 0 · " : ""}${lines.length}${cut} ${lines.length === 1 && !cut ? "warning" : "warnings"}`
}

/** A time to the second for a time today: the date instead for another day ("4 Dec", "Dec 2025"), and nothing for a time never recorded. */
export function clockTime(ts: number, now = Date.now()): string {
  if (!(ts > 1e12)) return ""
  const d = new Date(ts)
  return d.toDateString() === new Date(now).toDateString() ? [d.getHours(), d.getMinutes(), d.getSeconds()].map(n => String(n).padStart(2, "0")).join(":") : clock(ts, now)
}
/** When, as the end of a sentence: "at 21:19:10" today, "on 4 Dec" on another day, "in Dec 2025" in another year. */
export const at = (ts: number, now = Date.now()) => {
  const t = clockTime(ts, now)
  return !t ? "" : t.includes(":") ? ` at ${t}` : /\d{4}$/.test(t) ? ` in ${t}` : ` on ${t}`
}
const KEYS: Record<string, string> = { "\r\n": "⏎", "\n": "⏎", "\r": "⏎", "\t": "⇥", "\x1b": "Esc", "\x7f": "⌫", "\b": "⌫" }
/** What was typed into a command, quoted, with the keys that print nothing named: `"y⏎"`, `"Ctrl+C"`. */
export const keysShown = (text: string, max = 40) => `"${crop(text.replace(/\r\n|[\x00-\x1f\x7f]/g, k => KEYS[k] ?? `Ctrl+${String.fromCharCode(k.charCodeAt(0) + 64)}`), max)}"`

/** What the agent last did about a command that runs: typed into it, looked in on it, or said it was still running. Nothing when it did none of these. */
export function lookedIn(item: Tool, agent = "The agent"): string {
  const typed = item.typed?.[item.typed.length - 1], checks = item.checks
  if (typed && (!checks || typed.at >= checks.at)) return `${agent} typed ${keysShown(typed.text)}${at(typed.at)}`
  if (checks) return checks.count === 1 ? `${agent} checked it${at(checks.at)}` : `${agent} checked it ${checks.count} times, last${at(checks.at) || " a moment ago"}`
  return item.reportedAt ? `${agent} said it was still running${at(item.reportedAt)}` : ""
}
/** All of that, for an opened row: every look counted, everything typed in order, and while it runs the agent's last word on it. */
export function lookedInAll(item: Tool, agent = "The agent", running = false): string[] {
  const checks = item.checks
  return [
    ...(checks ? [checks.count === 1 ? `${agent} checked it${at(checks.at)}` : `${agent} checked it ${checks.count} times, last${at(checks.at) || " a moment ago"}`] : []),
    ...(item.typed ?? []).map(t => `${agent} typed ${keysShown(t.text)}${at(t.at)}`),
    ...(running && item.reportedAt ? [`${agent} said it was still running${at(item.reportedAt)}`] : []),
  ]
}

/** A command longer than `from` lines is folded to its first `shown` until its row is opened a second time. */
export const CODE_LINES = { shown: 6, from: 9, most: 400 }
/** The lines of a command to show in its opened row, and how many are left out. */
export function codeLines(command: string, full = false): { lines: string[]; more: number } {
  const lines = command.replace(/\s+$/, "").replace(/^\n+/, "").split("\n")
  const keep = lines.length < CODE_LINES.from ? lines.length : full ? CODE_LINES.most : CODE_LINES.shown
  return { lines: lines.slice(0, keep), more: Math.max(0, lines.length - keep) }
}
/** A row says how long it has run, which changes every second: only such a row keeps a clock, and only while it runs. */
function useSecond(on: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!on) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [on])
  return now
}
/** A message longer than `from` rows is folded to its first `shown` rows until it is opened. */
export const MESSAGE_ROWS = { shown: 6, from: 9 }
/** What a message from the person or from another agent shows: a handoff in its short form, anything else as it was sent. */
export function messageText(item: Extract<Item, { kind: "user" }>): string {
  const collab = item.source === "collab"
  const handoff = collab ? presentHandoff(item.text) : undefined
  return handoff ? handoff.text : collab && item.text.length > 1200 ? item.text.slice(0, 1200) + " …" : item.text
}
/** The rows a message takes in a pane of this width: the row's two edges and its mark leave it five columns less. */
export function messageRows(item: Extract<Item, { kind: "user" }>, width: number): string[] {
  // kept for the message at this width: whether a message can be opened is asked of every message in sight at each
  // drawing, and each was folded into rows anew to count them. For reading only.
  const had = rowsOfMessage.get(item)
  if (had?.width === width) return had.rows
  const w = Math.max(10, width - 2 - MARK_W - 1)
  const rows = messageText(item).replace(/\s+$/, "").split("\n").flatMap(line => wrapLine(line, w))
  rowsOfMessage.set(item, { width, rows })
  return rows
}
const rowsOfMessage = new WeakMap<Item, { width: number; rows: string[] }>()
/** What a message carried between agents by Rogue Scientist is: the task a helper was handed, or the results that came back. */
export function handoffOf(item: Extract<Item, { kind: "user" }>): { task: string } | { report: NonNullable<ReturnType<typeof parseReport>> } | undefined {
  return item.source !== "collab" ? undefined : handedOn(item)
}
/** Read once for the message as it stands (keptFor): asked of every message each time the conversation is drawn. For reading only. */
const handedOn = keptFor((item: Extract<Item, { kind: "user" }>): { task: string } | { report: NonNullable<ReturnType<typeof parseReport>> } | undefined => {
  const task = parseBrief(item.text)
  if (task) return { task }
  const report = reportOf(item)
  return report ? { report } : undefined
})
/** A message that says again what an earlier one from the same sender said: the numbers in it that are not the same as last time. */
export interface Repeat { changed: string[] }
const NUMBER = /\d+(?:,\d{3})*(?:\.\d+)?/g
/** A message shorter than this takes a row or two as it is, and is not folded for saying the same again. */
const REPEAT_FROM = 120
/**
 * The messages from another agent, or from a program that keeps one at work, that repeat an earlier one of the same
 * sender word for word apart from their numbers. A search kept going sends the same request every turn with the
 * latest score in it: twenty of them, seven rows each, left the answers hard to find between them. Such a message
 * is one row that says so and names the numbers that are new; opened, it is the message as it was sent.
 */
export function repeatedRequests(items: Item[]): Map<string, Repeat> {
  return repeatsRead(items, undefined)
}
/**
 * Read once and kept up to the entry that changed last (keptFold). The two maps are shared with the state kept
 * until a message has to be written into them, so the map that is given is the one given last time while no such
 * message has come: it is for reading only.
 */
const repeatsRead = keptFold<Item, { out: Map<string, Repeat>; last: Map<string, string[]>; own: boolean }, Map<string, Repeat>>({
  start: () => ({ out: new Map(), last: new Map(), own: true }),
  copy: s => { s.own = false; return { out: s.out, last: s.last, own: false } },
  step: (s, it) => {
    if (it.kind !== "user" || it.source !== "collab" || it.text.length < REPEAT_FROM || handoffOf(it)) return
    const { key, numbers } = apartFromNumbers(it)
    const before = s.last.get(key)
    if (!s.own) { s.out = new Map(s.out); s.last = new Map(s.last); s.own = true }
    if (before) s.out.set(it.id, { changed: numbers.filter((n, i) => n !== before[i]) })
    s.last.set(key, numbers)
  },
  end: s => s.out,
})
/** Each note of a new best, with the best before it and the last few with it. Kept like the repeated requests, and for reading only. */
export interface BestBefore { before?: number; last: number[] }
const bestsRead = keptFold<Item, { out: Map<string, BestBefore>; seen: number[]; own: boolean }, Map<string, BestBefore>>({
  start: () => ({ out: new Map(), seen: [], own: true }),
  copy: s => { s.own = false; return { out: s.out, seen: s.seen, own: false } },
  step: (s, i) => {
    if (i.kind !== "notice") return
    const short = bestNote(i), v = short ? bestValue(short) : undefined
    if (v === undefined) return
    if (!s.own) { s.out = new Map(s.out); s.own = true }
    const best: BestBefore = { ...(s.seen.length ? { before: s.seen[s.seen.length - 1]! } : {}), last: [...s.seen.slice(-7), v] }
    s.out.set(i.id, best)
    // the last few are all that the next one is told
    s.seen = best.last
  },
  end: s => s.out,
})
export const bestsBefore = (items: Item[]): Map<string, BestBefore> => bestsRead(items, undefined)
/** A message without its numbers, and its numbers, read once for the message as it stands (keptFor): asked of every message each time the conversation is drawn. */
const apartFromNumbers = keptFor((it: Extract<Item, { kind: "user" }>) => ({ key: (it.from ?? "") + "\u0000" + it.text.replace(NUMBER, "#"), numbers: it.text.match(NUMBER) ?? [] as string[] }))
/** What the one row of a repeated message says after who sent it. */
export const repeatLine = (r: Repeat) => (r.changed.length ? `same request as before, now with ${r.changed.join(", ")}` : "same request as before")
/** A note of Rogue Scientist's own that is not a warning takes one row; a longer one is opened to be read whole. */
export const noticeFolds = (item: Extract<Item, { kind: "notice" }>, width: number) => item.level === "info" && (Bun.stringWidth(noticeLine(item.text)) > width - 5 || noticeLine(item.text) !== item.text)
/** A note as its one row says it: a new best score by its figures, anything else as it was written. */
export const noticeLine = (text: string) => bestInShort(text) ?? withinInShort(text) ?? text.replace(/\s+/g, " ")
/** A request for help as the agent's own words around it: the request itself is shown as a card, not as markup. */
export const proseAround = (text: string) => presentable(text.replace(/<roguescientist-delegate\s+[^>]*>[\s\S]*?<\/roguescientist-delegate>/g, "\n\n")).replace(/\n{3,}/g, "\n\n").trim()
/**
 * Items a person can expand: tools with something to show, reasoning, a request for help (it opens to the tasks)
 * and, when the width of the pane is given, a message with more to it than is shown there.
 */
export function expandable(it: Item, width?: number, repeats?: Map<string, Repeat>): boolean {
  if (it.kind === "reasoning") return true
  if (it.kind === "tool") return !!(it.output || it.diff || it.input)
  if (it.kind === "assistant") return width !== undefined && asksOf(it).length > 0
  if (it.kind === "notice") return width !== undefined && noticeFolds(it, width)
  if (it.kind !== "user" || width === undefined) return false
  // what Rogue Scientist says to an agent it keeps at work is not drawn (the goal is, once): there is nothing there to open
  if (it.source === "collab" && keepShort(it.text)) return false
  if (repeats?.has(it.id)) return it.from !== NAME
  const handoff = handoffOf(it)
  if (handoff && "report" in handoff) return handoff.report.rows.some(r => !!r.reply)
  return messageRows(it, width).length > (handoff ? FOLD_TASK : MESSAGE_ROWS).from
}

function clipLines(text: string, max: number): { text: string; more: number } {
  const lines = text.replace(/\s+$/, "").split("\n")
  if (lines.length <= max) return { text: lines.join("\n"), more: 0 }
  return { text: lines.slice(0, max).join("\n"), more: lines.length - max }
}

/** Lines of a tool's output shown when its row is opened, and when it is opened a second time. */
export const OUTPUT_LINES = { head: 25, tail: 15 }, OUTPUT_LINES_MORE = { head: 250, tail: 150 }
/**
 * The first and the last lines of long output. A command says what went wrong at the end,
 * so the end is kept; what is left out is the middle, and the row says how much.
 */
export function clipOutput(text: string, keep = OUTPUT_LINES): { head: string; tail: string; hidden: number } {
  const lines = text.replace(/\s+$/, "").split("\n")
  if (lines.length <= keep.head + keep.tail) return { head: lines.join("\n"), tail: "", hidden: 0 }
  return { head: lines.slice(0, keep.head).join("\n"), tail: lines.slice(-keep.tail).join("\n"), hidden: lines.length - keep.head - keep.tail }
}

/** A change that is waiting for a decision is shown whole: long lines continue on the next row instead of being cut. */
const PENDING_DIFF_LINES = 400
function DiffView({ diff, c, width, whole }: { diff: string; c: Theme; width: number; whole?: boolean }) {
  const { text, more } = clipLines(diff, whole ? PENDING_DIFF_LINES : 60)
  const lines = text.split("\n"), kinds = diffKinds(lines)
  return <box flexShrink={0}>
    {lines.flatMap((line, i) => {
      const add = kinds[i] === "add", del = kinds[i] === "del", head = kinds[i] === "head"
      const rows = whole ? wrapLine(line || " ", width, width - 2) : [crop(line || " ", width)]
      return rows.map((row, k) => <text key={`${i}.${k}`} wrapMode="none" fg={add ? c.good : del ? c.error : head ? c.faint : c.muted} bg={add ? c.diffAdd : del ? c.diffDel : undefined}>{k ? <span fg={c.faint}>{"↪ "}</span> : null}{row}</text>)
    })}
    {more ? <text fg={whole ? c.warn : c.faint}>{whole ? `… ${more} more lines are not shown here. Open the file to read them before you decide.` : `… ${more} more lines`}</text> : null}
  </box>
}

/** Which rows are open, and which of those were opened a second time. */
export interface RowsOpen { expanded: Set<string>; full: Set<string> }
/** What a click or Enter on a row does next: open it; if it is open and leaves lines out, show more; otherwise close it. */
export function toggleRow(prev: RowsOpen, item: Item | undefined, id: string): RowsOpen {
  const expanded = new Set(prev.expanded), full = new Set(prev.full)
  const long = item?.kind === "tool" && ((!!item.output && clipOutput(item.output).hidden > 0) || (!!item.command && codeLines(item.command).more > 0))
  if (!expanded.has(id)) expanded.add(id)
  else if (long && !full.has(id)) full.add(id)
  else { expanded.delete(id); full.delete(id) }
  return { expanded, full }
}

/** Where a row that was just opened is brought back to: all of it when the pane has the rows, otherwise from its first line, which says what it is. */
export const openedRowAlign = (rowHeight: number, paneHeight: number): "nearest" | "start" => (rowHeight > paneHeight ? "start" : "nearest")

interface RowProps {
  item: Item; expanded: boolean; full?: boolean; selected: boolean; width: number; onToggle: (id: string) => void; pendingPermission?: boolean
  /** Where the text being searched for occurs in this item, when it does. The item is then drawn as those rows. */
  find?: ItemFind
  /** Which of its occurrences is the one being looked at. */
  current?: number
  /** For a request for help and for the results that answered it: how that handoff stands. */
  delegation?: Delegation
  /** Who is asking, for the tree of a request for help. */
  lead?: { name: string; detail?: string }
  /** For the last answer of a finished turn: what the turn did. */
  outcome?: Outcome
  /** The turn's work is one line above its answer, which says what it took: under the answer only the files it changed are listed. */
  folded?: boolean
  /** This entry is the agent's plan as it stands now. */
  plan?: boolean
  /** The conversation's directory: links to files in it are named from there. */
  cwd?: string
  /** The name of the conversation's agent, for what a row says it did ("Codex checked it at 20:51:34"). */
  agent?: string
  /**
   * The agent that reports on what runs in the background is there: its process is attached, or another Rogue Scientist runs
   * the turn. When it is not, a subagent or a background command whose last report said it runs is not shown as running.
   */
  attached?: boolean
  /** For the files a turn's commands wrote: the turn's card shows them, so the entry itself is not drawn again. */
  inCard?: boolean
  /** This message repeats an earlier one of its sender: it is one row until it is opened. */
  repeat?: Repeat
  /** A later reply handed over another board: the pane beside the conversation no longer shows this one, so the row that pointed there is left out. */
  oldBoard?: boolean
  /** A later reply handed over another brief: the board shows that one, and this one is no longer how the work stands. */
  oldBrief?: boolean
  /** On the last answer of a turn that has ended: the row that holds what the turn ran, which a click on the answer opens. */
  work?: string
  /** That turn brought a new best score. */
  won?: boolean
  /** The row above already says whose this is and when (it is one line of a stretch, opened): no heading of its own. */
  headless?: boolean
  /** For the note of the views from outside: the models that were asked, as they stand at a time. */
  views?: (now: number) => ViewRow[]
  /** For the note of the literature survey: how it stands. */
  survey?: SurveyCard
  /** For a note of a new best: the best before it, and the last few bests with this one. */
  bests?: { before?: number; last: number[] }
}

/**
 * A message while it is being searched: plain rows with every occurrence marked, the one being looked at strongest.
 * Each row has an id, so the view can go to the row an occurrence is on. The marks differ by more than colour.
 */
function FoundRows({ id, find, current, c, fg, attributes }: { id: string; find: ItemFind; current?: number; c: Theme; fg: string; attributes?: number }) {
  return <>{find.rows.map((row, r) => <box key={r} id={rowId(id, r)} flexShrink={0}>
    {row.gap ? <text fg={c.faint} wrapMode="none" selectable={false}>⋯</text> : null}
    <text wrapMode="none" fg={row.code ? c.muted : fg} attributes={attributes}>{found(row.text || " ", row.marks, current, c)}</text>
  </box>)}</>
}
/** Text with its occurrences marked, as the children of a text element. */
const found = (text: string, marks: Mark[], current: number | undefined, c: Theme) => segments(text, marks).map((s, k) => (s.hit === undefined ? s.text
  : s.hit === current ? <span key={k} fg={c.bg} bg={c.accent} attributes={BOLD}>{s.text}</span>
  : <span key={k} fg={c.warn} bg={c.raised} attributes={UNDERLINE}>{s.text}</span>))

/** A title gives way to what its row says on the right until it would keep fewer columns than this: then parts of that go. */
const TITLE_ROOM = 8
/** With fewer than this, what a row says on its right is cut instead, with its mark, so that the title still says something. */
const TITLE_LEAST = 4
/** A subagent's name this long or shorter is cut only when the row has no room for even a few characters of the command. */
const NAME_KEPT = 8

/**
 * The heading row of a tool, fitted to a pane of this width: whose call it is (a subagent's name), the title, what the
 * command is for, and on the right how it stands. Each part is cut with its mark, never by the pane's edge (a pane can
 * be 16 columns wide). When the title would keep fewer than TITLE_ROOM columns, "exit 0 · " goes first, then the time,
 * and what still does not fit is cut. A subagent's name stays whole up to a third of the row: the command is cut first.
 * `status` is how much of `side` is the warning count, which is drawn in the warning colour.
 */
export function toolHeading(width: number, o: { title: string; by?: string; note?: string; status?: string; parts?: string[]; time?: string }): { by: string; title: string; note: string; side: string; status: string } {
  const w = Bun.stringWidth
  const room = Math.max(0, width - 5) // the row's padding and its mark
  const floor = o.by ? 3 + Math.min(w(o.by), NAME_KEPT) : 0
  const status = o.status ?? "", short = status.replace(/^exit 0 · /, "")
  const forms = [[status, o.time], [short, o.time], [short, ""]].map(([s, t]) => ({ status: s ?? "", text: [s, ...(o.parts ?? []), t].filter(Boolean).join("  ") }))
  const form = forms.find(f => room - floor - (f.text ? w(f.text) + 1 : 0) >= TITLE_ROOM) ?? forms[forms.length - 1]!
  let side = form.text
  // cut so that the title keeps a few columns; what would be two characters and a mark says nothing, and goes
  if (side && room - floor - w(side) - 1 < TITLE_LEAST) { const fits = room - floor - 1 - TITLE_LEAST; side = fits >= 3 ? crop(side, fits) : "" }
  let left = room - (side ? w(side) + 1 : 0)
  let by = ""
  if (o.by) {
    const most = Math.max(Math.min(w(o.by), NAME_KEPT), Math.min(w(o.by), Math.floor(left / 3)))
    by = crop(o.by, Math.min(most, left - 3 - TITLE_LEAST))
    left -= by ? 3 + w(by) : 2
  }
  const title = crop(o.title, Math.max(0, left))
  const rest = left - w(title) - 2
  const note = o.note && title === o.title && rest >= TITLE_ROOM ? crop(o.note, rest) : ""
  return { by, title, note, side, status: side.slice(0, Math.min(side.length, form.status.length)) }
}

/** How a subagent and a command left running in the background stand, as their rows say it and mark it. */
const SUBAGENT: Record<SubagentState["state"], { state: State; word: string }> = {
  running: { state: "running", word: "working" }, completed: { state: "done", word: "finished" }, failed: { state: "failed", word: "failed" }, stopped: { state: "stopped", word: "stopped" },
}
const JOB: Record<JobState["state"], { state: State; word: string }> = {
  running: { state: "running", word: "in the background" }, completed: { state: "done", word: "finished" }, failed: { state: "failed", word: "failed" },
  stopped: { state: "stopped", word: "stopped" }, killed: { state: "failed", word: "killed" },
}
const toolCount = (n: number) => `${n} ${n === 1 ? "tool" : "tools"}`

/**
 * A tool the agent used: what it is and how it stands. While it runs, how long it has run and, without being opened,
 * the last line it printed and what the agent last did about it. Opened, a command of several lines shows its code
 * above its output. A command that ended well but whose output says something went wrong is not shown as clean, and
 * one whose exit answers a question (rg that found nothing) is not shown as failed.
 *
 * A subagent's own call is marked with its name. The call that started a subagent shows that subagent, and the one
 * that left a command running in the background shows that command: each runs on after its call has ended.
 */
function ToolRow({ item, expanded, full, selected, width, onToggle, pendingPermission, find, current, plan, agent, cwd, attached = true }: Omit<RowProps, "item"> & { item: Tool }) {
  const c = useTheme()
  const inner = Math.max(10, width - 4)
  const running = item.status === "running" || item.status === "pending"
  const sub = item.subagent, job = sub ? undefined : item.job
  // What runs on after its call (a subagent, a background command) is live while its last report says it runs and the
  // agent that reports on it is still there. Otherwise nobody can say how it stands, and the row does not pretend to.
  const onward = sub?.state === "running" || job?.state === "running"
  const unheard = onward && (item.status === "cancelled" || item.status === "unreported" || !attached)
  const live = onward && !unheard
  // A request that waits for the person has not let the tool run yet. When it is allowed, the tool's time starts
  // there (Lab sets runningSince), so the wait is never counted as running time.
  const ticking = (item.status === "running" && !pendingPermission) || live
  const now = useSecond(ticking)
  const warnings = useMemo(() => (item.toolKind === "exec" && item.status === "ok" && item.output ? warningLines(item.output) : []), [item.toolKind, item.status, item.output])
  // the plan as it stands now is shown as a list; an earlier one is a row that says how far it had come
  const steps = find ? undefined : planSteps(item)
  if (steps && plan) return <PlanCard id={item.id} steps={steps} width={width} live={item.status === "running"} />
  // an exit that answers a question ("no match") is not a failure, and is not drawn as one
  const answer = exitSays(item), failed = item.status === "error" && !answer
  const tone = failed ? c.error : item.status === "denied" || item.status === "cancelled" ? c.warn : c.muted
  const purpose = purposeOf(item)
  const open = expanded || pendingPermission
  // how long it has run: a subagent and a background job from when they began, to their end or to now while they run
  const began = job?.startedAt ?? item.runningSince ?? item.ts
  const until = live ? now : sub ? sub.lastAt ?? item.endedAt : job ? job.endedAt : undefined
  const onwardFor = (sub || job) && until !== undefined && until - began >= 1000 ? span(until - began) : ""
  const ran = ticking ? now - (item.runningSince ?? item.ts) : 0
  const warned = sub || job ? "" : warningCount(warnings, item.output ?? "", item.exitCode)
  const parts = sub ? [unheard ? "no report" : SUBAGENT[sub.state].word] : job ? [unheard ? "no report" : JOB[job.state].word]
    // a file's row does not say how many lines it gained and lost: the person asked for none (2026-12-16). Opened, the change itself is there.
    : [steps ? planCount(steps) : "", failed && item.exitCode !== undefined ? `exit ${item.exitCode}` : "", answer ?? "",
      item.status === "denied" ? "denied" : item.status === "cancelled" ? "stopped" : item.status === "unreported" ? "no report" : ""]
  const time = sub || job ? onwardFor : ticking ? (ran >= 1000 ? span(ran) : "") : duration(item)
  // While searching, the title is the one the occurrences were found in: when that one names the subagent itself
  // ("↳ sweep_a: make", as Codex titles a subagent's call), the row does not name it a second time.
  const own = titleOf(item)
  const by = item.by && !(find && own !== item.title) ? item.by : undefined
  const calm = calmTitle(item)
  // a command that ended well and was Rogue Scientist's own: what it did to the run, with what that was about beside it
  const saidAs = find || sub || job ? undefined : toolSaid(item)
  const shownTitle = find ? item.title : sub ? sub.name || own : calm
  // the icon of a place a row names takes columns of its own beside the words
  const placeW = usePlaceWidth(), iconsW = saidAs?.did ? placedExtra(shownTitle, placeW) : 0
  const head = toolHeading(width - iconsW, { title: shownTitle, by, note: open || ticking ? "" : saidAs?.about ?? purpose, status: warned, parts: parts.filter(Boolean), time })
  // while searching, the rows of the output that have what is searched for stand in for the output
  const out = open && item.output && !find?.rows.length ? clipOutput(item.output, full ? OUTPUT_LINES_MORE : OUTPUT_LINES) : undefined
  // Under a running row: its last line of output on the left (or, from an agent that passes none on while a command
  // runs, what the command is for), what the agent last did about it on the right. When both are there, what the
  // agent did keeps a little under half of the row, and the line of output the rest; in a narrow row only the output.
  const under = Math.max(1, width - 5)
  const did = ticking && !sub && !job && !open && !find ? lookedIn(item, agent) : ""
  const output = ticking && !sub && !job && !open && !find && item.output ? lastOutputLine(item.output) : ""
  const last = output || (ticking && !open && !find ? purpose : "")
  const both = !!last && !!did && under >= 12 + 2 + TITLE_ROOM
  const didShown = did && (both || !last) ? crop(did, both ? Math.max(12, Math.min(Bun.stringWidth(did), Math.floor(under * 0.45))) : under) : ""
  const lastShown = last ? crop(last, under - (didShown ? Bun.stringWidth(didShown) + 2 : 0)) : ""
  // opened, the command as it was: all of it when the title could not hold it, and its own words when the row shortened them
  const code = open && !find ? (item.command ? codeLines(item.command, full) : calm !== own ? codeLines(own, full) : undefined) : undefined
  const looked = open && !find ? lookedInAll(item, agent, ticking) : []
  const markTone = warned ? c.warn : saidAs?.did ? c.agent : item.status === "ok" || answer ? c.faint : tone
  // after "↳ sweep_a" a second arrow says nothing: what a subagent reported is marked with a dot (Experiment 026)
  const icon = by && item.toolKind === "agent" ? "·" : saidAs?.mark ?? ICON[item.toolKind]
  const mark = sub || job ? (unheard ? <text selectable={false} fg={c.muted}>?</text> : <StateMark state={(sub ? SUBAGENT[sub.state] : JOB[job!.state]).state} live={live} />)
    : running ? <Spinner tone={pendingPermission ? "warn" : "agent"} />
    : <text selectable={false} fg={markTone}>{failed ? "✗" : item.status === "unreported" ? "?" : icon}</text>
  const titleTone = running || live || saidAs?.did ? c.text : sub || job ? c.muted : tone
  const sideTone = failed || (sub ? sub.state === "failed" : job ? job.state === "failed" || job.state === "killed" : false) ? c.error : c.faint
  // what a subagent was asked, its own counts and what it last said; where a background command writes
  const task = sub?.task ? flat(sub.task) : "", said = sub?.said ? flat(sub.said) : ""
  const facts = sub ? [sub.model, subagentTokens(sub), sub.tools !== undefined ? toolCount(sub.tools) : "", live && sub.lastAt ? `last heard${at(sub.lastAt)}` : ""].filter(Boolean).join(" · ") : ""
  const writesTo = job?.outputFile ? within(job.outputFile, cwd) : ""
  // what an agent reported is prose, broken between words; what a command printed keeps its columns and is not
  const prose = !!sub || item.toolKind === "agent"
  return <box id={item.id} flexShrink={0} paddingLeft={2} paddingRight={1}>
    <box height={1} flexDirection="row" backgroundColor={selected ? c.raised : undefined} onMouseDown={e => { if (e.button === 0) { e.stopPropagation(); onToggle(item.id) } }}>
      {by ? <text wrapMode="none" selectable={false} fg={c.muted} flexShrink={0}>{"↳ " + (head.by ? head.by + " " : "")}</text> : null}
      <box width={2} flexShrink={0}>{mark}</box>
      {saidAs?.did ? <><Placed text={head.title} fg={titleTone} room={Bun.stringWidth(head.title) + iconsW} /><text wrapMode="none" selectable={false} fg={c.faint} flexGrow={1} flexShrink={1}>{head.note ? "  " + head.note : ""}</text></>
        : <text wrapMode="none" selectable={false} fg={titleTone} flexGrow={1} flexShrink={1}>{find?.title.length ? found(head.title, find.title.filter(m => m.end <= (head.title === item.title ? head.title.length : head.title.length - 1)), current, c) : head.title}{head.note ? <span fg={c.faint}>{"  " + head.note}</span> : null}</text>}
      {head.side ? <text wrapMode="none" selectable={false} fg={sideTone} flexShrink={0}>{" "}{head.status ? <span fg={c.warn}>{head.status}</span> : null}{head.side.slice(head.status.length)}</text> : null}
    </box>
    {lastShown || didShown ? <box height={1} flexDirection="row" paddingLeft={2}>
      <text wrapMode="none" selectable={false} fg={output ? c.faint : c.muted} flexGrow={1} flexShrink={1}>{lastShown}</text>
      {didShown ? <text wrapMode="none" selectable={false} fg={c.faint} flexShrink={0}>{(lastShown ? "  " : "") + didShown}</text> : null}
    </box> : null}
    {sub && !find ? <box paddingLeft={2} flexShrink={0} marginBottom={open ? 1 : 0}>
      {task ? <text fg={c.muted} wrapMode={open ? "word" : "none"}>{open ? `Task: ${task}` : crop(`Task: ${task}`, under)}</text> : null}
      {facts ? <text fg={c.faint} wrapMode="none" selectable={false}>{crop(facts, under)}</text> : null}
      {said ? <text fg={c.muted} wrapMode={open ? "word" : "none"}>{open ? `Last said: ${said}` : crop(`Last said: ${said}`, under)}</text> : null}
    </box> : null}
    {writesTo && !find ? <box paddingLeft={2} flexShrink={0}><text fg={c.faint} wrapMode="none">{`Output: ${cropStart(writesTo, Math.max(1, under - 8))}`}</text></box> : null}
    {open && !find && purpose ? <box paddingLeft={2} flexShrink={0}><text fg={c.muted} wrapMode="word">{purpose}</text></box> : null}
    {code ? <box paddingLeft={2} marginBottom={1} flexShrink={0}>
      <text fg={c.muted} wrapMode="char">{code.lines.join("\n")}</text>
      {code.more ? <text fg={c.faint} wrapMode="none" selectable={false}>{crop(full ? `… ${code.more} more lines of the command are not shown` : `… ${code.more} more lines of the command · open this row again to see them`, Math.max(8, inner - 2))}</text> : null}
    </box> : null}
    {looked.length ? <box paddingLeft={2} marginBottom={1} flexShrink={0}>{looked.map((line, i) => <text key={i} fg={c.faint} wrapMode="word">{line}</text>)}</box> : null}
    {open && !find && warnings.length ? <box paddingLeft={2} marginBottom={1} flexShrink={0}>
      <text fg={c.warn} wrapMode="none" selectable={false}>{crop(`${warned.replace(/^exit 0 · /, "")} in the output${warnings.length > 3 ? ". The first three:" : ":"}`, Math.max(8, inner - 2))}</text>
      {warnings.slice(0, 3).map((line, i) => <text key={i} fg={c.muted} wrapMode="none">{crop(line, Math.max(8, inner - 2))}</text>)}
    </box> : null}
    {open && item.diff ? <box paddingLeft={2} marginBottom={1}><DiffView diff={item.diff} c={c} width={inner - 2} whole={pendingPermission} /></box> : null}
    {out ? <box paddingLeft={2} marginBottom={1} backgroundColor={c.panel} paddingRight={1}>
      <text fg={c.muted} wrapMode={prose ? "word" : "char"}>{out.head}</text>
      {out.hidden ? <text fg={c.faint} wrapMode="none" selectable={false}>{crop(full ? `… ${out.hidden} lines in between are not shown …` : `… ${out.hidden} lines in between · open this row again to see more …`, Math.max(8, inner - 4))}</text> : null}
      {out.tail ? <text fg={c.muted} wrapMode={prose ? "word" : "char"}>{out.tail}</text> : null}
    </box> : null}
    {find?.rows.length ? <box paddingLeft={2} marginBottom={1} backgroundColor={c.panel} paddingRight={1}>
      <FoundRows id={item.id} find={find} current={current} c={c} fg={c.muted} />
      {find.more ? <text fg={c.faint} wrapMode="none" selectable={false}>{crop("… more of this output has it · close the search and open this row to read it all", Math.max(8, inner - 4))}</text> : null}
    </box> : null}
    {open && !item.output && !item.diff && item.input && !running && !code ? <box paddingLeft={2} marginBottom={1}><text fg={c.faint} wrapMode="char">{clipLines(typeof item.input === "string" ? item.input : JSON.stringify(item.input, null, 2), 14).text}</text></box> : null}
  </box>
}

/** Rogue Scientist's "go on" to an agent it keeps working, in a few words for the person: the goal when there is one, and the time left. */
export function keepShort(text: string): string | undefined {
  if (!text.startsWith(KEEP_OPENING)) return undefined
  const goal = /The goal the person set: (.*?)[.!?] (?:Rogue Scientist ends|Go on)/s.exec(text)?.[1] ?? /The goal the person set: (.*?)[.!?](?: |$)/s.exec(text)?.[1]
  const left = /Left: ([^.]*?)(?: and [^.]*)?\./.exec(text)?.[1]
  const last = text.includes("This is the last turn you are asked for")
  return [goal ? `work at the goal: ${goal}` : "go on with the next step", last ? "the last turn" : left ? `${left} left` : ""].filter(Boolean).join(" · ")
}

export const ItemView = memo(function ItemView({ item, expanded, full, selected, width, onToggle, pendingPermission, find, current, delegation, lead, outcome, folded, plan, cwd, agent, attached, inCard, repeat, oldBoard, oldBrief, work, won, headless, views, survey, bests }: RowProps) {
  const c = useTheme()
  const framed = useContext(PaneFramedContext)
  const inner = Math.max(10, width - 4)
  const match = !!find
  switch (item.kind) {
    case "user": {
      const collab = item.source === "collab"
      // what Rogue Scientist carried between agents is drawn as what it is; while searching it is rows of text like everything else
      const carried = find ? undefined : handoffOf(item)
      if (carried && "task" in carried) return <TaskCard id={item.id} from={item.from} task={carried.task} ts={item.ts} width={width} open={expanded} selected={selected} onPress={() => onToggle(item.id)} />
      if (carried) return <ResultsCard id={item.id} from={item.from} rows={carried.report.rows} extra={carried.report.extra} delegation={delegation} ts={item.ts} width={width} open={expanded} selected={selected} onPress={() => onToggle(item.id)} cwd={cwd} />
      const handoff = collab ? presentHandoff(item.text) : undefined
      // What Rogue Scientist says to an agent it keeps at a goal is not conversation. The first of them carries the goal the
      // person typed, and that is a row, as what the person wrote. Every "go on" after it is nothing here: three bars
      // reading "Rogue Scientist told GPT…" looked like three agents, and how the goal stands is in the brief on the Board.
      const keep = collab && !find ? keepShort(item.text) : undefined
      const goal = keep && item.text.includes("the person set a goal") ? /The goal the person set: (.*?)[.!?] (?:Rogue Scientist ends|Go on)/s.exec(item.text)?.[1] ?? /The goal the person set: (.*?)[.!?](?: |$)/s.exec(item.text)?.[1] : undefined
      if (keep && !goal) return <box id={item.id} flexShrink={0} />
      if (repeat && !expanded && !find && item.from === NAME) return <box id={item.id} flexShrink={0} />
      const room = Math.max(10, width - 2 - MARK_W - 1)
      const press = { onMouseDown: (e: any) => { if (e.button === 0) { e.stopPropagation(); onToggle(item.id) } } }
      // The same request again is one row: who sent it, and the numbers in it that are new.
      if (repeat && !expanded && !find) return <box id={item.id} flexShrink={0} marginTop={1} height={1} paddingLeft={2} paddingRight={1} backgroundColor={selected ? c.raised : undefined} {...press}>
        <text wrapMode="none" selectable={false}><span fg={c.muted}>{"↳ "}</span><span fg={c.muted}>{crop(`from ${item.from ?? "another agent"}, as before  ${repeatLine(repeat)}`, room)}</span></text>
      </box>
      // A long message is folded: a task handed to a helper can be fifty rows, and what the agent does with it is what the pane is for.
      const rows = find ? [] : goal ? wrapText(goal, room) : messageRows(item, width), folds = !goal && rows.length > MESSAGE_ROWS.from
      const said = find ? <FoundRows id={item.id} find={find} current={current} c={c} fg={c.text} />
        : folds && !expanded ? <box flexShrink={0}>
          {rows.slice(0, MESSAGE_ROWS.shown).map((row, i) => <text key={i} fg={c.text} wrapMode="none">{row || " "}</text>)}
          <FoldCue hidden={rows.length - MESSAGE_ROWS.shown} open={false} width={room - 2} selected={selected} />
        </box>
        : <box flexShrink={0}>
          {/* its rows are laid out here, broken at spaces: the terminal's own wrapping cut "28.077103561673063" after "28." */}
          {rows.map((row, i) => <text key={i} fg={c.text} wrapMode="none">{row || " "}</text>)}
          {folds || repeat ? <FoldCue hidden={0} open width={room - 2} selected={selected} /> : null}
        </box>
      // What the person wrote is the one row with a background (the best terminal agents all do this and nothing
      // else has one). A goal they set says that it is one, in a word; a message carried in says from whom.
      // in a frame the band keeps one column clear of the edge at each side, and its words stand where they stood
      // their own message is headed "You", as a reply is headed by its agent: who spoke is read at the left edge
      const own = !collab && !goal && !find
      return <box id={item.id} flexShrink={0} marginTop={1} marginLeft={framed ? 1 : 0} marginRight={framed ? 1 : 0} backgroundColor={c.raised} paddingLeft={framed ? 1 : 2} paddingRight={framed ? 0 : 1} paddingTop={own ? 0 : 1} paddingBottom={own ? 0 : 1} flexDirection="row" {...(folds || repeat ? press : {})}>
        <text width={MARK_W} flexShrink={0} wrapMode="none" selectable={false} fg={collab && !goal ? c.muted : c.accent} attributes={BOLD}>{collab && !goal ? "↳ " : own ? "▌ " : "› "}</text>
        <box flexGrow={1} flexShrink={1} minWidth={0}>
          {own ? <box height={1} flexDirection="row"><text fg={c.accent} attributes={BOLD} wrapMode="none" selectable={false} flexGrow={1}>You</text></box> : null}
          {goal ? <text fg={c.accent} attributes={BOLD} wrapMode="none" selectable={false}>Goal</text> : null}
          {collab && !goal ? <text fg={match ? c.warn : c.muted} attributes={BOLD} wrapMode="none">{`${handoff ? handoff.label + " " : ""}from ${item.from ?? "another agent"}`}</text> : null}
          {said}
        </box>
      </box>
    }
    case "assistant": {
      if (find) return <box id={item.id} flexShrink={0} marginTop={1} paddingLeft={1} paddingRight={1} border={["left"]} borderColor={c.warn}>
        <FoundRows id={item.id} find={find} current={current} c={c} fg={c.text} />
      </box>
      // A request for help is a thing of its own under what the agent said: who was asked, and how each stands.
      // Until Rogue Scientist has read the request (the reply is still arriving) it reads as a quotation, as before.
      const text = localLinks(delegation ? proseAround(item.text) : presentable(item.text), cwd)
      // the first sentence of a reply is its headline; while it still arrives it is plain, so that it does not change under the eye
      const prose = item.streaming ? text : withHeadline(text)
      const mark = agent ? agentMark(agent) : undefined, name = mark?.short ?? "Agent"
      const news = won ? "  ★ new best" : ""
      const ruleW = Math.max(0, width - 3 - MARK_W - Bun.stringWidth(name) - news.length - 1)
      return <box id={item.id} flexShrink={0}>
        {/* A reply is headed by the icon of the company whose model wrote it and the agent's short name, with a thin
            rule to the edge: whose words these are is seen with several models at work, and where a reply begins is
            seen in a long conversation. The person asked for the makers' real icons here (2026-12-12). A turn that
            brought a new best says so in the heading. No row of a conversation says the time of day: the person
            asked for none (2026-12-16), and a day that begins has its own rule. */}
        {prose && !headless ? <box flexShrink={0} marginTop={1} height={1} paddingLeft={2} paddingRight={1} flexDirection="row" {...(work ? { onMouseDown: (e: any) => { if (e.button === 0) { e.stopPropagation(); onToggle(work) } } } : {})}>
          <box width={MARK_W} height={1} flexShrink={0}>{agent ? <AgentIcon name={agent} /> : <text fg={c.agent} selectable={false}>●</text>}</box>
          <text wrapMode="none" selectable={false} flexShrink={0}>
            <span fg={c.text} attributes={BOLD}>{name}</span>
            {news ? <span fg={c.good}>{news}</span> : null}
            <span fg={c.border}>{" " + "─".repeat(ruleW)}</span>
          </text>
        </box> : null}
        {/* A reply begins with its agent's own mark in its own colour, so that whose words these are is seen with
            several models at work; a turn that brought a new best score has a star there. Pictures in that place
            were tried and read as a toy. Nothing under it says what the turn took (the person found a line of its commands
            and its duration a nuisance): a click on the reply opens what it ran. A reply that opens with a card has the
            card's own mark. */}
        {prose ? <box flexShrink={0} marginTop={headless ? 1 : 0} paddingLeft={2} paddingRight={1} flexDirection="row" {...(work ? { onMouseDown: (e: any) => { if (e.button === 0) { e.stopPropagation(); onToggle(work) } } } : {})}>
          <text width={MARK_W} flexShrink={0} wrapMode="none" selectable={false}>{"  "}</text>
          <box flexGrow={1} flexShrink={1} minWidth={0}><RichText content={prose} streaming={item.streaming} width={Math.max(10, width - 2 - MARK_W - 1)} oldBoard={oldBoard} oldBrief={oldBrief} /></box>
        </box> : null}
        {/* research paths are a card: each with whose model works on it, how far into its hour it is and how it stands */}
        {delegation ? (delegation.helpers.length && delegation.helpers.every(h => h.path) ? <PathsCard delegation={delegation} width={width} open={expanded} selected={selected} onPress={() => onToggle(item.id)} />
          : <DelegationCard delegation={delegation} lead={lead} width={width} open={expanded} selected={selected} onPress={() => onToggle(item.id)} />) : null}
        {outcome?.files.length ? <ChangedRow files={outcome.files} width={width} /> : null}
      </box>
    }
    case "reasoning": {
      const first = item.text.trim().split("\n")[0] ?? ""
      return <box id={item.id} flexShrink={0} paddingLeft={2} backgroundColor={selected ? c.raised : undefined}
        onMouseDown={e => { if (e.button === 0) { e.stopPropagation(); onToggle(item.id) } }}>
        <text wrapMode="none" selectable={false}><span fg={c.faint}>{"∴ "}</span><span fg={c.faint} attributes={ITALIC}>{expanded || find ? "Thinking" : crop(first.replace(/\*\*/g, ""), inner - 4)}</span></text>
        {find ? <box paddingLeft={2} paddingBottom={1}><FoundRows id={item.id} find={find} current={current} c={c} fg={c.muted} attributes={ITALIC} /></box>
          : expanded ? <box paddingLeft={2} paddingBottom={1}><text fg={c.muted} attributes={ITALIC} wrapMode="word">{clipLines(item.text, 60).text}</text></box> : null}
      </box>
    }
    case "tool": {
      if (delegation && !find) {
        const room = Math.max(10, width - 2 - MARK_W - 1)
        const card = delegation.helpers.length && delegation.helpers.every(h => h.path)
          ? <PathsCard delegation={delegation} width={width} open={expanded} selected={selected} onPress={() => onToggle(item.id)} />
          : <DelegationCard delegation={delegation} lead={lead} width={width} open={expanded} selected={selected} onPress={() => onToggle(item.id)} />
        return <box id={item.id} flexShrink={0}>
          {delegation.why ? <box flexShrink={0} marginTop={1} paddingLeft={2} paddingRight={1} flexDirection="row">
            <text width={MARK_W} flexShrink={0} wrapMode="none" selectable={false}>{"  "}</text>
            <box flexGrow={1} flexShrink={1} minWidth={0}>
              {wrapText(delegation.why, room).map((row, i) => <text key={i} fg={c.text} wrapMode="none">{row || " "}</text>)}
            </box>
          </box> : null}
          {card}
        </box>
      }
      return <ToolRow item={item} expanded={expanded} full={full} selected={selected} width={width} onToggle={onToggle} pendingPermission={pendingPermission} find={find} current={current} plan={plan} agent={agent} cwd={cwd} attached={attached} />
    }
    // What the turn's commands wrote, found in the directory. Under a turn's card it is part of the card.
    case "files": {
      if (inCard && !find) return null
      return <box id={item.id} flexShrink={0} paddingLeft={2} paddingRight={1}>
        {find ? <box flexDirection="row"><text fg={c.faint} flexShrink={0} selectable={false}>{"· "}</text><box flexGrow={1} flexShrink={1}><FoundRows id={item.id} find={find} current={current} c={c} fg={c.muted} /></box></box>
          : <text wrapMode="word" fg={c.muted}>{`· ${item.text}`}</text>}
      </box>
    }

    case "notice":
    {
      const room = Math.max(8, width - 2 - MARK_W - 1)
      // The literature survey the agent asked for is a card that says how it stands now, as a skill in use, and so are
      // the views from outside in a run of before 2026-12-15, when Rogue Scientist asked for them itself. The note's
      // own words open under it.
      if (item.level === "info" && !find && ((views && isViewsNote(item.text)) || (survey && isSurveyNote(item.text)))) {
        const who = surveyNoteWho(item.text)
        return <box id={item.id} flexShrink={0} backgroundColor={selected ? c.raised : undefined} onMouseDown={(e: any) => { if (e.button === 0) { e.stopPropagation(); onToggle(item.id) } }}>
          {views && isViewsNote(item.text) ? <ViewsCard views={views} width={width} /> : <SkillCard survey={survey!} who={who} width={width} />}
          {expanded ? <box paddingLeft={4} paddingRight={1} flexShrink={0}>{wrapText(item.text, room - 2).map((row, i) => <text key={i} fg={c.faint} wrapMode="none">{row}</text>)}</box> : null}
        </box>
      }
      // What Rogue Scientist says once, because something ended: the work it kept the agent at. Why, and how long it went on,
      // is the line under it; the whole account is a click away.
      const over = item.level === "info" && !find ? /^Rogue Scientist no longer keeps this agent working: ([\s\S]+?)\. It was asked to go on ([^:.]+)/.exec(item.text) : null
      if (over) {
        const reached = over[1]!.startsWith("the goal is reached")
        const lines = expanded ? wrapText(item.text, room - 2) : wrapText(`${over[1]!.replace(/\s*\([^)]*\)/g, "")} · asked to go on ${over[2]}`, room - 2)
        return <box id={item.id} flexShrink={0} marginTop={1} paddingLeft={2} paddingRight={1} backgroundColor={selected ? c.raised : undefined} onMouseDown={(e: any) => { if (e.button === 0) { e.stopPropagation(); onToggle(item.id) } }}>
          <text wrapMode="none" selectable={false}><span fg={reached ? c.good : c.warn}>{"◆ "}</span><span fg={reached ? c.good : c.warn} attributes={BOLD}>{crop(reached ? "The goal is reached" : "Rogue Scientist stopped keeping the agent at work", room)}</span></text>
          {lines.map((row, i) => <text key={i} wrapMode="none"><span fg={c.border}>{i ? UNDER : HANG}</span><span fg={c.faint}>{row}</span></text>)}
        </box>
      }
      // The same form for a goal that waits for the person: what the agent needs is the line under it.
      const waits = item.level === "info" && !find ? /^Rogue Scientist waits for you before it asks this agent to go on: the agent needs something from you \(([\s\S]+?)\)\. The (goal stays[^.]*)\./.exec(item.text) : null
      if (waits) {
        const lines = expanded ? wrapText(item.text, room - 2) : wrapText(`the agent needs ${waits[1]} · the ${waits[2]}`, room - 2)
        return <box id={item.id} flexShrink={0} marginTop={1} paddingLeft={2} paddingRight={1} backgroundColor={selected ? c.raised : undefined} onMouseDown={(e: any) => { if (e.button === 0) { e.stopPropagation(); onToggle(item.id) } }}>
          <text wrapMode="none" selectable={false}><span fg={c.warn}>{"◆ "}</span><span fg={c.warn} attributes={BOLD}>{crop("Rogue Scientist waits for you", room)}</span></text>
          {lines.map((row, i) => <text key={i} wrapMode="none"><span fg={c.border}>{i ? UNDER : HANG}</span><span fg={c.faint}>{row}</span></text>)}
        </box>
      }
      // a new best score is the one note of Rogue Scientist's that is news: it is marked and coloured as that, not as an aside
      const best = item.level === "info" && bestNote(item) !== undefined
      const fg = item.level === "error" ? c.error : item.level === "warn" ? c.warn : best ? c.good : c.faint, glyph = item.level === "error" ? "✗" : item.level === "warn" ? "!" : best ? "★" : "·"
      // A note that is not a warning is one row, and opens to the whole of it. The rows are laid out here, broken at
      // spaces: left to the terminal's own wrapping, "28.07710356" ended one row with "28." and began the next.
      const folds = !find && noticeFolds(item, width), shut = folds && !expanded
      // A new best, shut: the score, how far it moved from the best before it, and the last few bests as a small chart.
      const short = best && shut ? bestNote(item)! : "", value = short ? bestValue(short) : undefined
      if (short && value !== undefined) {
        // the best before it is the one this conversation saw, or the one the note itself names
        const was = Number(/ · was (-?[\d,]*\.?\d+)/.exec(short)?.[1]?.replace(/,/g, "") ?? NaN)
        const moved = bestMoved(value, bests?.before ?? (Number.isFinite(was) ? was : undefined)), chart = spark(bests?.last ?? [])
        const head = short.split(" · ")[0]!, rest = short.split(" · ").slice(1).filter(p => !/^was /.test(p)).join(" · ")
        const used = Bun.stringWidth(head) + (moved ? 2 + Bun.stringWidth(moved) : 0) + (chart ? 3 + chart.length : 0)
        return <box id={item.id} flexShrink={0} height={1} flexDirection="row" paddingLeft={2} paddingRight={1} marginTop={1} backgroundColor={selected ? c.raised : undefined} onMouseDown={(e: any) => { if (e.button === 0) { e.stopPropagation(); onToggle(item.id) } }}>
          <text wrapMode="none" selectable={false} flexGrow={1} flexShrink={1}>
            <span fg={c.good}>{"★ "}</span><span fg={c.good} attributes={BOLD}>{crop(head, room)}</span>
            {moved ? <span fg={c.good}>{"  " + moved}</span> : null}
            {chart && room - used >= 0 ? <span fg={c.good}>{"   " + chart}</span> : null}
            {rest && room - used >= 12 ? <span fg={c.faint}>{"   " + crop(rest, room - used - 3)}</span> : null}
          </text>
        </box>
      }
      // What Rogue Scientist says of itself is begun by its own icon: read at the left edge, it is not the agent's.
      const own = item.level === "info" && !best && !find
      const rows = shut ? [crop(noticeLine(item.text), room)] : wrapText(item.text, room)
      return <box id={item.id} flexShrink={0} paddingLeft={2} paddingRight={1} marginTop={item.level === "info" ? 0 : 1} backgroundColor={selected ? c.raised : undefined} flexDirection={own ? "row" : "column"}
        {...(folds ? { onMouseDown: (e: any) => { if (e.button === 0) { e.stopPropagation(); onToggle(item.id) } } } : {})}>
        {find ? <box flexDirection="row"><text fg={fg} flexShrink={0} selectable={false}>{glyph + " "}</text><box flexGrow={1} flexShrink={1}><FoundRows id={item.id} find={find} current={current} c={c} fg={fg} /></box></box>
          : own ? <>
            <box width={MARK_W} height={1} flexShrink={0}><OwnIcon /></box>
            <box flexGrow={1} flexShrink={1} minWidth={0}>{rows.map((row, i) => <text key={i} wrapMode="none" fg={shut ? c.muted : c.faint}>{row}</text>)}</box>
          </>
          : rows.map((row, i) => <text key={i} wrapMode="none"><span fg={fg}>{i ? "  " : glyph + " "}</span><span fg={best && !shut && i ? c.faint : fg} attributes={best && shut ? BOLD : 0}>{row}</span></text>)}
      </box>
    }
  }
})

/** What Rogue Scientist knows about a conversation beyond its entries, for the entries that show it. */
export interface Known {
  /** By the id of a request for help, and of the results that answered it. */
  delegations: Map<string, Delegation>
  /** By the id of the last answer of a finished turn. */
  outcomes: Map<string, Outcome>
  /** The entry that holds the agent's plan as it stands now. */
  planId?: string
  /** The agent of this conversation. */
  lead?: { name: string; detail?: string }
  /** The conversation's directory. */
  cwd?: string
  /** Its agent's process is attached, or another Rogue Scientist runs its turn: what runs in the background is reported on. See RowProps.attached. */
  attached?: boolean
  /** The conversations this one started, and the name of a service as the person knows it: for the card of the views from outside. */
  children?: SessionRecord[]
  nameOf?: (provider: string) => string
  /** The project's record of prior work: for the card of the literature survey. */
  prior?: PriorRow[]
}

/**
 * A model that keeps its reasoning to itself leaves an entry that says only that it reasoned. It says nothing a
 * person can use, and one stood between every two commands of a turn: it is not a row. While searching it is there
 * like everything else.
 */
// The sentence is written in src/providers/claude-model.ts ("did not give") and src/providers/codex-model.ts ("does
// not give"), and may go on to say how much there was: read to the end of its line, so that a clause added there
// does not bring the rows back (they came back on 2026-12-16, when ", only how much of it there was" was added).
const SAYS_NOTHING = /^Reasoned\b[^\n]*\nThis model (?:did|does) not give the text of its reasoning\b[^\n]*\s*$/
const saysNothing = keptFor((thought: Extract<Item, { kind: "reasoning" }>) => SAYS_NOTHING.test(thought.text))
const silent = (i: Item) => i.kind === "reasoning" && saysNothing(i)
const anySilent = keptSome(silent)
/** The entries without those, kept up to the entry that changed last (keptFold). */
const withoutSilent = keptFold<Item, { out: Item[] }, Item[]>({ start: () => ({ out: [] }), copy: s => ({ out: [...s.out] }), step: (s, i) => { if (!silent(i)) s.out.push(i) }, end: s => s.out })
export const shownInChat = (items: Item[]) => (anySilent(items) ? withoutSilent(items, undefined) : items)

/**
 * The rows a conversation is drawn in, newest last: its entries, with runs of quiet steps as one row each, and only
 * as many of the newest as `limit` entries make. `hidden` is how many entries are before them. While searching
 * every entry is a row, so that what is found can be shown where it is.
 */
export function transcriptRows(items: Item[], limit: number, o: { searching?: boolean; alone?: (id: string) => boolean; /** The last answers of the turns that have ended: the work of each is one row. */ ends?: ReadonlySet<string> } = {}): { rows: Array<Item | Steps>; hidden: number } {
  if (o.searching) { const rows = items.length > limit ? items.slice(items.length - limit) : items; return { rows, hidden: items.length - rows.length } }
  const all = quietRows(shownInChat(items), o.alone, o.ends)
  let shown = 0, from = all.length
  while (from > 0 && shown < limit) { from--; const row = all[from]!; shown += isSteps(row) ? row.items.length : 1 }
  // only what the rows before these hold: a note the chat never shows (a goal, which is on the Board) counted as
  // an earlier item, and a new conversation said "1 earlier item" above its first message (a live run, 2026-12-07)
  const size = (row: Item | Steps) => (isSteps(row) ? row.items.length : 1)
  return { rows: all.slice(from), hidden: all.slice(0, from).reduce((n, row) => n + size(row), 0) }
}
/**
 * The rows a conversation is drawn in, with what passed between two of the person's messages as one stretch each
 * (src/ui/kit/stretch.ts). `open` holds the stretches the person opened; one that holds something that `waits`
 * for them is drawn whatever they did. While searching there is no stretch: every entry is a row.
 */
export function conversationRows(items: Item[], limit: number, o: Parameters<typeof transcriptRows>[2] & { open?: ReadonlySet<string>; waits?: (id: string) => boolean } = {}): { rows: Array<Item | Steps | Stretch>; hidden: number } {
  if (o.searching) return transcriptRows(items, limit, o)
  return cutRows(stretchRows(quietRows(shownInChat(items), o.alone, o.ends)), limit, s => s.live || !!o.open?.has(s.id) || (!!o.waits && s.rows.some(r => !isSteps(r) && o.waits!(r.id))))
}
/** The id of the row a message or a reply has while it is one line of a stretch. */
export const lineId = (id: string) => `${id}.line`
/** How Rogue Scientist's two sentences of a best that stands begin: the note that other models were asked (src/collab/helpers.ts), and what it tells the agent (src/board/stood.ts). */
const PLATEAU_NOTE = /^The best score has hardly moved\. /, PLATEAU_SAID = /^The best score has hardly moved for /
/**
 * The rows of a stretch that are drawn, each with the line it is drawn as, if it is one. A message carried to the
 * agent `begins` a group: a blank row stands before it, so that what came in is told from what the agent then wrote.
 * A plateau is said once: the note that other models were asked is not a row where the message to the agent, which
 * says how long and from what to what, follows it.
 */
export function stretchLines(s: Stretch): Array<{ row: Item | Steps; line?: NonNullable<ReturnType<typeof lineOf>>; begins?: boolean }> {
  const newest = newestReply(s), rows = s.rows.slice(s.from)
  const said = (r: Item | Steps) => !isSteps(r) && r.kind === "user" && PLATEAU_SAID.test(r.text)
  const out: ReturnType<typeof stretchLines> = []
  rows.forEach((row, k) => {
    if (!isSteps(row) && row.kind === "notice" && PLATEAU_NOTE.test(row.text) && rows.slice(k + 1, k + 4).some(said)) return
    const line = row === newest ? undefined : lineOf(row)
    out.push({ row, line, begins: !!line && line.voice !== "agent" && out.length > 0 })
  })
  return out
}
/** The first row that is drawn, by the id it has on the screen. */
export function firstRowId(rows: Array<Item | Steps | Stretch>): string | undefined {
  const first = rows[0]
  if (!first || !isStretch(first) || !first.from) return first?.id
  const at = stretchLines(first)[0]
  return at ? (at.line ? lineId(at.row.id) : at.row.id) : first.id
}
/** The rows of a conversation that can be opened, in order: a run of steps, and each of its steps once it is open; a stretch, and each of its lines once it is open. */
export function selectableRows(rows: Array<Item | Steps | Stretch>, expanded: Set<string>, width: number, planId?: string, repeats?: Map<string, Repeat>): string[] {
  const one = (i: Item) => (i.id !== planId && expandable(i, width, repeats) ? [i.id] : [])
  const plain = (r: Item | Steps) => (isSteps(r) ? [r.id, ...(expanded.has(r.id) ? r.items.flatMap(one) : [])] : one(r))
  return rows.flatMap(r => {
    if (!isStretch(r)) return plain(r)
    if (!r.open) return [r.id]
    const lines = stretchLines(r)
    // what the turn of a reply ran is under the reply, and a reply that is one line has nothing under it
    const shut = new Set(lines.filter(l => l.line && !expanded.has(lineId(l.row.id))).map(l => l.row.id))
    return [...(r.live || r.mid ? [] : [r.id]), ...lines.flatMap(({ row, line }) => (isSteps(row) ? (row.turn && shut.has(row.turn) ? [] : plain(row)) : line ? [lineId(row.id), ...(shut.has(row.id) ? [] : one(row))] : one(row)))]
  })
}

/**
 * A stretch as one row: how long it was and what came in it. Opened, each message and each reply is one line under
 * it. What still goes on has a heading and no row to shut: it is what the person watches.
 */
export function StretchRow({ stretch: s, selected, width, onToggle, children }: { stretch: Stretch; selected: boolean; width: number; onToggle: (id: string) => void; children?: React.ReactNode }) {
  const c = useTheme()
  const head = s.live ? "Since then" : s.ms >= 1000 ? `${span(s.ms)} of work` : "Work"
  const says = stretchSays(s, Math.max(0, width - 3 - MARK_W - Bun.stringWidth(head)))
  const row = <text wrapMode="none" selectable={false} flexGrow={1} flexShrink={1}>
    <span fg={c.muted} attributes={BOLD}>{crop(head, Math.max(4, width - 3 - MARK_W))}</span>
    {says.map((p, i) => <React.Fragment key={i}><span fg={c.faint}>{" · "}</span>{p.best ? <><span fg={c.warn}>{"★ "}</span><span fg={c.good}>{p.text.slice(2)}</span></> : <span fg={c.faint}>{p.text}</span>}</React.Fragment>)}
  </text>
  // what came before the answer to the person stands under their message with no heading
  if (s.mid) return <box id={s.id} flexShrink={0} marginTop={1} paddingLeft={2}>{children}</box>
  return <box id={s.id} flexShrink={0}>
    {s.live ? <box height={1} marginTop={1} flexDirection="row" paddingLeft={2 + MARK_W} paddingRight={1}>{row}</box>
      : <box height={1} marginTop={1} flexDirection="row" paddingLeft={2} paddingRight={1} backgroundColor={selected ? c.raised : undefined} onMouseDown={e => { if (e.button === 0) { e.stopPropagation(); onToggle(s.id) } }}>
        <box width={MARK_W} flexShrink={0}><text selectable={false} fg={selected ? c.accent : c.muted}>{s.open ? "▾" : "▸"}</text></box>
        {row}
      </box>}
    {s.open ? <box flexShrink={0} paddingLeft={2}>{children}</box> : null}
  </box>
}

/**
 * A message or a reply as one line of a stretch: whose it is and how it begins. The icon says who spoke: the agent
 * and Rogue Scientist are not named beside it on every line, a research path and another agent are, since their
 * mark is the same for all of them. Opened, it is under this row as it always was.
 */
export const LineRow = memo(function LineRow({ id, voice, who, what, open, selected, width, onToggle, agent }: { id: string; voice: Voice; who: string; what: string; open: boolean; selected: boolean; width: number; onToggle: (id: string) => void; agent?: string }) {
  const c = useTheme()
  const own = agent ? agentMark(agent) : undefined
  const mark = voice === "agent" ? { glyph: own?.glyph ?? "●", color: own?.color ?? c.agent } : voice === "path" ? { glyph: "◇", color: c.agent } : voice === "roguescientist" ? { glyph: "◆", color: c.accent } : { glyph: "↳", color: c.muted }
  const name = voice === "agent" || voice === "roguescientist" ? "" : who, gap = name ? "  " : " "
  const room = Math.max(0, width - 3 - MARK_W - Bun.stringWidth(name) - gap.length)
  return <box id={id} flexShrink={0} height={1} flexDirection="row" paddingLeft={2} paddingRight={1} backgroundColor={selected ? c.raised : undefined} onMouseDown={e => { if (e.button === 0) { e.stopPropagation(); onToggle(id) } }}>
    <box width={MARK_W} height={1} flexShrink={0}>{voice === "agent" && agent ? <AgentIcon name={agent} /> : voice === "roguescientist" ? <OwnIcon /> : <text wrapMode="none" selectable={false} fg={mark.color}>{mark.glyph}</text>}</box>
    <text wrapMode="none" selectable={false} flexGrow={1} flexShrink={1}>
      {name ? <span fg={c.muted} attributes={BOLD}>{crop(name, Math.max(4, width - 3 - MARK_W))}</span> : null}
      <span fg={c.faint}>{open ? gap + "▾" : room >= 6 ? gap + crop(what, room) : ""}</span>
    </text>
  </box>
})

/**
 * A run of steps as one row: how many, of which kinds, and the last of them, which says where the agent has got to.
 * Opened, every step is under it as the row it always was.
 */
export const StepsRow = memo(function StepsRow({ steps, open, selected, width, onToggle, live = true, outcome, children }: { steps: Steps; open: boolean; selected: boolean; width: number; onToggle: (id: string) => void; /** Nothing has come after these steps yet: the last of them is where the agent has got to. */ live?: boolean; /** What the turn did, when these steps are all the work of a turn that has ended. */ outcome?: Outcome; children?: React.ReactNode }) {
  const c = useTheme()
  const changed = useMemo(() => (steps.turn && outcome ? toolsChanged(steps.items) : ""), [steps.items, steps.turn, !!outcome])
  const placeW = usePlaceWidth()
  // steps that all only read how the run stands say what they read: "Read  jobs ×2 · shares · the goal"
  const read = useMemo(() => { const tools = steps.items.filter((i): i is Tool => i.kind === "tool"), looks = tools.map(toolLooks); return !steps.turn && !steps.cut && tools.length && looks.every(l => l) ? looksSaid(looks.flat() as string[]) : "" }, [steps.items, steps.turn, steps.cut])
  // All the work of a finished turn: how long it took and how much it was, between what was asked and what was
  // answered. The commands, Rogue Scientist's notes on them and the files they wrote are under it, a click away.
  // What a turn that has ended ran is not a row: the reply is what is read, and a click on it opens this. With the
  // keyboard on it, it is the one line that says what the turn took. A turn that Rogue Scientist cut and took up again is the same.
  // What the turn changed in the run is the one thing of its work that stays in sight: the jobs it started, the
  // shares it gave, the directions it named. A turn that only read and computed leaves no row.
  if ((steps.turn && outcome && !changed) || steps.cut) { if (!open && !selected) return <box id={steps.id} flexShrink={0} /> }
  if (steps.turn && outcome && changed) {
    const failed = outcome.failed ? `${outcome.failed} ${outcome.failed === 1 ? "command" : "commands"} failed` : ""
    const room = Math.max(0, width - 5 - placedExtra(changed, placeW)), said = crop(changed, room)
    const failedShown = failed && room - Bun.stringWidth(said) >= failed.length + 3 ? failed : ""
    return <box id={steps.id} flexShrink={0}>
      <box height={1} flexDirection="row" paddingLeft={2} paddingRight={1} backgroundColor={selected ? c.raised : undefined} onMouseDown={e => { if (e.button === 0) { e.stopPropagation(); onToggle(steps.id) } }}>
        <box width={MARK_W} flexShrink={0}><text selectable={false} fg={selected ? c.accent : c.agent}>{open ? "▾" : "▸"}</text></box>
        <Placed text={said} fg={c.muted} room={room + placedExtra(said, placeW)} />
        <text wrapMode="none" selectable={false} flexGrow={1} flexShrink={1}>
          {failedShown ? <><span fg={c.faint}>{" · "}</span><span fg={c.warn}>{failedShown}</span></> : null}
        </text>
      </box>
      {open ? children : null}
    </box>
  }
  if (steps.turn && outcome) {
    const bests = steps.items.filter(i => i.kind === "notice" && bestNote(i) !== undefined).length
    const wrote = outcome.written ? writtenCount(outcome.written.text) : 0
    const head = outcome.elapsedMs >= 1000 ? `Worked ${span(outcome.elapsedMs)}` : "Worked"
    const said = [outcomeLine(outcome), bests ? `${bests} new ${bests === 1 ? "best" : "bests"}` : "", wrote ? `${wrote} ${wrote === 1 ? "file" : "files"} written` : ""].filter(Boolean).join(" · ")
    return <box id={steps.id} flexShrink={0}>
      <box height={1} flexDirection="row" paddingLeft={2} paddingRight={1} backgroundColor={selected ? c.raised : undefined} onMouseDown={e => { if (e.button === 0) { e.stopPropagation(); onToggle(steps.id) } }}>
        <box width={MARK_W} flexShrink={0}><text selectable={false} fg={selected ? c.accent : c.faint}>{open ? "▾" : "▸"}</text></box>
        <text wrapMode="none" selectable={false} flexGrow={1} flexShrink={1}>
          <span fg={outcome.failed ? c.warn : c.faint}>{head}</span>
          <span fg={c.faint}>{crop(said ? "  " + said : "", Math.max(0, width - 5 - Bun.stringWidth(head)))}</span>
        </text>
      </box>
      {open ? children : null}
    </box>
  }
  const sum = stepsSummary(steps)
  const took = sum.ms >= 1000 ? span(sum.ms) : ""
  const cutBests = steps.cut ? steps.items.filter(i => i.kind === "notice" && bestNote(i) !== undefined).length : 0
  const head = steps.cut ? (steps.times ? `${steps.times} turns ended early` : "Ended early") : read ? "Read" : `${sum.count} steps`
  const said = steps.cut ? [`${sum.count} steps`, cutBests ? `${cutBests} new ${cutBests === 1 ? "best" : "bests"}` : ""].filter(Boolean).join(" · ")
    : read ? crop(read, Math.max(0, width - 5 - 6 - (took ? took.length + 1 : 0)))
    : [sum.kinds, sum.bySub ? `${sum.bySub} by subagents` : ""].filter(Boolean).join(" · ")
  const failed = sum.failed ? `${sum.failed} failed` : ""
  const room = Math.max(0, width - 5 - (took ? took.length + 1 : 0))
  const saidShown = Bun.stringWidth(head) + 2 + Bun.stringWidth(said) <= room ? said : ""
  let left = room - Bun.stringWidth(head) - (saidShown ? 2 + Bun.stringWidth(saidShown) : 0)
  const failedShown = failed && left >= failed.length + 3 ? failed : ""
  left -= failedShown ? failedShown.length + 3 : 0
  // once the agent has gone on, the command it ran last is no longer where it is: the row then says how many and how long
  const last = live && !open && !read && sum.last && left >= 14 ? crop(`last: ${flat(calmTitle(sum.last))}`, left - 3) : ""
  return <box id={steps.id} flexShrink={0}>
    <box height={1} flexDirection="row" paddingLeft={2} paddingRight={1} backgroundColor={selected ? c.raised : undefined} onMouseDown={e => { if (e.button === 0) { e.stopPropagation(); onToggle(steps.id) } }}>
      <box width={MARK_W} flexShrink={0}><text selectable={false} fg={selected ? c.accent : c.faint}>{open ? "▾" : "▸"}</text></box>
      <text wrapMode="none" selectable={false} flexGrow={1} flexShrink={1}>
        <span fg={c.faint}>{head}</span>
        {saidShown ? <span fg={c.faint}>{"  " + saidShown}</span> : null}
        {failedShown ? <><span fg={c.faint}>{" · "}</span><span fg={c.warn}>{failedShown}</span></> : null}
        {last ? <span fg={c.faint}>{"   " + last}</span> : null}
      </text>
      {took ? <text wrapMode="none" selectable={false} fg={c.faint} flexShrink={0}>{" " + took}</text> : null}
    </box>
    {open ? children : null}
  </box>
})

/** When a row of the conversation was: an entry's own time, the first of a run of steps, the first of a stretch. */
const partTs = (r: Item | Steps | Stretch): number | undefined => (isStretch(r) ? (r.rows[r.from] ?? r.rows[0]) && partTs((r.rows[r.from] ?? r.rows[0])!) : isSteps(r) ? r.items[0]?.ts : r.ts)
/** The day that begins, as a thin rule with its date in the middle. */
function DayRule({ ts, width }: { ts: number; width: number }) {
  const c = useTheme()
  const words = `  ${dayOf(ts)}  `, room = Math.max(0, width - 3 - words.length), left = Math.floor(room / 2)
  return <box flexShrink={0} height={1} marginTop={1} paddingLeft={2} paddingRight={1}>
    <text wrapMode="none" selectable={false}><span fg={c.border}>{"─".repeat(left)}</span><span fg={c.muted}>{words}</span><span fg={c.border}>{"─".repeat(room - left)}</span></text>
  </box>
}

/** Render a transcript window. Older items stay out of the tree until asked for. */
export function Transcript({ items, expanded, full, selectedId, width, onToggle, pendingIds, limit, onShowEarlier, finds, currentHit, known }: {
  items: Item[]; expanded: Set<string>; full?: Set<string>; selectedId?: string; width: number; onToggle: (id: string) => void; pendingIds: Set<string>
  limit: number; onShowEarlier: () => void
  /** While searching: the items that have what is searched for, and the occurrence being looked at. */
  finds?: Map<string, ItemFind>; currentHit?: Hit
  known?: Known
}) {
  const c = useTheme()
  const waiting = [...pendingIds].join()
  const ends = useMemo(() => new Set(known?.outcomes.keys() ?? []), [known?.outcomes])
  // only the stretches among what is open decide the rows: opening a command must not group the conversation again
  const opened = useMemo(() => [...expanded].filter(id => id.endsWith(".stretch")).join(), [expanded])
  const { rows: parts, hidden } = useMemo(() => conversationRows(items, limit, { searching: !!finds, alone: id => pendingIds.has(id) || id === known?.planId, ends, open: new Set(opened ? opened.split(",") : []), waits: id => pendingIds.has(id) }), [items, limit, !!finds, waiting, known?.planId, ends, opened])
  // every row that is drawn, those of the stretches among them
  const rows = useMemo(() => parts.flatMap(r => (isStretch(r) ? (r.open ? r.rows.slice(r.from) : []) : [r])), [parts])
  // the turns whose work is one row: that row says what the turn did, so no line under the answer says it again
  const grouped = useMemo(() => new Set(rows.flatMap(r => (isSteps(r) && r.turn ? [r.turn] : []))), [rows])
  // the files a turn's commands wrote that its card already shows
  const carded = useMemo(() => new Set([...(known?.outcomes ?? [])].flatMap(([, o]) => (o.written ? [o.written.id] : []))), [known?.outcomes])
  // what each ended turn ran, by the turn's last answer: it is drawn under that answer, when the answer is clicked
  const workOf = useMemo(() => new Map(rows.flatMap(r => (isSteps(r) && r.turn ? [[r.turn, r] as const] : []))), [rows])
  const repeats = useMemo(() => repeatedRequests(items), [items])
  // the reply whose board the pane beside the conversation shows: the boards handed over before it are no longer drawn anywhere
  const boardId = useMemo(() => latestBoard(items)?.itemId, [items])
  const briefId = useMemo(() => latestBrief(items)?.itemId, [items])
  // each note of a new best, with the best before it and the last few with it
  const bestsOf = useMemo(() => bestsBefore(items), [items])
  const own = (item: Item) => {
    if (item.kind !== "notice" || item.level !== "info" || finds) return {}
    if (known?.children && isViewsNote(item.text)) { const at = item.ts, kids = known.children, nameOf = known.nameOf ?? ((p: string) => p); return viewsOf(kids, at, Date.now(), nameOf).length ? { views: (now: number) => viewsOf(kids, at, now, nameOf) } : {} }
    if (known?.prior && isSurveyNote(item.text)) { const survey = surveyCard(known.prior, item.ts); return survey ? { survey } : {} }
    return {}
  }
  const view = (item: Item, w = width, headless = false) => <ItemView key={item.id} item={item} headless={headless} bests={bestsOf.get(item.id)} {...own(item)} expanded={expanded.has(item.id)} full={full?.has(item.id)} selected={item.id === selectedId} width={w} onToggle={onToggle}
    pendingPermission={pendingIds.has(item.id)} find={finds?.get(item.id)} current={currentHit?.itemId === item.id ? currentHit.n : undefined}
    delegation={known?.delegations.get(item.id)} lead={known?.delegations.has(item.id) ? known.lead : undefined} outcome={known?.outcomes.get(item.id)} folded={grouped.has(item.id)} plan={known?.planId === item.id} cwd={known?.cwd} agent={known?.lead?.name}
    attached={known?.attached} inCard={carded.has(item.id)} repeat={repeats.get(item.id)} work={workOf.get(item.id)?.id} won={workOf.get(item.id)?.items.some(i => i.kind === "notice" && bestNote(i) !== undefined)} oldBoard={item.kind === "assistant" && boardId !== undefined && item.id !== boardId} oldBrief={item.kind === "assistant" && briefId !== undefined && item.id !== briefId} />
  return <>
    {hidden > 0 ? <box flexShrink={0} paddingLeft={2} height={1} onMouseDown={e => { if (e.button === 0) onShowEarlier() }}>
      <text fg={c.agent} selectable={false} wrapMode="none">{crop(`↑ ${hidden} earlier ${hidden === 1 ? "item" : "items"} · click or PgUp for more`, Math.max(8, width - 3))}</text>
    </box> : null}
    {parts.map((part, n) => {
      const steps = (r: Steps, w: number) => <StepsRow key={r.id} steps={r} open={expanded.has(r.id)} selected={r.id === selectedId} width={w} onToggle={onToggle} live={r === rows[rows.length - 1]} outcome={r.turn ? known?.outcomes.get(r.turn) : undefined}>{expanded.has(r.id) ? r.items.map(i => view(i, w)) : null}</StepsRow>
      const plain = (row: Item | Steps, w: number, headless = false) => {
        if (isSteps(row)) return row.turn && workOf.has(row.turn) ? null : steps(row, w)
        const ran = workOf.get(row.id)
        return ran ? <React.Fragment key={row.id}>{view(row, w, headless)}{steps(ran, w)}</React.Fragment> : view(row, w, headless)
      }
      // between two days, the day that begins: a long run is read by its days
      const ts = partTs(part), before = n > 0 ? partTs(parts[n - 1]!) : undefined
      const day = ts !== undefined && (before !== undefined ? !sameDay(ts, before) : hidden === 0 && !sameDay(ts, Date.now())) ? <DayRule key={`day-${ts}`} ts={ts} width={width} /> : null
      if (!isStretch(part)) return day ? <React.Fragment key={`d-${part.id}`}>{day}{plain(part, width)}</React.Fragment> : plain(part, width)
      // under a stretch everything stands two columns in: a message and a reply as one line that opens to what it
      // always was, the rest (a command that runs, a note, the agent's newest words) as it always was
      const w = Math.max(20, width - 2)
      return <React.Fragment key={part.id}>{day}<StretchRow stretch={part} selected={part.id === selectedId} width={width} onToggle={onToggle}>
        {part.open ? stretchLines(part).map(({ row, line, begins }, k, all) => {
          // a stretch that passes midnight says so where it does
          const at = partTs(row), prior = k > 0 ? partTs(all[k - 1]!.row) : undefined
          const turned = at !== undefined && prior !== undefined && !sameDay(at, prior) ? <DayRule key={`day-${at}`} ts={at} width={w} /> : null
          if (!line || isSteps(row)) return turned ? <React.Fragment key={`d-${row.id}`}>{turned}{plain(row, w)}</React.Fragment> : plain(row, w)
          const id = lineId(row.id), open = expanded.has(id)
          return <React.Fragment key={id}>
            {turned}
            {begins ? <box height={1} flexShrink={0} /> : null}
            <LineRow id={id} voice={line.voice} who={line.who} what={line.what} open={open} selected={id === selectedId} width={w} onToggle={onToggle} agent={known?.lead?.name} />
            {open ? plain(row, w, true) : null}
          </React.Fragment>
        }) : null}
      </StretchRow></React.Fragment>
    })}
  </>
}

/** Plain-text export of a conversation. */
export function toMarkdown(title: string, meta: string, items: Item[]): string {
  const out = [`# ${title}`, "", meta, ""]
  for (const it of items) {
    if (it.kind === "user") out.push(`## ${it.source === "collab" ? `From ${it.from ?? "agent"}` : "User"}`, "", it.text, "")
    else if (it.kind === "assistant") out.push(`## Assistant`, "", it.text, "")
    else if (it.kind === "tool") out.push(`> **${it.toolKind}** ${it.by ? `(${it.by}) ` : ""}${it.subagent ? `subagent ${it.subagent.name}, ${it.subagent.state}: ` : ""}${titleOf(it)} (${it.status}${it.exitCode !== undefined ? `, exit ${it.exitCode}` : ""}${exitSays(it) ? `, ${exitSays(it)}` : ""}${it.job ? `, in the background: ${it.job.state}` : ""})`, "", ...(it.output ? ["```", it.output.length > 4000 ? `${it.output.slice(0, 2500)}\n… ${it.output.length - 4000} characters left out …\n${it.output.slice(-1500)}` : it.output, "```", ""] : []), ...(it.diff ? ["```diff", it.diff.slice(0, 8000), "```", ""] : []))
    else if (it.kind === "notice" || it.kind === "files") out.push(`> ${it.text}`, "")
  }
  return out.join("\n")
}
