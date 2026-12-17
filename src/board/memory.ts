/**
 * What was tried in a directory before. An experiment that is about one number writes its attempts to the score
 * file (src/ui/kit/board.ts), each with a few words on what it tried. Those files stay when the conversation that
 * wrote them is over, so the next agent to work there can be told what they hold: how many attempts, the best one
 * and what it was, and what the last ones tried. Without this every new conversation starts the search again from
 * nothing, and tries first what the one before it tried first.
 *
 * Read once, when a conversation is given its instructions. Every figure is counted from the rows, read the way the
 * judge and the board read them (readScoreFile): a row taken back, or disproved by the judge, is not the best and
 * is said to be so, and an attempt whose score is NaN was made and failed.
 */
import { readdirSync, statSync } from "node:fs"
import { join } from "node:path"
import { SCORE_FILE } from "../core/name"
import { outWords, outsideWords, rowLabels, type ScoreRow } from "./score"
import { precise, preciseAll } from "../core/format"
import { readScoreFile } from "./judge"
import { provenanceOf } from "./provenance"
import { provenanceLine } from "./provenance-text"
import { changedUnheard, pathEndedKey, shareOf, shareText, shareWritten, type PathEnded } from "../compute/share"
import { Store } from "../store/db"

/** A file larger than this is named and not read: instructions are written before the agent starts, and must not wait. */
const MOST_BYTES = 8 * 1024 * 1024
const MOST_FILES = 4, NOTE = 140
const stem = SCORE_FILE.replace(/\.jsonl$/, "")
/** The score file, and score files moved away under a name that begins the same way. */
export const isScoreFile = (name: string) => name === SCORE_FILE || (name.startsWith(`${stem}-`) && name.endsWith(".jsonl"))

interface Tried { n: number; score: number; note: string; out?: ScoreRow["out"]; outside?: ScoreRow["outside"]; none?: true }
const day = (ms: number) => { const d = new Date(ms), two = (n: number) => String(n).padStart(2, "0"); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}` }
const cut = (t: string) => { const one = t.replace(/\s+/g, " ").trim(); return one.length > NOTE ? `${one.slice(0, NOTE - 1)}…` : one }

/** What the score files of a directory say was tried there, as a paragraph for an agent. Undefined when there is none with a score in it. */
export function triedHere(cwd: string): string | undefined {
  let names: Array<{ name: string; mtime: number; size: number }>
  try {
    names = readdirSync(cwd).filter(isScoreFile).flatMap(name => { try { const st = statSync(join(cwd, name)); return st.isFile() && st.size > 0 ? [{ name, mtime: st.mtimeMs, size: st.size }] : [] } catch { return [] } })
  } catch { return undefined }
  names.sort((a, b) => b.mtime - a.mtime)
  const out: string[] = []
  for (const f of names.slice(0, MOST_FILES)) {
    if (f.size > MOST_BYTES) { out.push(`- ${f.name}, last written ${day(f.mtime)}: too large to sum up here (${precise(f.size)} bytes).`); continue }
    const read = readScoreFile(cwd, f.name)
    if (!read?.goal || !read.tried) continue
    const { goal, baseline, name } = read, top = read.best
    const rows: Tried[] = read.rows.map(r => ({ n: r.n, score: r.score, note: typeof r.row.note === "string" || typeof r.row.note === "number" ? cut(String(r.row.note)) : "", out: r.out, ...(r.outside ? { outside: r.outside } : {}), ...(r.none ? { none: true as const } : {}) }))
    const lower = goal === "min", better = (a: number, b: number) => (lower ? a < b : a > b)
    // the newest file is told in more detail: the three best attempts that differ in what they tried, and the last three
    const detail = out.length === 0
    const ranked = rows.filter(r => !r.out && Number.isFinite(r.score)).sort((a, b) => (lower ? a.score - b.score : b.score - a.score) || a.n - b.n)
    const best: Tried[] = []
    for (const r of ranked) { if (best.length >= (detail ? 3 : 1)) break; if (r.note && best.some(b => b.note === r.note)) continue; best.push(r) }
    const lastAll = detail ? rows.slice(-3).filter(r => !best.includes(r)) : []
    const last = lastAll.some(r => r.note || r.out) ? lastAll : []
    // a row that does not count is always said, so that nobody builds on it: the latest three, when not said above
    const outs = rows.filter(r => r.out && !last.includes(r)), named = outs.slice(-3)
    const shown = [...best, ...last, ...named]
    const outside = ranked.find(r => r.outside)
    const [topText, baseText, ownText, outsideText, ...texts] = preciseAll([top?.score, baseline, read.own?.score, outside?.score, ...shown.map(r => r.score)])
    const label = top?.outside ? " from outside" : outside ? " made here" : ""
    const other = !outside ? "" : top?.outside
      ? `. Best made here: ${ownText || "none yet"}`
      : `. Best from outside: ${outsideText}`
    const beaten = baseline === undefined || !top ? "" : better(top.score, baseline) ? `, which beats the baseline of ${baseText} by ${precise(lower ? baseline - top.score : top.score - baseline)}` : `, and the baseline of ${baseText} was not beaten`
    const failed = !read.failed ? "" : read.failed === read.tried ? ` ${read.tried === 1 ? "It failed: its score is" : "All of them failed: their scores are"} NaN or infinite.` : ` ${precise(read.failed)} of them failed: ${read.failed === 1 ? "its score is" : "their scores are"} NaN or infinite.`
    // one that gave no score did not fail, and is not said to have: a row with a note and no score is a trial that gave none
    const none = !read.unscored ? "" : read.unscored === read.tried ? ` ${read.tried === 1 ? "It has" : "None of them has a"}${read.tried === 1 ? " no" : ""} score.` : ` ${precise(read.unscored)} of them ${read.unscored === 1 ? "has" : "have"} no score.`
    out.push(`- ${f.name}, last written ${day(f.mtime)}: ${precise(read.tried)} ${read.tried === 1 ? "attempt" : "attempts"}${name ? ` at "${name}"` : ""}, ${lower ? "lower" : "higher"} is better.${none}${failed} ${top ? `The best is ${topText}${label}${beaten}${other}.` : "None has a score that counts."}`)
    const said = (r: Tried) => `row ${precise(r.n)}: ${r.none ? "no score" : texts[shown.indexOf(r)]}${r.note ? `, ${r.note}` : ""}${r.out ? ` (${outWords(r.out)})` : r.outside ? ` (${outsideWords(r.outside)})` : ""}`
    if (best.some(r => r.note)) out.push(`  ${best.length === 1 ? "The best attempt" : "The best attempts"}: ${best.map(said).join("; ")}.`)
    // where the best came from, as Rogue Scientist saw it written: which conversation and turn, and where the code it ran is kept
    const from = detail && top && f.name === SCORE_FILE ? provenanceOf(cwd, top) : undefined
    if (from) out.push(`  Where the best came from: ${provenanceLine(from, { at: true, where: true })}.`)
    if (last.length) out.push(`  The last ${last.length === 1 ? "attempt" : "attempts"}: ${last.map(said).join("; ")}.`)
    if (named.length) out.push(`  ${outs.length === 1 ? "A row that does not count" : "Rows that do not count"}: ${named.map(said).join("; ")}${outs.length > named.length ? `; and ${precise(outs.length - named.length)} more` : ""}.`)
    if (detail && !rows.some(r => r.note)) out.push("  No row says what it tried (there is no note in them).")
  }
  if (!out.length) return undefined
  return [`What was tried in this directory before, by the score files in ${cwd}:`, ...out,
    "Leave archived roguescientist-score-*.jsonl files intact. Other project files can change as the task requires.",
  ].join("\n")
}

/**
 * What others added to the score file after row `after`, in one line for a path that is at work, and the row the
 * file is read up to. A path is told what was tried when it starts; what the paths beside it try while it works it
 * saw only by reading the file again, so two of them could run the same experiment (the person saw, 2026-12-07,
 * that they might otherwise repeat the same mistakes and experiments). Said with the path's next compute
 * command, which is where a fact reaches an agent in the middle of a long turn. Each other author's best new
 * attempt is named, with what it tried; nothing is advised.
 */
export function addedByOthers(cwd: string, after: number, mine: string): { upTo: number; line?: string } {
  const read = readScoreFile(cwd)
  if (!read) return { upTo: after }
  const upTo = read.rows.reduce((most, r) => Math.max(most, r.n), 0)
  const by = (r: ScoreRow) => typeof r.row.path === "string" && r.row.path.trim() ? r.row.path.trim() : ""
  const added = read.rows.filter(r => r.n > after && by(r) !== mine)
  if (!added.length || !read.goal) return { upTo }
  const lower = read.goal === "min", better = (a: number, b: number) => (lower ? a < b : a > b)
  const bestOf = new Map<string, ScoreRow>()
  for (const r of added) { const had = bestOf.get(by(r)); if (!r.out && Number.isFinite(r.score) && (!had || better(r.score, had.score))) bestOf.set(by(r), r) }
  // with where it is from and what it breaks, as every place says a row that counts (rowLabels)
  const said = [...bestOf].slice(0, 6).map(([who, r]) => `${who ? `path "${who}"` : "the agent that leads"}: ${precise(r.score)}${rowLabels(r)}${typeof r.row.note === "string" && r.row.note.trim() ? ` (${cut(r.row.note)})` : ""}`)
  // a row of another measure neither failed nor was taken back: it is a number of something else. Nor did a note
  // with no score fail: counted here as failed, a path's note of what it observed read as a failed attempt
  const failed = added.filter(r => (r.out && r.out.by !== "measure") || (!r.out && !r.none && !Number.isFinite(r.score))).length
  const [best, own] = preciseAll([read.best?.score, read.own?.score])
  const origin = read.best?.outside ? ` from outside. Best made here: ${own || "none yet"}` : ""
  return { upTo, line: `Since your last compute command, ${precise(added.length)} ${added.length === 1 ? "attempt was" : "attempts were"} added to ${SCORE_FILE} by others${failed ? ` (${precise(failed)} failed or ${failed === 1 ? "does" : "do"} not count)` : ""}.${said.length ? ` The best new one of each: ${said.join("; ")}.` : ""}${read.best ? ` The best of all attempts is ${best}${origin}.` : ""}` }
}

/**
 * The three pieces of news a path hears when it checks compute or waits on a job: the agent that leads ended this
 * path, the agent that leads changed this path's compute share, and what other paths logged to the score file since
 * the path last checked. Shared between `roguescientist compute ...` and the `wait_for_job` tool so waiting inside
 * Rogue Scientist carries the same news as `compute wait`.
 */
export function pathNews(project: string, sessionId: string | undefined, opts: { skipShare?: boolean } = {}): string[] {
  if (!sessionId) return []
  const lines: string[] = []
  try {
    const store = new Store()
    try {
      const now = changedUnheard(store, sessionId)
      const over = store.get<PathEnded | null>(pathEndedKey(sessionId), null)
      if (over) lines.push(`The agent that leads ended this path${over.why ? `: ${over.why}` : ""}. Start nothing new on it, and report what you have.`)
      if (now && !opts.skipShare) lines.push(`The agent that leads changed this path's compute: it is now ${shareText(now.machines)}. Written as: ${shareWritten(now.machines)}.`)
      const held = shareOf(store, sessionId)
      if (held) {
        const key = `score:heard:${sessionId}`, heard = store.get<number | null>(key, null)
        const others = addedByOthers(project, heard ?? Number.MAX_SAFE_INTEGER, held.share.path)
        if (others.upTo !== heard) store.set(key, others.upTo)
        if (heard !== null && others.line) lines.push(others.line)
      }
    } finally { store.close() }
  } catch { /* roguescientist compute mine says it all the same */ }
  return lines
}

/** The same provenance rules apply to the lead and everyone writing to its ledger. */
const SCORE_RULES = `Record every attempt, including worse results. Give each a short --note describing the idea and outcome. Omit --score for unchanged files or no measurement. Use --score nan for a failed check. Use --extra JSON for diagnostics and judge fields.
Never rewrite, move or restart the ledger. Correct a row with --retracts N --note "why" (rows start at 1).
You may build on prior work. Label a checked external result held here with --origin outside --source "where". It counts toward the best. A copy or merge of external files stays external. For your own work derived from it, describe the change and source in the note. A reported number alone gets --origin reference --source "where" and never counts.`

export const SCORE_HINT = `## Score ledger
Use roguescientist score add in the project root for locked, validated appends to ${SCORE_FILE}. See roguescientist help score.
For the first measurement use --score VALUE --baseline VALUE --goal min --name METRIC --noise N --note "baseline". Use --goal max when higher is better.
Noise is the threshold for a real gain. Account for repeated runs and, on sampled data, variation of the paired difference on the same cases. Zero is only for exact, unsampled measures.
Keep the same --name and compare on the same workload. A new measure needs its own name, baseline, noise and reason. For multiple cases record the aggregate. In a long search record new bests and the final outcome.
${SCORE_RULES}`

/** A helper may be working outside the directory in which the ledger lives. */
export function helperScoreHint(askerCwd: string): string | undefined {
  try { const st = statSync(join(askerCwd, SCORE_FILE)); if (!st.isFile() || st.size === 0) return undefined } catch { return undefined }
  return `## Shared score ledger
The lead keeps the score of its experiment in ${join(askerCwd, SCORE_FILE)}. If measuring that score, use roguescientist score add from the project root (or --cwd DIR) with the same metric name.
${SCORE_RULES}`
}
