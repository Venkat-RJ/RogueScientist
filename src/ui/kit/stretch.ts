import type { Item } from "../../core/types"
import { KEEP_OPENING } from "../../board/keep"
import { parseReport } from "../../collab/helpers"
import { bestInShort } from "../../board/provenance"
import { asksOf, isSteps, type Steps } from "./derive"
import { plainWords } from "./attempts"
import { flat } from "./layout"
import { NAME } from "../../core/name"

/**
 * The conversation is the person and the agent. In a run of research most of what an agent is given
 * is not the person's: reports of its paths, their requests for compute, what Rogue Scientist says about compute left
 * unused, paths that ended, a score that stands. In the run of 2026-12-09, 27 of the 683 messages the agent was
 * given were the person's and 23 of its 410 replies answered the person. Drawn alike, nobody could tell who spoke
 * to whom.
 *
 * So what the person wrote and the answer to it stay whole. All that passed after that answer, until the person
 * wrote again, is a stretch: one row that says how long it was and what came, and opens. What has passed since the
 * person last wrote is open, one line for each message and each reply, and the agent's newest words whole. Nothing
 * is left out and nothing stored changes: it is how the rows are grouped when they are drawn.
 */
type Row = Item | Steps
export interface Stretch {
  id: string
  rows: Row[]
  /** The person has not written since: it is still going on. */
  live: boolean
  /**
   * It came while the agent was still answering the person (a path reported before the answer was written): its
   * lines stand where they came, between the message and the answer, with no heading and nothing to shut.
   */
  mid?: boolean
  /** Its rows are drawn: it is going on, the person opened it, or something in it waits for them. */
  open: boolean
  /** Its rows from this one on are drawn. The ones before are with the earlier part of the conversation, not loaded. */
  from: number
  /** What it holds: replies of the agent, messages of its paths, of Rogue Scientist and of other agents, and new best scores. */
  replies: number; paths: number; roguescientist: number; others: number; bests: number
  /** From its first entry to its last. */
  ms: number
}
export const isStretch = (row: Row | Stretch): row is Stretch => "rows" in row

type User = Extract<Item, { kind: "user" }>
/** Rogue Scientist's "go on" to an agent it keeps at work: it is not drawn, and is no message to count. */
const goOn = (it: Item) => it.kind === "user" && it.source === "collab" && it.text.startsWith(KEEP_OPENING)
/** What the person wrote: typed here, or the goal they set, which Rogue Scientist carries to the agent and the conversation draws as theirs. */
export const ofPerson = (it: Item): boolean => it.kind === "user" && (it.source !== "collab" || (goOn(it) && it.text.includes("the person set a goal") && it.text.includes("The goal the person set: ")))
const isResults = (it: Item) => it.kind === "user" && it.source === "collab" && !!parseReport(it.text)

export type Voice = "agent" | "path" | "roguescientist" | "other"
/** Whose a message that was carried to the agent is: a research path's (also where Rogue Scientist passes its report on), Rogue Scientist's own, or another agent's. */
export function voiceOf(it: User): { voice: Exclude<Voice, "agent">; who: string } {
  const from = it.from ?? ""
  if (from.startsWith("path ")) return { voice: "path", who: from.slice(5) }
  const path = from === NAME ? /^Path "([^"]+)"/.exec(it.text)?.[1] : undefined
  if (path) return { voice: "path", who: path }
  return from === NAME ? { voice: "roguescientist", who: "Rogue Scientist" } : { voice: "other", who: from || "another agent" }
}

/**
 * A message or a reply as one line: whose it is and how it begins. Undefined for what is not said by anyone (a
 * command, a note) and for what is not drawn at all (Rogue Scientist's "go on", a reply with no words).
 */
export function lineOf(it: Row): { voice: Voice; who: string; what: string } | undefined {
  if (isSteps(it)) return undefined
  if (it.kind === "assistant") {
    const said = flat(plainWords(it.text.replace(/<roguescientist-delegate\s+[^>]*>[\s\S]*?(?:<\/roguescientist-delegate>|$)/g, "\n").replace(/<roguescientist-message\s+[^>]*>([\s\S]*?)(?:<\/roguescientist-message>|$)/g, "$1")).split("\n").find(l => l.trim()) ?? "")
    if (said) return { voice: "agent", who: "", what: said }
    const asks = asksOf(it), paths = asks.filter(a => a.path)
    if (asks.length) return { voice: "agent", who: "", what: paths.length === asks.length ? `asked for ${paths.length === 1 ? "a research path" : `${paths.length} research paths`}: ${paths.map(a => a.path).join(", ")}` : `asked ${asks.length === 1 ? asks[0]!.agent : `${asks.length} agents`} for help` }
    return it.text.includes("```roguescientist") ? { voice: "agent", who: "", what: "handed a board to Rogue Scientist" } : undefined
  }
  if (it.kind !== "user" || it.source !== "collab" || goOn(it)) return undefined
  const { voice, who } = voiceOf(it)
  const what = voice !== "path" ? it.text : it.text.replace(/^Path "[^"]+"(?: \([^)]*\))? /, "")
    .replace(/^reported and goes on with its next idea \([^)]*\)\. Its report, as it wrote it and not checked by anyone:\s*/, "reported: ")
    .replace(/^asks you for /, "asks for ")
  // a report can be thousands of characters and one line of it is drawn
  return { voice, who, what: flat(plainWords(what.slice(0, 600))) }
}

const entries = (rows: Row[]): Item[] => rows.flatMap(r => (isSteps(r) ? r.items : [r]))
const size = (row: Row) => (isSteps(row) ? row.items.length : 1)

function stretchOf(rows: Row[], live: boolean, mid = false): Stretch {
  const all = entries(rows)
  const s: Stretch = { id: `${rows[0]!.id}.stretch`, rows, live, ...(mid ? { mid } : {}), open: live || mid, from: 0, replies: 0, paths: 0, roguescientist: 0, others: 0, bests: 0, ms: all.length ? Math.max(0, all[all.length - 1]!.ts - all[0]!.ts) : 0 }
  for (const it of all) {
    if (it.kind === "assistant") { if (lineOf(it)) s.replies++ }
    else if (it.kind === "notice") { if (it.level === "info" && bestInShort(it.text) !== undefined) s.bests++ }
    else if (it.kind === "user" && it.source === "collab" && !goOn(it)) { const v = voiceOf(it).voice; if (v === "path") s.paths++; else if (v === "roguescientist") s.roguescientist++; else s.others++ }
  }
  return s
}

/**
 * The rows of a conversation with what passed between two of the person's messages as one stretch each. The answer
 * to the person is theirs: everything up to the agent's first words after their message, on to the next message
 * that is carried to the agent, and the results of the agents it asked while answering. What is carried to the
 * agent before it has said a word stands where it came, as lines: in the run of 2026-12-09 a path reported before
 * the answer five times of 27, and the answer must not go into the stretch with it. A conversation the person
 * never wrote in (a research path's own) has no stretch.
 */
export function stretchRows(rows: Row[]): Array<Row | Stretch> {
  const out: Array<Row | Stretch> = []
  let seen = false, answering = false, answered = false, run: Row[] = []
  const flush = (live: boolean) => {
    // nothing of it would be drawn (Rogue Scientist said "go on" and the agent has done nothing yet): there is no stretch to name
    if (run.length && run.some(r => isSteps(r) || !goOn(r))) out.push(stretchOf(run, live)); else out.push(...run)
    run = []
  }
  for (const row of rows) {
    if (!isSteps(row) && row.kind === "user") {
      if (ofPerson(row)) { flush(false); out.push(row); seen = true; answering = true; answered = false; continue }
      if (answering && !answered && !goOn(row) && !isResults(row)) {
        const before = out[out.length - 1]
        if (before && isStretch(before) && before.mid) out[out.length - 1] = stretchOf([...before.rows, row], false, true); else out.push(stretchOf([row], false, true))
        continue
      }
      if (seen && answered && !(answering && isResults(row))) answering = false
    }
    if (!seen || answering) { out.push(row); if (answering && !isSteps(row) && row.kind === "assistant" && lineOf(row)) answered = true } else run.push(row)
  }
  flush(true)
  return out
}

/** The agent's newest words in what is still going on: they are read whole, as the last thing said always was. */
export const newestReply = (s: Stretch): Item | undefined => (s.live ? (s.rows.findLast(r => !isSteps(r) && r.kind === "assistant" && !!lineOf(r)) as Item | undefined) : undefined)

/**
 * As many of the newest rows as `limit` entries make, newest last, and how many entries are before them. A stretch
 * that is shut is one row whatever it holds, so going back through a long run is quick; one that is drawn counts
 * every entry it holds and can be cut, its earlier rows then being with what is not loaded.
 */
export function cutRows(parts: Array<Row | Stretch>, limit: number, open: (s: Stretch) => boolean = s => s.live): { rows: Array<Row | Stretch>; hidden: number } {
  const back: Array<Row | Stretch> = []
  let shown = 0, i = parts.length, hidden = 0
  while (i > 0 && shown < limit) {
    const p = parts[--i]!
    if (!isStretch(p)) { shown += size(p); back.push(p); continue }
    if (!p.mid && !open(p)) { shown += 1; back.push(p.open ? { ...p, open: false } : p); continue }
    let from = p.rows.length
    while (from > 0 && shown < limit) shown += size(p.rows[--from]!)
    back.push({ ...p, open: true, from })
    if (from > 0) { hidden += p.rows.slice(0, from).reduce((n, r) => n + size(r), 0); break }
  }
  for (let k = 0; k < i; k++) { const p = parts[k]!; hidden += isStretch(p) ? p.rows.reduce((n, r) => n + size(r), 0) : size(p) }
  return { rows: back.reverse(), hidden }
}

/**
 * What a stretch says of itself, in the order it is drawn, cut to the room: a part is there whole or not at all, and
 * a new best is the last to go.
 */
export function stretchSays(s: Stretch, room: number): Array<{ text: string; best?: boolean }> {
  const n = (count: number, one: string, many: string) => `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`
  const all = [
    { on: s.replies, text: n(s.replies, "reply", "replies"), rank: 4 },
    { on: s.paths, text: `${s.paths.toLocaleString("en-US")} from paths`, rank: 1 },
    { on: s.roguescientist, text: `${s.roguescientist.toLocaleString("en-US")} from Rogue Scientist`, rank: 2 },
    { on: s.others, text: `${s.others.toLocaleString("en-US")} from other agents`, rank: 3 },
    { on: s.bests, text: `★ ${n(s.bests, "new best", "new bests")}`, rank: 0, best: true },
  ].filter(p => p.on > 0)
  const keep = new Set<number>()
  let left = room
  for (const p of [...all].sort((a, b) => a.rank - b.rank)) { const w = Bun.stringWidth(p.text) + 3; if (w <= left) { keep.add(p.rank); left -= w } }
  return all.filter(p => keep.has(p.rank)).map(p => ({ text: p.text, ...(p.best ? { best: true } : {}) }))
}
