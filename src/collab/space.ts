/**
 * Collect every point of exploration space for a conversation that leads research:
 * scored attempts from roguescientist-score.jsonl, announced ideas from roguescientist ideas,
 * and paths that have started before their first attempt.
 *
 * Read by both the Analytics page (ui/analytics-pane.tsx) and `roguescientist lines` (commands/research.ts)
 * so the person and the lead see the same exploration space.
 */
import type { Store } from "../store/db"
import { gainRows } from "../board/lines"
import { bestSteps, noiseOf, outWords, type ScoreRead } from "../board/score"
import type { SpacePoint } from "../board/space"
import { ownParts } from "../board/space-check"
import { sharesOf } from "../compute/share"
import { ideasOf, type Idea } from "./ideas"
import { pathTimeKey, type PathTime } from "./reports"

const taskIn = (text: string) => /\n\nTask:\n([\s\S]+)$/.exec(text)?.[1]?.trim()

interface PathMeta {
  sessionId: string
  path: string
  agent: string
  model?: string
  atWork: boolean
  started: number
  task: string
}

/**
 * The times of the rows of a score file, given in the order of the file, held to that order. The file only grows at
 * its end, so a row was written after every row above it; the time a row says is what an agent wrote, and may be
 * wrong. The most rows whose times rise with the file keep theirs, and each other row is given the time of the
 * nearest kept row above it (below it where none is above), and so is a row that says no time. Rows Rogue Scientist
 * saw come with the time it saw them, which rises with the file of itself.
 */
export function heldToFileOrder(times: number[]): number[] {
  const n = times.length
  if (n < 2) return [...times]
  // the longest run of rows, in the order of the file, whose times never go back: by piles, in time n log n
  const tops: number[] = [], before = new Int32Array(n).fill(-1)
  for (let i = 0; i < n; i++) {
    if (!Number.isFinite(times[i]!)) continue
    let lo = 0, hi = tops.length
    while (lo < hi) { const mid = (lo + hi) >> 1; if (times[tops[mid]!]! <= times[i]!) lo = mid + 1; else hi = mid }
    if (lo > 0) before[i] = tops[lo - 1]!
    tops[lo] = i
  }
  const kept = new Uint8Array(n)
  if (!tops.length) return [...times]
  for (let i = tops.at(-1)!; i >= 0; i = before[i]!) kept[i] = 1
  const out = new Array<number>(n)
  let last: number | undefined
  for (let i = 0; i < n; i++) { if (kept[i]) last = times[i]!; out[i] = kept[i] ? times[i]! : last ?? NaN }
  let next: number | undefined
  for (let i = n - 1; i >= 0; i--) { if (kept[i]) next = times[i]!; else if (Number.isNaN(out[i]!)) out[i] = next! }
  return out
}

/**
 * Collect chronological SpacePoints (attempts + ideas) for a lead conversation.
 * `tasks` caches each child session's task prompt across refreshes so SQLite is read once per path.
 */
export function collectSpacePoints(
  store: Store,
  leadId: string,
  read: ScoreRead | undefined,
  opts: {
    tasks?: Map<string, string>
    writers?: ReadonlyMap<number, readonly string[]>
    /** When Rogue Scientist first saw each row, by its number (seenTimes in board/provenance.ts). */
    seen?: ReadonlyMap<number, number>
    since?: number
  } = {},
): { points: SpacePoint[]; goal: "min" | "max" } {
  const tasks = opts.tasks ?? new Map<string, string>()
  const since = opts.since ?? 0
  const allSessions = store.sessions(1000)
  const byId = new Map(allSessions.map(r => [r.id, r]))
  const lead = byId.get(leadId)
  const leadMeta = {
    sessionId: leadId,
    agent: lead?.provider ?? "agent",
    model: lead?.model,
    atWork: lead ? lead.status === "working" || lead.status === "waiting" : false,
    started: lead?.createdAt ?? 0,
  }

  const shares = sharesOf(store, leadId, allSessions)
  const metaBySession = new Map<string, PathMeta>()
  const metaByPath = new Map<string, PathMeta[]>()

  for (const x of shares) {
    const r = byId.get(x.sessionId)
    const time = store.get<PathTime | null>(pathTimeKey(x.sessionId), null)
    const started = time?.started ?? r?.createdAt ?? x.share.at
    if (since > 0 && started < since) continue
    let task = tasks.get(x.sessionId)
    if (task === undefined) {
      try {
        const first = store.firstItems(x.sessionId, 4).find(item => item.kind === "user")
        task = (first && "text" in first ? taskIn(first.text) : undefined) ?? ""
      } catch { task = "" }
      tasks.set(x.sessionId, task)
    }
    const meta: PathMeta = {
      sessionId: x.sessionId,
      path: x.share.path,
      agent: r?.provider ?? "agent",
      ...(r?.model ? { model: r.model } : {}),
      atWork: x.status === "working" || x.status === "waiting",
      started,
      task,
    }
    metaBySession.set(x.sessionId, meta)
    const sameName = metaByPath.get(meta.path) ?? []
    sameName.push(meta)
    metaByPath.set(meta.path, sameName)
  }
  for (const list of metaByPath.values()) list.sort((a, b) => b.started - a.started)

  // Ideas announced by lead or paths (chronological).
  const rawIdeas = ideasOf(store, leadId).filter(i => i.at >= since).sort((a, b) => a.at - b.at)
  const byAuthor = new Map<string, Idea[]>()
  for (const idea of rawIdeas) {
    const list = byAuthor.get(idea.from) ?? []
    list.push(idea)
    byAuthor.set(idea.from, list)
  }

  // Extract each path's distinctive task sentences (stripped of shared problem preamble) so short notes and
  // task-only paths carry method semantics instead of identical boilerplate.
  const distinctTask = tasks.size >= 2 ? ownParts(tasks) : new Map<string, string>()
  const taskSnippet = (meta: PathMeta | undefined): string | undefined => {
    if (!meta?.task) return undefined
    const own = distinctTask.get(meta.sessionId)?.trim()
    return (own || meta.task).replace(/\s+/g, " ").trim().slice(0, 360)
  }

  const points: SpacePoint[] = []
  const pathsWithPoints = new Set<string>()
  const gains = gainRows(read)
  const steps = read && bestSteps(read)
  const baseTs = leadMeta.started || (shares[0]?.share.at ?? Date.now())

  // 1. Score-file rows -> attempt points. A row is as old as Rogue Scientist saw it, and only where it never saw it
  // as old as it says itself, the whole held to the order of the file: the time in a row is what an agent wrote. On
  // the Santa run a path wrote 18:05 on a row written at 11:03, between rows of 11:02 and 11:04, and 80 of 1,277
  // rows went back in time; read by their own times, that path's new best stood among later and better ones, as a
  // step back (2026-12-17).
  const rowsIn = (read?.rows ?? []).filter(r => typeof r.row.retracts !== "number")
  const heldTimes = heldToFileOrder(rowsIn.map(r => {
    const seenAt = opts.seen?.get(r.n)
    if (seenAt !== undefined) return seenAt
    const told = typeof r.row.time === "string" ? Date.parse(r.row.time) : NaN
    return Number.isFinite(told) ? told : NaN
  }))
  const heldAt = new Map(rowsIn.map((r, k) => [r.n, heldTimes[k]!] as const))
  for (const r of read?.rows ?? []) {
    // Pure retraction directives are reflected on the retracted row itself (`r.out`), not plotted as standalone attempts.
    if (typeof r.row.retracts === "number") continue
    const pathName = typeof r.row.path === "string" ? r.row.path.trim() : ""

    // Resolve owning session via provenance writers first, then path name, then lead.
    let meta: PathMeta | undefined
    const wIds = opts.writers?.get(r.n)
    if (wIds?.length) {
      for (const wid of wIds) {
        const hit = metaBySession.get(wid)
        if (hit && (!pathName || hit.path === pathName)) { meta = hit; break }
      }
    }
    const held = heldAt.get(r.n)
    const ts = held !== undefined && Number.isFinite(held) ? held : baseTs + r.n * 1000
    // Never attach a reused path name to a later session. A synthetic time only orders rows.
    const timed = Number.isFinite(held) && (opts.seen?.has(r.n) || (typeof r.row.time === "string" && Number.isFinite(Date.parse(r.row.time))))
    if (!meta && pathName && !wIds?.length) {
      const candidates = metaByPath.get(pathName)
      meta = candidates?.length === 1 ? candidates[0] : timed ? candidates?.find(m => m.started <= ts) : undefined
    }
    if (since > 0 && ts < since && !meta) continue

    const rawNote = typeof r.row.note === "string" || typeof r.row.note === "number" ? String(r.row.note).replace(/\s+/g, " ").trim() : ""
    const author = meta?.sessionId ?? (!pathName || pathName === "lead" ? leadId : undefined)
    const announced = timed && author ? byAuthor.get(author)?.findLast(i => i.at <= ts) : undefined
    const idea = announced?.text
    const note = rawNote || idea || (pathName ? `attempt on ${pathName}` : `row ${r.n}`)
    // Enrich terse notes (e.g. "v2", "tuned") with the path's latest announced idea or distinctive task sentences.
    const snippet = !idea ? taskSnippet(meta) : undefined
    const rich = rawNote.length >= 40
      ? rawNote
      : [rawNote, idea && idea !== rawNote ? idea : undefined, snippet].filter(Boolean).join(". ") || note

    const excluded = !!r.out || (!r.none && !Number.isFinite(r.score))
    const excludedWhy = r.out ? outWords(r.out) : !r.none && !Number.isFinite(r.score) ? "failed" : undefined
    const validScore = !excluded && !r.none && Number.isFinite(r.score) ? r.score : undefined

    if (meta) pathsWithPoints.add(meta.sessionId)
    points.push({
      id: `row:${r.n}`,
      kind: "attempt",
      text: rich,
      rawNote,
      noise: noiseOf(r, read!),
      ...(announced && meta ? { ideaAt: announced.at } : {}),
      ...(r.outside ? { outside: true, outsideStep: steps?.real.has(r.n) } : {}),
      note,
      ts,
      row: r.n,
      ...(validScore !== undefined ? { score: validScore } : {}),
      ...(gains.has(r.n) ? { isNewBest: true } : {}),
      ...(excluded ? { excluded: true, excludedWhy } : {}),
      path: pathName,
      sessionId: meta?.sessionId ?? (pathName ? undefined : leadMeta.sessionId),
      agent: meta?.agent ?? leadMeta.agent,
      ...(meta?.model ? { model: meta.model } : !pathName && leadMeta.model ? { model: leadMeta.model } : {}),
      atWork: meta ? meta.atWork : leadMeta.atWork,
    })
  }

  // 2. Announced ideas -> unscored thinking-space points.
  for (let idx = 0; idx < rawIdeas.length; idx++) {
    const idea = rawIdeas[idx]!
    const meta = metaBySession.get(idea.from)
    if (meta) pathsWithPoints.add(meta.sessionId)
    points.push({
      id: `idea:${idx}:${idea.at}`,
      kind: "idea",
      text: idea.text,
      ideaAt: idea.at,
      note: idea.text,
      ts: idea.at,
      path: idea.path,
      sessionId: meta?.sessionId ?? (idea.path ? undefined : leadMeta.sessionId),
      agent: meta?.agent ?? idea.agent ?? leadMeta.agent,
      ...(meta?.model ? { model: meta.model } : !idea.path && leadMeta.model ? { model: leadMeta.model } : {}),
      atWork: meta ? meta.atWork : leadMeta.atWork,
    })
  }

  // 3. Paths that started but have not yet logged an attempt or idea -> show from their distinctive task prompt.
  for (const meta of metaBySession.values()) {
    if (pathsWithPoints.has(meta.sessionId)) continue
    const own = distinctTask.get(meta.sessionId)?.trim()
    const body = own || meta.task
    const note = body ? body.replace(/\s+/g, " ").trim().slice(0, 140) : meta.path
    points.push({
      id: `path:${meta.sessionId}`,
      kind: "finding",
      text: body || meta.path,
      note,
      ts: meta.started,
      path: meta.path,
      sessionId: meta.sessionId,
      agent: meta.agent,
      ...(meta.model ? { model: meta.model } : {}),
      atWork: meta.atWork,
    })
  }

  return { points, goal: read?.goal ?? "max" }
}
