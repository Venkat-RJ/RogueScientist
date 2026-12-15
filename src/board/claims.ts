/**
 * What an agent says it found, held against what it logged. A reply that ends a turn often states a result ("the
 * best is 2.1818 bits per character"); Rogue Scientist reads the score file the attempts were written to, so it can say when
 * a number given as the best or the score is in no row of that file, is the score of a row that no longer counts, or
 * is better than every attempt there. That is a fact about the reply and the file, not a judgement of the work: the
 * number may come from somewhere else, and the person decides.
 *
 * Only what is plainly a claim is taken, because a wrong warning costs more than a missed one: a number written with
 * a decimal point and four or more significant digits, outside code, that follows "best" or "score" closely with
 * nothing between them that names another measure ("the best train loss 0.5123" is not a claim about a validation
 * score), and that is of the size of the scores in the file. A number any row holds in any of its fields, or the
 * baseline, is backed by the file.
 */
import { SCORE_FILE } from "../core/name"
import { outWords, type ScoreRead } from "./score"
import { precise } from "../core/format"

/** A number as the reply wrote it. `percent`: with a % after it, which can stand for a share (91.23% for 0.9123). */
export interface Said { text: string; value: number; decimals: number; percent: boolean }
/** What is said about one number of a reply. `beyond`: it is better than every attempt that counts. */
export interface ClaimProblem { said: string; beyond: boolean; text: string }

/** Words that can stand between "best" and its number without naming another measure. */
const PLAIN = new Set(("is was are were be so far now yet still the a an of at to on in for with by from new overall final our my its this that " +
  "run row attempt try result results value score scores scored best baseline got get gets reached reaches achieved gives gave give stands remains came comes out " +
  "first second third last latest previous current top")
  .split(" "))
const KEY = /\b(best|score[sd]?)\b/gi
/** Just before "best" or "score": the figure that follows is taken over several attempts. */
const OVER_SEVERAL = /\b(average|averaged|avg|mean|median|typical|combined|total|sum|spread|range|std|deviation|variance)\s+(of\s+(the\s+)?)?(\w+\s+)?$/i
/**
 * Just before "best" or "score": the figure that follows is somebody else's, read from a leaderboard or a paper. "The
 * leading public score is 22.03512" named the competition's leaderboard, and was said to be better than every
 * attempt, which cost the one that leads a turn to answer (a live run, 2026-12-08).
 */
const OF_OTHERS = /\b(public|leaderboard|published|leading|winning|record|competitors?'?s?|others?'?|their)\s+(\w+\s+){0,2}$/i
const NUMBER = /(?<![\w.])(-?\d+\.\d+)(?!\w|\.\d)(\s*%)?/

const significant = (text: string) => text.replace(/[-.]/g, "").replace(/^0+/, "").length

/** The numbers a reply gives as the best or the score. `name` is the score's name in the file, whose words may stand between. */
export function claimed(reply: string, name?: string): Said[] {
  const prose = reply.replace(/```[\s\S]*?(```|$)/g, "").replace(/`[^`\n]*`/g, "")
  const named = new Set((name ?? "").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean))
  const out: Said[] = []
  for (const line of prose.split("\n")) {
    for (const k of line.matchAll(KEY)) {
      // the number that follows in the same sentence, a few words on at most
      const start = k.index! + k[0].length, after = line.slice(start, start + 60).split(/[;!?]|\.\s/)[0]!
      const m = NUMBER.exec(after)
      if (!m) continue
      // "The score is 3.6294 above the target" gives a distance, not a measured score.
      const suffix = line.slice(start + m.index + m[0].length)
      if (/^[*_]*\s+(?:(?:percentage\s+)?points?\s+)?(?:above|below|away from|short of|higher than|lower than|ahead of|behind)\b/i.test(suffix)) continue
      // A figure worked out over several attempts is no attempt's score: "reducing average best validation error
      // from 1.910% to 0.608%" compared two halves of a sweep, and was said to be in no row (Experiment 032).
      if (OVER_SEVERAL.test(line.slice(Math.max(0, k.index! - 24), k.index!))) continue
      if (OF_OTHERS.test(line.slice(Math.max(0, k.index! - 32), k.index!))) continue
      const between = after.slice(0, m.index).replace(/\([^)]*\)/g, " ").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)
      if (between.some(w => !PLAIN.has(w) && !named.has(w) && !/^\d+$/.test(w))) continue
      const text = m[1]!
      if (significant(text) < 4) continue
      out.push({ text, value: Number(text), decimals: text.split(".")[1]!.length, percent: !!m[2] })
    }
  }
  return out
}

/** Whether a number is the one written: the same to as many decimals as it was written with (as the judge compares, sameScore). */
function roundsTo(v: number, said: Said): boolean {
  if (!Number.isFinite(v)) return false
  const near = (to: number, decimals: number) => Math.abs(v - to) <= 0.5 * 10 ** -decimals * (1 + 1e-9)
  return near(said.value, said.decimals) || (said.percent && near(said.value / 100, said.decimals + 2))
}

/**
 * What to say about the numbers of a reply, the ones better than every attempt first. Each number once. Nothing when
 * the file holds no score.
 */
export function claimProblems(reply: string, read: Pick<ScoreRead, "rows" | "best" | "goal" | "baseline" | "name">): ClaimProblem[] {
  const finite = read.rows.filter(r => Number.isFinite(r.score))
  if (!finite.length) return []
  const sizes = finite.map(r => Math.abs(r.score)).filter(v => v > 0)
  const low = sizes.length ? Math.min(...sizes) / 10 : 0, high = sizes.length ? Math.max(...sizes) * 10 : Infinity
  const out: ClaimProblem[] = [], seen = new Set<string>()
  for (const said of claimed(reply, read.name)) {
    if (seen.has(said.text)) continue
    seen.add(said.text)
    // a number far from the size of every score is a measure of some other kind
    const value = [said.value, ...(said.percent ? [said.value / 100] : [])].find(v => Math.abs(v) >= low && Math.abs(v) <= high)
    if (value === undefined) continue
    if (read.baseline !== undefined && roundsTo(read.baseline, said)) continue
    // a number of another measure is a number the file holds: a reply that gives it claims nothing the file does not
    if (read.rows.some(r => (!r.out || r.out.by === "measure") && Object.values(r.row).some(v => typeof v === "number" && roundsTo(v, said)))) continue
    const shown = `${said.text}${said.percent ? "%" : ""}`
    const gone = read.rows.find(r => r.out && roundsTo(r.score, said))
    if (gone) { out.push({ said: shown, beyond: false, text: `The reply gives ${shown}, the score of row ${gone.n} of ${SCORE_FILE}, which no longer counts (${outWords(gone.out!)}).` }); continue }
    const best = read.best
    const there = best ? `the best there is ${precise(best.score)}, row ${best.n}` : `${finite.length} ${finite.length === 1 ? "row holds" : "rows hold"} a score`
    const beyond = !!best && !!read.goal && (read.goal === "min" ? value < best.score : value > best.score)
    out.push({ said: shown, beyond, text: beyond
      ? `The reply gives ${shown}, better than every attempt in ${SCORE_FILE} (${there}).`
      : `The reply gives ${shown}, which no row of ${SCORE_FILE} holds (${there}).` })
  }
  return out.sort((a, b) => Number(b.beyond) - Number(a.beyond))
}

/** What the agent is told about a result its reply gives that no attempt in the score file backs. */
export const claimText = (p: ClaimProblem) =>
  `Rogue Scientist: ${p.text.replace(/^The reply/, "Your reply")} Write the attempt that gave it to ${SCORE_FILE} as a row of its own, with what it tried, or say where the number comes from. The board, the judge and keeping you at work all read that file, not the reply.`
