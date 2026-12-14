/**
 * Directions: what minds from outside named as worth a look, each a row with who named it, which research paths
 * took it up and whether the one that leads set it aside. The person reads the rows on the Analytics page and the
 * one that leads reads the same rows from a command (roguescientist directions).
 *
 * Why it is kept: a view from outside reached the one that leads as prose, and what became of it was written
 * nowhere. In a run of 22 research paths and 28 views (2026-12-10), seven views named the physics of jamming and no
 * path was asked to try it, while every later task continued what had scored. A direction that many named and none
 * took looked the same in the record as one that was never named.
 *
 * All of it is read from what is kept already: the answers of the minds, and the share each path was given at its
 * start (which says the direction it took up). No model groups or judges anything here. Two minds are taken to name
 * one direction when the names they gave share half their words.
 */

/**
 * What every mind from outside is asked to end its answer with, so that each direction can be kept as a row: what
 * it named, and what it thought of and left out.
 *
 * The second half is there since a live run (Santa 2026, 2026-12-11): four minds named simulated annealing in their
 * thinking, nine times, and none of their answers had it. The thinking of a mind is read by nobody, so the search
 * that later moved the best was on no row, and every path went on taking only what was shorter. A mind is asked for
 * one direction or a few, and what it weighed against them is lost unless it is asked for that too.
 */
export const DIRECTION_FORM = "End your answer with one line for each direction you named, in exactly this form, the name in two to five words and the field it comes from in brackets: Direction: NAME (FIELD): one sentence on what would be tried. After those, one line for each other thing you thought of and did not name above, a method or an approach, in the same form with Left out in the place of Direction, as in: Left out: NAME (FIELD): one sentence on what it is."
/** Who a row is by where the one that leads added it itself (roguescientist directions add). */
export const BY_LEAD = "the one that leads"

export interface Named {
  name: string
  /** The field it comes from, as the mind said it. */
  field: string
  /** The one sentence on what would be tried. */
  said: string
  /** The mind that named it, and when its answer came. */
  by: string
  at: number
  /** The mind thought of it and left it out of what it named. */
  left?: true
  /** The service the mind was asked on and its model, where the record says. */
  provider?: string; model?: string
}
export interface Direction {
  /** A direction is known by the name it was first given. */
  name: string
  field: string
  said: string
  /** The minds that named it, the first of them first. */
  by: string[]
  first: number
  /** The research paths that took it up, by their names. */
  taken: string[]
  /** Every mind that had it left it out of what it named: it is a row all the same. */
  left?: true
  /** The services and models of the minds that had it, each once, where the record says. */
  from?: Array<{ provider: string; model?: string }>
  /**
   * Answered by the one that leads: set aside with its reason, or, with `done`, looked at by itself, with what that
   * showed. A lead ran five of 24 directions itself (a bootstrap over whole users, a count of requests with no
   * watch) and could only set them aside: "set aside: Executed centrally: 768 paired replicates" (a live run of
   * ShareChat, 2026-12-11). The record then said 19 were set aside.
   */
  aside?: { why: string; at: number; done?: true }
}
/** What the one that leads answered: the directions it set aside or looked at itself, by their keys. */
export type Asides = Record<string, { why: string; at: number; done?: true }>

const SMALL = new Set("a an and as at by for from in into of on or the to with via using use".split(" "))
/** The words of a name that tell names apart: lower case, no small words, a plural taken as its singular. */
export const nameWords = (name: string): string[] => [...new Set((name.toLowerCase().match(/[a-z0-9]+/g) ?? []).filter(w => !SMALL.has(w)).map(w => (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w)))]
/** What a direction is kept under: the words of its name in order. */
export const directionKey = (name: string) => nameWords(name).sort().join(" ")
/** Whether two names say one direction: they share half the words of both together. */
export function sameDirection(a: string, b: string): boolean {
  const x = nameWords(a), y = new Set(nameWords(b))
  if (!x.length || !y.size) return false
  const both = x.filter(w => y.has(w)).length
  return both / (x.length + y.size - both) >= 0.5
}

const LINE = /^[ \t>*#-]*\**\s*(Direction|Left[ -]out)\s*\**\s*:\s*\**\s*(.+?)\s*\**\s*\(([^()\n]{2,80})\)\s*\**\s*:\s*(.+?)\s*$/gim
/**
 * The directions an answer ends with, in the form the mind was asked for: those it named, and those it thought of
 * and left out. An answer without the form has none. Nothing of a line is cut: a row is read whole where it is opened.
 */
export function directionsIn(text: string): Array<{ name: string; field: string; said: string; left?: true }> {
  const out: Array<{ name: string; field: string; said: string; left?: true }> = []
  for (const m of text.matchAll(LINE)) {
    // The words said twice are said once: asked for a line "beginning with the words Left out: Left out: NAME", a
    // model wrote seven rows named "Left out: ..." (a live run, 2026-12-12).
    const left = !/^d/i.test(m[1]!), name = m[2]!.replace(/[*_`]/g, "").trim().replace(/^(?:(?:left[ -]out|direction)\s*:\s*)+/i, ""), field = m[3]!.replace(/[*_`]/g, "").trim(), said = m[4]!.replace(/[*_`]/g, "").trim()
    // the form itself, said back, is no direction
    if (!name || !nameWords(name).length || /^NAME$/i.test(name)) continue
    const had = out.find(o => directionKey(o.name) === directionKey(name))
    // named and left out in one answer: it was named
    if (had) { if (!left) delete had.left; continue }
    out.push({ name, field, said, ...(left ? { left: true as const } : {}) })
  }
  return out
}

/**
 * Rows by the words of their names, for finding the row a name means without reading every name again for every
 * name asked: which rows have each word, and the first row under each key. Two names say one direction only when
 * they share a word (sameDirection), so a name is set against the rows that share one with it and against no
 * other. With every row read anew for every name, the rows of a run of 507 named directions took 59 ms to make,
 * each time the Ideas pane and the Board looked (measured on a copy of the Santa 2026 run, 2026-12-14).
 */
function rowsByWords<T extends { name: string }>() {
  const rows: T[] = [], words: string[][] = []
  const having = new Map<string, number[]>(), byKey = new Map<string, number>()
  const read = new Map<string, string[]>()
  const wordsOf = (name: string) => { let w = read.get(name); if (!w) read.set(name, (w = nameWords(name))); return w }
  /** The rows a name is alike to (sameDirection), by where they stand, the first of them first. All of them, or the first one only. */
  const alike = (name: string, firstOnly = false): number[] => {
    const y = new Set(wordsOf(name)), out: number[] = []
    if (!y.size) return out
    const near = new Set<number>()
    for (const w of y) for (const i of having.get(w) ?? []) near.add(i)
    for (const i of [...near].sort((a, b) => a - b)) {
      const x = words[i]!
      let both = 0
      for (const w of x) if (y.has(w)) both++
      if (both / (x.length + y.size - both) >= 0.5) { out.push(i); if (firstOnly) break }
    }
    return out
  }
  return {
    rows,
    add(row: T) {
      const i = rows.push(row) - 1, w = wordsOf(row.name)
      words.push(w)
      for (const word of w) { const at = having.get(word); if (at) at.push(i); else having.set(word, [i]) }
      const key = [...w].sort().join(" ")
      if (!byKey.has(key)) byKey.set(key, i)
    },
    /** The first row a name is alike to. */
    first(name: string): T | undefined { const i = alike(name, true)[0]; return i === undefined ? undefined : rows[i] },
    /** The row a name means: the same words, or the one row it is alike to. */
    find(name: string): T | undefined {
      const key = [...wordsOf(name)].sort().join(" ")
      if (!key) return undefined
      const exact = byKey.get(key)
      if (exact !== undefined) return rows[exact]
      const near = alike(name)
      return near.length === 1 ? rows[near[0]!] : undefined
    },
  }
}

/**
 * The rows: what was named, in the order it was first named, with who named it, which paths took it up (`took`: a
 * path's name and the direction its request said it is from) and what was set aside.
 */
export function directionsOf(named: Named[], took: Array<{ path: string; from: string }>, asides: Asides = {}): Direction[] {
  const index = rowsByWords<Direction>(), rows = index.rows
  for (const n of [...named].sort((a, b) => a.at - b.at)) {
    const had = index.first(n.name)
    const from = n.provider ? { provider: n.provider, ...(n.model ? { model: n.model } : {}) } : undefined
    if (had) {
      if (!had.by.includes(n.by)) had.by.push(n.by)
      if (!n.left) delete had.left
      if (from && !had.from?.some(f => f.provider === from.provider && f.model === from.model)) had.from = [...(had.from ?? []), from]
      continue
    }
    index.add({ name: n.name, field: n.field, said: n.said, by: [n.by], first: n.at, taken: [], ...(n.left ? { left: true as const } : {}), ...(from ? { from: [from] } : {}) })
  }
  for (const t of took) { const row = index.find(t.from); if (row && !row.taken.includes(t.path)) row.taken.push(t.path) }
  for (const row of rows) { const aside = asides[directionKey(row.name)]; if (aside) row.aside = aside }
  return rows
}
/** The row a name means: the same words, or the one row it is alike to. */
export function findDirection<T extends { name: string }>(rows: T[], name: string): T | undefined {
  const index = rowsByWords<T>()
  for (const row of rows) index.add(row)
  return index.find(name)
}
/** Those with no answer yet: no path took them up and the one that leads did not set them aside. */
export const openDirections = (rows: Direction[]) => rows.filter(r => !r.taken.length && !r.aside)

const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`
/** How a row stands, in a few words. */
export function directionState(r: Direction): string {
  if (r.taken.length) return `taken by ${r.taken.length === 1 ? r.taken[0] : `${count(r.taken.length, "path")}: ${r.taken.join(", ")}`}`
  if (r.aside) return `${r.aside.done ? "looked at by the one that leads" : "set aside"}: ${r.aside.why}`
  return "no answer yet"
}
/** The first sentence of the rows and of the command. */
export function directionsHead(rows: Direction[]): string {
  if (!rows.length) return "No mind from outside has named a direction yet."
  const own = rows.some(r => r.by.includes(BY_LEAD)), left = rows.filter(r => r.left).length
  const taken = rows.filter(r => r.taken.length).length, done = rows.filter(r => !r.taken.length && r.aside?.done).length, aside = rows.filter(r => !r.taken.length && r.aside && !r.aside.done).length, open = rows.length - taken - done - aside
  return `${count(rows.length, "direction")} named by minds from outside${own ? " and by the one that leads" : ""}: ${taken} taken by a path, ${done ? `${done} looked at by the one that leads, ` : ""}${aside} set aside, ${open} with no answer yet.${left ? ` ${left === 1 ? "1 of them is one a mind" : `${left} of them are ones a mind`} thought of and left out of what it named.` : ""}`
}
/** Who a row is by, in words: how many minds, the one that leads, and whether it was left out of what they named. */
export function directionBy(r: Direction): string {
  // two models asked under one name (think-huggingface) are two minds: counted by their models where the record has them
  const minds = Math.max(r.by.filter(b => b !== BY_LEAD).length, r.from?.length ?? 0), lead = r.by.includes(BY_LEAD)
  const who = [minds ? count(minds, "mind") : "", lead ? BY_LEAD : ""].filter(Boolean).join(" and ")
  return r.left ? `thought of and left out by ${who}` : `${lead && !minds ? "added" : "named"} by ${who}`
}
/** One row as a sentence: its name and field, how many named it, and how it stands. */
export const directionRow = (r: Direction) => `${r.name}${r.field ? ` (${r.field})` : ""}: ${directionBy(r)} · ${directionState(r)}`
/** The whole of it as text, for the command: those with no answer first. */
export function directionsText(rows: Direction[]): string[] {
  if (!rows.length) return [directionsHead(rows)]
  const order = [...openDirections(rows), ...rows.filter(r => r.taken.length), ...rows.filter(r => !r.taken.length && r.aside?.done), ...rows.filter(r => !r.taken.length && r.aside && !r.aside.done)]
  return [
    directionsHead(rows), "",
    ...order.flatMap(r => [`- ${directionRow(r)}`, `    ${r.said} (${r.by.join(", ")})`]), "",
    'A research path takes one up with from="NAME" on its request. roguescientist directions done NAME "what it showed" says you looked at one yourself. roguescientist directions aside NAME "why" sets one aside. roguescientist directions add NAME "what would be tried" adds one of your own.',
  ]
}
/**
 * What a request for paths is held back for, as the order of the work has it: while directions have no answer, a
 * path that joins the line of work with the most attempts is not started. `joins` are the paths of the request that
 * do, and `line` says that line of work in words. Empty when nothing holds the request back.
 */
/**
 * The same for a best score that stands still: while it has not really moved since the plateau was said to the one
 * that leads, a path that joins the line of work with the most attempts is not started, whether or not a direction
 * waits for an answer. Until then that gate held only while directions had no answer, and one that led set seven of
 * nine aside and went on adding paths to one line: the sixth of them joined "141 attempts, 47% of all" while the
 * best moved in the seventh decimal (a live run, 2026-12-10). The person said yes to building all of the plan with
 * this in it. `stood` is what the record says of the best. Empty when nothing holds the request back.
 */
export function standingMissing(stood: { best: string; since: string; tries: number; moved: boolean; /** It stands by its pace (src/board/pace.ts). */ slow?: boolean } | undefined, joins: string[], line: string): string {
  if (!stood || !joins.length) return ""
  const which = joins.length === 1 ? `"${joins[0]}" joins` : `${joins.map(j => `"${j}"`).join(", ")} join`
  const fact = stood.moved ? `the best score has ${stood.slow ? "been slow" : "hardly moved"} since ${stood.since} and is ${stood.best}` : `the best score, ${stood.best}, has stood since ${stood.since}`
  return `${stood.slow ? "the pace of the best score back at what the way still to go needs (roguescientist goal says both)" : "a real gain of the best score"}, or a task of another line of work: ${fact}, after ${stood.tries === 1 ? "1 attempt" : `${stood.tries.toLocaleString("en-US")} attempts`}, and ${which} the line of work with the most attempts (${line}). While the best stands there, a path that joins that line is not started, also where it takes up a direction you added yourself; a path that takes up a direction a mind from outside named, with from="NAME", is`
}
export function directionsMissing(open: Direction[], joins: string[], line: string): string {
  if (!open.length || !joins.length) return ""
  const which = joins.length === 1 ? `"${joins[0]}" joins` : `${joins.map(j => `"${j}"`).join(", ")} join`
  return `an answer to ${open.length === 1 ? "the direction" : `the ${open.length} directions`} minds from outside named that no path has taken up and none has set aside (${open.map(r => r.name).join("; ")}): ${which} the line of work with the most attempts (${line}). A direction is taken up by a path with from="NAME" on its request, answered with what it showed where you looked at it yourself (roguescientist directions done NAME "what it showed"), or set aside with: roguescientist directions aside NAME "why"`
}
