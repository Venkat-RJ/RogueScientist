/**
 * The directions of a conversation that leads research, read from its record (board/directions.ts): what the minds
 * from outside named in their answers, which research paths took a direction up (the share a path was given at its
 * start says so) and which the one that leads set aside. The Analytics page, `roguescientist directions` and the order of the
 * work all read here, so that the person and the one that leads see one thing.
 */
import type { Store } from "../store/db"
import { lastAssistantText } from "../core/reduce"
import { sharesOf } from "../compute/share"
import { BY_LEAD, directionKey, directionsHead, directionsIn, directionsMissing, directionsOf, findDirection, openDirections, standingMissing, type Asides, type Direction, type Named } from "../board/directions"
import { kept } from "../board/keep"
import { bestScore } from "../board/goal"
import { sameStand, toldIs, type StoodTold } from "../board/stood"
import { goneOf, paceRound, paceWith } from "../board/plateau"
import { clockAt, precise } from "../core/format"
import { distances, lineFacts, lineTitle, linesOf } from "../board/lines"
import { readScoreFile } from "../board/judge"
import { linePaths } from "./lines"

/** A conversation that only thought for this one, by its title (THOUGHT in board/second.ts). */
const THOUGHT = /^↳ (fresh-mind|think-)/
const asidesKey = (leadId: string) => `directions:aside:${leadId}`
const ownKey = (leadId: string) => `directions:own:${leadId}`
/** How many conversations are read for what minds named: all of a run. A list of ideas has no number that ends it. */
const ALL = 1_000_000
/** How near a new task has to be to an earlier one to count as more of the same: they share more than half of what their words weigh (0 the same words, 1 none in common). */
const ALIKE = 0.5
/** What an answer named, by its conversation and when it was last written: an answer that stands is read once. */
const read = new Map<string, Array<{ name: string; field: string; said: string; left?: true }>>()

/** Every direction a mind from outside named for this conversation, from the answers that were given whole. */
export function namedFor(store: Store, leadId: string): Named[] {
  const out: Named[] = []
  for (const r of store.sessions(ALL)) {
    if (r.parentId !== leadId || !THOUGHT.test(r.title)) continue
    const at = Math.max(r.createdAt, r.updatedAt ?? 0), key = `${r.id}:${at}`
    let found = read.get(key)
    if (!found) {
      try {
        // of a mind that was ended at its time the half that had come is no answer
        found = store.events({ sessionId: r.id, type: "turn.completed", limit: 1 }).length ? directionsIn(lastAssistantText(store.lastItems(r.id, 40))) : []
      } catch { found = [] }
      read.set(key, found)
    }
    const by = r.title.replace(/^↳ /, "").split(" · ")[0]!.trim()
    for (const d of found) out.push({ ...d, by, at, provider: r.provider, ...(r.model ? { model: r.model } : {}) })
  }
  // and what the one that leads added itself (addOwn)
  try { out.push(...(store.get<Named[] | null>(ownKey(leadId), null) ?? [])) } catch { /* the rows of the minds are said without them */ }
  return out
}
/**
 * A direction the one that leads adds itself: a row like any other, with no answer until a path takes it up or it
 * is set aside. Until this the one that led could answer the rows of others and write none: what it thought of
 * between two rounds of minds was in its own conversation and nowhere else. `had` where the name means a row that
 * is there already, which is then given back as it is.
 */
export function addOwn(store: Store, leadId: string, name: string, said: string, now = Date.now()): { row: Direction; had: boolean } | undefined {
  const clean = name.replace(/\s+/g, " ").trim()
  if (!directionKey(clean)) return undefined
  const before = findDirection(directionsFor(store, leadId), clean)
  if (before) return { row: before, had: true }
  store.atomic(() => store.set(ownKey(leadId), [...(store.get<Named[] | null>(ownKey(leadId), null) ?? []), { name: clean, field: "", said: said.replace(/\s+/g, " ").trim(), by: BY_LEAD, at: now }]))
  const row = findDirection(directionsFor(store, leadId), clean)
  return row ? { row, had: false } : undefined
}
/** The rows of this conversation. */
export function directionsFor(store: Store, leadId: string): Direction[] {
  const took = sharesOf(store, leadId).flatMap(x => (x.share.from ? [{ path: x.share.path, from: x.share.from }] : []))
  return directionsOf(namedFor(store, leadId), took, store.get<Asides | null>(asidesKey(leadId), null) ?? {})
}
/**
 * Set a direction aside with the reason of the one that leads, or, with `done`, say that it looked at it itself and
 * what that showed. The row it meant, or nothing where the name means none.
 */
export function setAside(store: Store, leadId: string, name: string, why: string, now = Date.now(), done = false): Direction | undefined {
  const row = findDirection(directionsFor(store, leadId), name)
  if (!row) return undefined
  const all = store.get<Asides | null>(asidesKey(leadId), null) ?? {}
  all[directionKey(row.name)] = { why: why.trim(), at: now, ...(done ? { done: true as const } : {}) }
  store.set(asidesKey(leadId), all)
  return { ...row, aside: all[directionKey(row.name)]! }
}

/** What the one that leads is told with the answers of minds from outside: that what they named is kept, and how it stands. */
export function directionsSaid(store: Store, leadId: string): string {
  const rows = directionsFor(store, leadId)
  if (!rows.length) return ""
  // The rows are said by name. Told only that rows were kept, under answers headed "From OpenRouter:", one that led
  // asked for seven paths with from="OpenRouter", from="Groq" and so on, and all were refused (a live run, 2026-12-10).
  const open = openDirections(rows)
  return `What they named is kept as rows (roguescientist directions), each under the name of the direction and not of who named it. ${directionsHead(rows)}${open.length ? ` With no answer: ${open.map(r => `"${r.name}"`).join("; ")}.` : ""}`
}
/**
 * What a request for research paths is held back for (the order of the work, collab/helpers.ts). A request that
 * says a direction nobody named is not started. And while directions have no answer, counting what this request
 * itself takes up, a path of it that joins the line of work with the most attempts is not started: the tasks are
 * grouped as the Analytics page groups them, with the new ones among them.
 */
export function heldForDirections(store: Store, leadId: string, cwd: string, asks: Array<{ path?: string; task: string; from?: string }>, now = Date.now()): string[] {
  const rows = directionsFor(store, leadId), missing: string[] = []
  const unknown = asks.filter(a => a.from && !findDirection(rows, a.from)).map(a => `"${a.from}"`)
  if (unknown.length) missing.push(`the name of a direction in from="...": ${unknown.join(", ")} ${unknown.length === 1 ? "names" : "name"} no row. A row has the name of the direction, not of who named it${rows.length ? `: ${rows.map(r => `"${r.name}"`).join("; ")}` : ", and no direction has been named yet"} (roguescientist directions)`)
  const answered = new Set(asks.flatMap(a => { const row = a.from ? findDirection(rows, a.from) : undefined; return row ? [row.name] : [] }))
  const open = openDirections(rows).filter(r => !answered.has(r.name))
  let stood: ReturnType<typeof standing>
  try { stood = standing(store, leadId, cwd) } catch { stood = undefined }
  if (!open.length && !stood) return missing
  let read: ReturnType<typeof readScoreFile>
  try { read = readScoreFile(cwd) } catch { read = undefined }
  const had = linePaths(store, leadId, read)
  if (!had.some(p => p.rows > 0)) return missing
  // While the best stands, a direction the one that leads added itself is no way past: only one a mind from outside
  // named is. In a live run (2026-12-12) the best was slow by its pace, the one that led added four directions of
  // its own, took each up with from="NAME" the same minute, and all four paths joined the line with the most
  // attempts. The person said yes to holding those like any other, with the directions of outside minds free to pass.
  const ownOnly = (name: string) => { const row = findDirection(rows, name); return !!row && row.by.length > 0 && row.by.every(b => b === BY_LEAD) }
  const fresh = asks.filter(a => a.path && (!a.from || (!!stood && ownOnly(a.from)))).map(a => ({ name: a.path!.trim().toLowerCase(), task: a.task }))
  if (!fresh.length) return missing
  // the line with the most attempts, among the paths that were there before this request
  const x = linesOf(had)
  const top = x.lines.reduce<typeof x.lines[number] | undefined>((most, l) => (l.rows > (most?.rows ?? 0) ? l : most), undefined)
  if (!top) return missing
  // A new path joins it when the earlier path its task is nearest to is one of that line, and the two share more
  // than half of what their words weigh, every word of each counted: with the words only one task has left out,
  // two tasks that shared one word no third had were the same text, and a path that read the published records
  // was taken for one more of a line that kicked blocks.
  const d = distances([...x.paths.map(p => p.task), ...fresh.map(f => f.task)], true), inTop = new Set(top.paths)
  const joins = fresh.filter((_, k) => {
    const row = d[x.paths.length + k]!
    let nearest = -1
    for (let i = 0; i < x.paths.length; i++) if (nearest < 0 || row[i]! < row[nearest]!) nearest = i
    return nearest >= 0 && inTop.has(nearest) && row[nearest]! < ALIKE
  }).map(f => f.name)
  // The groups of the page are not asked, also not while the best stands. They are what the one that leads is told
  // of its paths once they have started (alikeSaid), and they would have held the thirteenth path of a live run,
  // which this rule does not (2026-12-10: its task shared under half its words with any before it). But the groups
  // are relative, a quarter of all pairs are always alike in them: tried here, they took a path that read the
  // published records for one more of a line that kicked blocks.
  const line = `${lineTitle(top)}: ${lineFacts(top, x.rows)}`
  // a best that stands is not ended by an answer to a direction: where both hold, the standstill is what is said
  const said = stood ? standingMissing(stood, joins, line) : directionsMissing(open, joins, line)
  if (said) missing.push(said)
  return missing
}
/**
 * Whether the best score of a conversation's goal stands still now, as the one that leads was told: the plateau was
 * said (kept with the run, boot.ts) and the best has made no real gain since. Read from the score file each time,
 * so that a real gain written a second ago ends it. Nothing where no goal is kept or nothing was said.
 */
export function standing(store: Store, leadId: string, cwd: string): { best: string; since: string; tries: number; moved: boolean; slow?: boolean } | undefined {
  const k = kept.get(leadId)
  if (!k) return undefined
  const told = store.get<StoodTold>(`stood:said:${leadId}`, {})
  if (told.ms === undefined || !toldIs(told, k.since, undefined)) return undefined
  const score = bestScore(cwd, paceWith(k, paceRound(), goneOf(store)))
  // said of another goal, or of the score when it was called another thing, it is not this standstill (toldIs)
  if (!score || !toldIs(told, k.since, score.name) || !sameStand(score, told)) return undefined
  // by its pace (src/board/pace.ts): since the slow stretch began
  const p = score.pace
  if (p?.stands) return { best: precise(score.best), since: clockAt(p.from), tries: p.attempts, moved: p.steps > 0, slow: true }
  const m = score.moved, at = m ? m.at : score.at, tries = (m ? m.since : score.since) ?? 0
  if (!tries || at === undefined) return undefined
  return { best: precise(score.best), since: clockAt(at), tries, moved: !!m }
}
