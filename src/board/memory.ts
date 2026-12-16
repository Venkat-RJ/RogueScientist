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
    const [topText, baseText, ...texts] = preciseAll([top?.score, baseline, ...shown.map(r => r.score)])
    const beaten = baseline === undefined || !top ? "" : better(top.score, baseline) ? `, which beats the baseline of ${baseText} by ${precise(lower ? baseline - top.score : top.score - baseline)}` : `, and the baseline of ${baseText} was not beaten`
    const failed = !read.failed ? "" : read.failed === read.tried ? ` ${read.tried === 1 ? "It failed: its score is" : "All of them failed: their scores are"} NaN or infinite.` : ` ${precise(read.failed)} of them failed: ${read.failed === 1 ? "its score is" : "their scores are"} NaN or infinite.`
    // one that gave no score did not fail, and is not said to have: a row with a note and no score is a trial that gave none
    const none = !read.unscored ? "" : read.unscored === read.tried ? ` ${read.tried === 1 ? "It has" : "None of them has a"}${read.tried === 1 ? " no" : ""} score.` : ` ${precise(read.unscored)} of them ${read.unscored === 1 ? "has" : "have"} no score.`
    out.push(`- ${f.name}, last written ${day(f.mtime)}: ${precise(read.tried)} ${read.tried === 1 ? "attempt" : "attempts"}${name ? ` at "${name}"` : ""}, ${lower ? "lower" : "higher"} is better.${none}${failed} ${top ? `The best is ${topText}${beaten}.` : "None has a score that counts."}`)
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
  // Only the score files are protected: told to "leave the other files as they are", Codex took it for every file of
  // the experiment, ran its search as an inline script and left RESULT.md saying the old best (Experiment 018)
  return [`What was tried in this directory before, by the score files in ${cwd}:`, ...out, `Read them before you choose what to try, so that you build on what is there and do not try again what they say did not help. Go on appending your own attempts to ${SCORE_FILE}: never rewrite or remove a row of it, and never move it away or begin it again. It is one record of every attempt made here, and a new way of measuring is said in the rows you append ("name", "baseline", and a note that says what changed). Leave the files of earlier names (roguescientist-score-*.jsonl) as they are. The experiment's other files, its programs and its results, are yours to change as the task asks. A row that turns out wrong is taken back by appending {"retracts": N, "note": "why"}, N being its row number in the file, counted from 1: it then no longer counts toward the best.`].join("\n")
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
  return { upTo, line: `Since your last compute command, ${precise(added.length)} ${added.length === 1 ? "attempt was" : "attempts were"} added to ${SCORE_FILE} by others${failed ? ` (${precise(failed)} failed or ${failed === 1 ? "does" : "do"} not count)` : ""}.${said.length ? ` The best new one of each: ${said.join("; ")}.` : ""}${read.best ? ` The best of all attempts is ${precise(read.best.score)}.` : ""}` }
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

/** What a helper is told about the score its asker keeps, when there is one: where it is and how to add to it. */
export function helperScoreHint(askerCwd: string): string | undefined {
  try { const st = statSync(join(askerCwd, SCORE_FILE)); if (!st.isFile() || st.size === 0) return undefined } catch { return undefined }
  return `The conversation that asked for you keeps the score of its experiment in ${join(askerCwd, SCORE_FILE)}: one JSON line for every attempt, which Rogue Scientist draws for the person as it grows. If your task has you try something and measure it by that score, append one line for each of your attempts in the form of the lines already there, with a "note" that says in a few words what you tried. Only append: never rewrite the file or remove a line. A line that turns out wrong is taken back with a line of its own, {"retracts": N, "note": "why"}, N being its row number in the file, counted from 1. An attempt that changed nothing (what there is to score is a file that was scored already) gets its note and no "score": the number is in the record already, and the check is not run again for it. What others have found (a published solution, a file of someone else's, public code) is knowledge like any other: take it, start from it and build on it. A result from outside that you hold and have checked as you check your own gets "origin": "outside" and "source": "where it is from" in its line: it counts like every attempt, and Rogue Scientist says beside it that it is from outside. What you made from it by work of your own is an attempt like any other, and its note says what it was made from. A number that was only reported, of which you hold nothing (a score on a leaderboard), gets "origin": "reference" and "source" instead: it is shown beside the work and is no result here.`
}
