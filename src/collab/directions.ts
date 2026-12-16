/**
 * The directions of a conversation that leads research, read from its record (board/directions.ts): what the minds
 * from outside named in their answers, which research paths took a direction up (the share a path was given at its
 * start says so) and which the one that leads set aside. The Analytics page, `roguescientist directions` and the order of the
 * work all read here, so that the person and the one that leads see one thing.
 */
import type { Store } from "../store/db"
import { lastAssistantText } from "../core/reduce"
import { sharesOf } from "../compute/share"
import { BY_LEAD, directionKey, directionsHead, directionsIn, directionsOf, findDirection, openDirections, type Asides, type Direction, type Named } from "../board/directions"

/** A conversation that only thought for this one, by its title (THOUGHT in board/second.ts). */
const THOUGHT = /^↳ (fresh-mind|think-)/
const asidesKey = (leadId: string) => `directions:aside:${leadId}`
const ownKey = (leadId: string) => `directions:own:${leadId}`
/** How many conversations are read for what minds named: all of a run. A list of ideas has no number that ends it. */
const ALL = 1_000_000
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
/**
 * The rows of this conversation. With `since`, those of the study that began then: what was named, and which paths
 * took a direction up, from that moment on. A conversation can hold one goal after another, and what minds named for
 * a goal that has ended is no open question of the next (a review, 2026-12-16). `roguescientist directions` and the
 * pages read the whole record.
 */
export function directionsFor(store: Store, leadId: string, since = 0): Direction[] {
  const took = sharesOf(store, leadId).flatMap(x => (x.share.from && x.share.at >= since ? [{ path: x.share.path, from: x.share.from }] : []))
  return directionsOf(namedFor(store, leadId).filter(n => n.at >= since), took, store.get<Asides | null>(asidesKey(leadId), null) ?? {})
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

/** What the one that leads is told with the answers of minds from outside: that what they named is kept, and how it stands, for the study that began at `since`. */
export function directionsSaid(store: Store, leadId: string, since = 0): string {
  const rows = directionsFor(store, leadId, since)
  if (!rows.length) return ""
  // The rows are said by name. Told only that rows were kept, under answers headed "From OpenRouter:", one that led
  // asked for seven paths with from="OpenRouter", from="Groq" and so on, and all were refused (a live run, 2026-12-10).
  const open = openDirections(rows)
  return `What they named is kept as rows (roguescientist directions), each under the name of the direction and not of who named it. ${directionsHead(rows)}${open.length ? ` With no answer: ${open.map(r => `"${r.name}"`).join("; ")}.` : ""}`
}
/**
 * What a request for research paths is held back for (the order of the work, collab/helpers.ts): a request that
 * says a direction nobody named is not started. That is a fact of the record, and the only thing held here.
 *
 * From 2026-12-10 to 2026-12-16 a second thing was held: while directions had no answer, or while the best score
 * stood still, a path whose task shared more than half of what its words weigh with a path of the line of work
 * with the most attempts was not started. It was put in after runs in which the one that led added path after path
 * to one line (141 attempts, 47% of all, while the best moved in the seventh decimal). A review found that words in
 * common do not say that two experiments are the same: an ablation and its control read alike and are opposite
 * tests, and a direction of a goal that had ended held the first path of the next. The person chose to take it out
 * (2026-12-16). What a new path joins, and what that line took and brought, is still said to the one that leads
 * with the result of its request (alikeSaid in board/lines.ts): whether it is more of the same is its to judge.
 */
export function heldForDirections(store: Store, leadId: string, asks: Array<{ path?: string; task?: string; from?: string }>): string[] {
  const rows = directionsFor(store, leadId)
  const unknown = asks.filter(a => a.from && !findDirection(rows, a.from)).map(a => `"${a.from}"`)
  return unknown.length ? [`the name of a direction in from="...": ${unknown.join(", ")} ${unknown.length === 1 ? "names" : "name"} no row. A row has the name of the direction, not of who named it${rows.length ? `: ${rows.map(r => `"${r.name}"`).join("; ")}` : ", and no direction has been named yet"} (roguescientist directions)`] : []
}
