/**
 * Lines of work: the research paths of a run, in groups whose tasks say alike, with what each group took and what
 * came of it. The person reads it on the Analytics page and the one that leads reads the same rows from a command.
 *
 * It answers what neither the Board nor the tree of paths says: where the attempts went, and which kind of work the
 * gains came from. Read by hand from the run of 2026-12-09 (83 paths, 36,357 attempts): one line of ten paths held
 * 44% of all attempts and five of the paths that improved the best, and two lines took 11,000 attempts between them
 * and improved nothing.
 *
 * All of it is arithmetic on the words of the tasks, and no model. A task becomes the list of its words, each
 * weighed by how few tasks have it (a word every task has tells nothing apart). Two tasks are as far apart as their
 * lists differ. On the real tasks of that run this found the pairs known to continue one another (a path named
 * "x-resumed", a task that says "continue from x") among the three nearest for 10 of 15 pairs; an embedding model
 * of 34 MB with 480 MB of libraries found 12, and a table of 30 MB found 11. The tasks of a path are long and
 * technical, and that is where counting words does well.
 *
 * Groups come from a tree: the two nearest groups are joined, again and again, for as long as their paths are on
 * average nearer to each other than three quarters of all pairs of tasks in the run are. That measure is the run's
 * own. Of the rules tried on the run as it grew from 20 to 83 paths it was the one whose groups held when a path was
 * added; the cut with the best separation gave other groups each time. DBSCAN, HDBSCAN and k-means were tried on the
 * same tasks and do not fit: the tasks are one cloud that drifts, not islands, and k-means answers differently each
 * time it is run.
 *
 * What it does not know: it groups by what the one that leads wrote, and not by what a path found.
 */
import { beats, beyond, bestSteps, type ScoreRead } from "./score"
import { preciseAll } from "../core/format"

export interface LinePath {
  name: string
  /** What the path was asked, without the standing words around it. */
  task: string
  started: number
  atWork: boolean
  /** Its own rows in the score file, and how many of them were the best of the run when they were written. */
  rows: number
  improved: number
  /** Its rows in the order they were written: where each stands in the file, and its score where it has one that counts. */
  tries?: Array<{ n: number; score?: number; noise?: number; up?: true }>
  /** Whether a lower or a higher score is better, as the score file says. */
  goal?: "min" | "max"
}
/** A line of work read against itself: where its scores began, its best, and how often it bettered its own best. */
export interface Own {
  first: number
  best: number
  /** How many of its attempts were better than every attempt of the line before them. */
  gains: number
  /** How many attempts it made after the last of those, or after its first score where there was none. */
  since: number
}
export interface Line {
  /** A line is known by its latest path. */
  name: string
  /** Its paths, as places in `paths` of the whole, the latest first. */
  paths: number[]
  rows: number
  /** How many of its paths improved the best. */
  improved: number
  atWork: string[]
  first: number
  last: number
  /** The line against itself. Not there where none of its attempts has a score that counts. */
  own?: Own
}
export interface Lines {
  paths: LinePath[]
  /** Those with a path at work first, then by the attempts they took. */
  lines: Line[]
  /** For each path, which of `lines` it is in. */
  lineOf: number[]
  /** Where each path lies on the map, 0 to 1 both ways: near on the map is alike in words. */
  at: Array<readonly [number, number]>
  /** For each path, the path before it whose task is nearest to its own. */
  nearest: Array<number | undefined>
  /** All attempts of the paths. */
  rows: number
}

/** A line of work against itself, from the attempts of its paths in the order they were written. */
export function ownOf(tries: Array<{ n: number; score?: number; noise?: number }>, goal: "min" | "max" | undefined): Own | undefined {
  let first: number | undefined, best: number | undefined, mark: number | undefined, gains = 0, since = 0
  for (const t of [...tries].sort((a, b) => a.n - b.n)) {
    if (best !== undefined) since++
    if (t.score === undefined || !Number.isFinite(t.score)) continue
    if (best === undefined || mark === undefined) { first = best = mark = t.score; continue }
    if (beats(t.score, best, goal ?? "min")) {
      best = t.score
      if (beyond(best, mark, goal ?? "min", t.noise)) { mark = best; gains++; since = 0 }
    }
  }
  return first === undefined || best === undefined ? undefined : { first, best, gains, since }
}
/**
 * How the attempts are spread over the lines of work, as a count of lines: the number of lines that would hold
 * them if every line held the same share (the exponential of the entropy of the shares). 1 when one line holds all,
 * the number of lines when they hold alike. It says how evenly the work lies among what was tried, and nothing of
 * what was never tried.
 */
export function spreadOf(counts: number[]): number {
  const all = counts.reduce((s, v) => s + v, 0)
  if (!(all > 0)) return 0
  return Math.exp(-counts.filter(v => v > 0).reduce((s, v) => s + (v / all) * Math.log(v / all), 0))
}

const STOP = new Set(("a an and are as at be been but by can could did do does each for from had has have if in into is it its may more most must no " +
  "not of on one only or other our out over same should so such than that the their them then there these they this those through to under until up use " +
  "used using was were what when where which while who will with without would you your also any all both how now than very yet").split(" "))

/** The words of a task that tell tasks apart: no numbers, no names of jobs, none of the small words. */
export function wordsOf(text: string): string[] {
  const found = text.toLowerCase().replace(/job-[0-9a-f]+|\b[0-9a-f]{12,}\b/g, " ").match(/[a-z][a-z-]{2,}/g) ?? []
  return found.map(w => w.replace(/-+$/, "")).filter(w => w.length > 2 && !STOP.has(w))
}

/**
 * How far apart every two texts are, 0 (the same words) to 1 (no word in common). A word counts for more the fewer
 * texts have it, and a word only one text has is left out: it can make no two alike.
 */
export function distances(texts: string[]): number[][] {
  const n = texts.length, lists = texts.map(wordsOf)
  const df = new Map<string, number>()
  for (const list of lists) for (const w of new Set(list)) df.set(w, (df.get(w) ?? 0) + 1)
  const least = n > 3 ? 2 : 1
  const vectors = lists.map(list => {
    const tf = new Map<string, number>()
    for (const w of list) if ((df.get(w) ?? 0) >= least) tf.set(w, (tf.get(w) ?? 0) + 1)
    let norm = 0
    for (const [w, c] of tf) { const v = (1 + Math.log(c)) * (Math.log((1 + n) / (1 + df.get(w)!)) + 1); tf.set(w, v); norm += v * v }
    norm = Math.sqrt(norm)
    if (norm > 0) for (const [w, v] of tf) tf.set(w, v / norm)
    return tf
  })
  const d = Array.from({ length: n }, () => new Array<number>(n).fill(0))
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    const a = vectors[i]!.size <= vectors[j]!.size ? vectors[i]! : vectors[j]!, b = a === vectors[i] ? vectors[j]! : vectors[i]!
    let dot = 0
    for (const [w, v] of a) { const u = b.get(w); if (u !== undefined) dot += v * u }
    d[i]![j] = d[j]![i] = Math.max(0, Math.min(1, 1 - dot))
  }
  return d
}

/** The distance a quarter of all pairs lie under: what "alike" means in this run. */
export function alikeBelow(d: number[][]): number {
  const all: number[] = []
  for (let i = 0; i < d.length; i++) for (let j = i + 1; j < d.length; j++) all.push(d[i]![j]!)
  if (!all.length) return 0
  all.sort((a, b) => a - b)
  const at = 0.25 * (all.length - 1), lo = Math.floor(at), hi = Math.ceil(at)
  return all[lo]! + (all[hi]! - all[lo]!) * (at - lo)
}

/**
 * Which group each one is in. The two groups whose members are on average nearest are joined, for as long as that
 * average is under `cut`. Groups are numbered by their first member.
 */
export function groupsOf(d: number[][], cut: number): number[] {
  const n = d.length
  const size = new Array<number>(n).fill(1), alive = new Array<boolean>(n).fill(true), into = Array.from({ length: n }, (_, i) => i)
  const m = d.map(row => [...row])
  for (;;) {
    let a = -1, b = -1, least = Infinity
    for (let i = 0; i < n; i++) if (alive[i]) for (let j = i + 1; j < n; j++) if (alive[j] && m[i]![j]! < least) { least = m[i]![j]!; a = i; b = j }
    if (a < 0 || !(least < cut)) break
    for (let k = 0; k < n; k++) if (alive[k] && k !== a && k !== b) m[a]![k] = m[k]![a] = (size[a]! * m[a]![k]! + size[b]! * m[b]![k]!) / (size[a]! + size[b]!)
    size[a]! += size[b]!
    alive[b] = false
    for (let k = 0; k < n; k++) if (into[k] === b) into[k] = a
  }
  const number = new Map<number, number>()
  return into.map(g => { if (!number.has(g)) number.set(g, number.size); return number.get(g)! })
}

/**
 * A place on a flat map for each, so that distances on the map are as near to the real ones as a flat map allows.
 * It is the plain kind (scaling by distances, begun from the two directions the paths differ most along): the same
 * answer every time, and one more path moves the others little.
 * The later paths lie to the right of the earlier ones, so that the map does not turn over between two looks.
 */
export function placesOf(d: number[][]): Array<readonly [number, number]> {
  const n = d.length
  if (n === 0) return []
  if (n === 1) return [[0.5, 0.5]]
  const sq = d.map(row => row.map(v => v * v))
  const rowMean = sq.map(row => row.reduce((s, v) => s + v, 0) / n), all = rowMean.reduce((s, v) => s + v, 0) / n
  const B = sq.map((row, i) => row.map((v, j) => -0.5 * (v - rowMean[i]! - rowMean[j]! + all)))
  // the two directions the paths differ most along, each a unit long, and how long the cloud is along each
  const dirs: number[][] = [], lengths: number[] = []
  for (let k = 0; k < 2; k++) {
    let v = Array.from({ length: n }, (_, i) => Math.sin((i + 1) * (k + 1) * 1.3) + (0.01 * (i + 1)) / n), value = 0
    for (let it = 0; it < 300; it++) {
      for (const u of dirs) { const dot = v.reduce((s, x, i) => s + x * u[i]!, 0); v = v.map((x, i) => x - dot * u[i]!) }
      const next = B.map(row => row.reduce((s, x, j) => s + x * v[j]!, 0))
      const len = Math.sqrt(next.reduce((s, x) => s + x * x, 0))
      if (!(len > 1e-12)) { v = v.map(() => 0); value = 0; break }
      const moved = next.reduce((s, x, i) => s + Math.abs(x / len - v[i]!), 0)
      v = next.map(x => x / len); value = len
      if (moved < 1e-9) break
    }
    // the same way round each time: across, the later paths lie to the right of the earlier ones
    const mid = (n - 1) / 2
    const lean = v.reduce((s, x, i) => s + x * (k === 0 ? i - mid : (i - mid) * (i - mid)), 0)
    if (lean < 0) v = v.map(x => -x)
    dirs.push(v); lengths.push(Math.sqrt(Math.max(0, value)))
  }
  let xs = dirs[0]!.map(x => x * lengths[0]!), ys = dirs[1]!.map(x => x * lengths[1]!)
  // from there each is moved, a step at a time, to where its distances to the others fit best: the first places keep
  // the large shape and lose the near neighbours, and the steps bring those back
  for (let it = 0; it < 60; it++) {
    const nx = new Array<number>(n).fill(0), ny = new Array<number>(n).fill(0)
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      const dx = xs[i]! - xs[j]!, dy = ys[i]! - ys[j]!, on = Math.hypot(dx, dy)
      if (!(on > 1e-12)) continue
      const pull = d[i]![j]! / on
      nx[i]! += pull * dx; ny[i]! += pull * dy; nx[j]! -= pull * dx; ny[j]! -= pull * dy
    }
    xs = nx.map(v => v / n); ys = ny.map(v => v / n)
  }
  const span = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) || 1
  const cx = (Math.max(...xs) + Math.min(...xs)) / 2, cy = (Math.max(...ys) + Math.min(...ys)) / 2
  return xs.map((x, i) => [0.5 + (x - cx) / span, 0.5 + (ys[i]! - cy) / span] as const)
}

/**
 * The rows that were the best of the run when they were written, by their number. A best by no more than the noise
 * of the measure is not one (bestSteps in src/board/score.ts). The first row that counts is where the run began,
 * and no gain. A result brought in from outside moved the best and is no gain of the line that wrote its row.
 */
export function gainRows(read: ScoreRead | undefined): Set<number> {
  const out = new Set<number>()
  if (!read?.goal) return out
  const steps = bestSteps(read)
  for (const row of read.rows) if (steps.real.has(row.n) && row.n !== steps.first && !row.outside) out.add(row.n)
  return out
}
/** For each path name, how many of its rows were the best of the run when they were written (gainRows). */
export function improvedBy(read: ScoreRead | undefined): Map<string, number> {
  const by = new Map<string, number>(), gains = gainRows(read)
  for (const row of read?.rows ?? []) {
    if (!gains.has(row.n)) continue
    const path = typeof row.row.path === "string" ? row.row.path.trim() : ""
    if (path) by.set(path, (by.get(path) ?? 0) + 1)
  }
  return by
}

/**
 * What depends on the tasks alone: how far apart they are, their groups and their places. It is the costly part
 * (half a second at 500 paths) and changes only when a path is started, so the last answer is kept: a page that
 * looks every few seconds, while the attempts grow, does the arithmetic once for each new path.
 */
let kept: { key: string; d: number[][]; group: number[]; at: Array<readonly [number, number]> } | undefined
function shapeOf(paths: LinePath[]) {
  const key = paths.map(p => `${p.name}\0${p.task}`).join("\u0001")
  if (kept?.key !== key) { const d = distances(paths.map(p => p.task)); kept = { key, d, group: groupsOf(d, alikeBelow(d)), at: placesOf(d) } }
  return kept
}

/**
 * The lines of work of these paths. A path started twice under one name is one path, and its attempts are those of
 * both, each counted once by its place in the score file: the two may carry the same attempts (rows taken by the
 * name) or each its own (rows taken by who wrote them, linePaths in collab/lines.ts).
 */
export function linesOf(given: LinePath[]): Lines {
  const byName = new Map<string, LinePath>()
  for (const p of [...given].sort((a, b) => a.started - b.started)) {
    const had = byName.get(p.name)
    if (!had) { byName.set(p.name, p); continue }
    const tries = [...new Map([...(had.tries ?? []), ...(p.tries ?? [])].map(t => [t.n, t] as const)).values()].sort((a, b) => a.n - b.n)
    byName.set(p.name, { ...had, task: p.task || had.task, atWork: had.atWork || p.atWork, rows: Math.max(tries.length, had.rows, p.rows), improved: Math.max(tries.filter(t => t.up).length, had.improved, p.improved), ...(tries.length ? { tries } : {}) })
  }
  const paths = [...byName.values()], goal = paths.find(p => p.goal)?.goal
  const { d, group, at } = shapeOf(paths)
  const members = new Map<number, number[]>()
  group.forEach((g, i) => members.set(g, [...(members.get(g) ?? []), i]))
  const made = [...members.entries()].map(([g, ix]) => {
    const latest = [...ix].sort((a, b) => paths[b]!.started - paths[a]!.started || b - a)
    const own = ownOf(ix.flatMap(i => paths[i]!.tries ?? []), goal)
    return { g, line: {
      name: paths[latest[0]!]!.name, paths: latest, rows: ix.reduce((s, i) => s + paths[i]!.rows, 0), improved: ix.filter(i => paths[i]!.improved > 0).length,
      atWork: ix.filter(i => paths[i]!.atWork).map(i => paths[i]!.name), first: paths[latest.at(-1)!]!.started, last: paths[latest[0]!]!.started,
      ...(own ? { own } : {}),
    } satisfies Line }
  }).sort((a, b) => Number(b.line.atWork.length > 0) - Number(a.line.atWork.length > 0) || b.line.rows - a.line.rows || b.line.last - a.line.last)
  const where = new Map(made.map((x, i) => [x.g, i]))
  const nearest = paths.map((_, i) => {
    let found: number | undefined
    for (let j = 0; j < i; j++) if (found === undefined || d[i]![j]! < d[i]![found]!) found = j
    return found
  })
  return { paths, lines: made.map(x => x.line), lineOf: group.map(g => where.get(g)!), at, nearest, rows: paths.reduce((s, p) => s + p.rows, 0) }
}

const count = (v: number) => v.toLocaleString("en-US")
const two = (v: number) => String(v).padStart(2, "0")
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
const clock = (ms: number) => { const d = new Date(ms); return `${two(d.getHours())}:${two(d.getMinutes())}` }
const day = (ms: number) => { const d = new Date(ms); return `${d.getDate()} ${MONTHS[d.getMonth()]}` }
const sameDay = (a: number, b: number) => new Date(a).toDateString() === new Date(b).toDateString()
/** A time of today by the clock, and of another day with its day. */
export const whenSaid = (ms: number, now: number) => (sameDay(ms, now) ? clock(ms) : `${day(ms)} ${clock(ms)}`)

/** "hinge-transfer and 9 before it". */
export const lineTitle = (l: Line) => (l.paths.length > 1 ? `${l.name} and ${l.paths.length - 1} before it` : `${l.name}, alone so far`)
/** How it stands: who of it is at work, or when its paths were started. */
export function lineState(l: Line, now = Date.now()): string {
  if (l.atWork.length) return `at work: ${l.atWork.join(", ")}`
  if (l.paths.length === 1) return `started ${whenSaid(l.first, now)}`
  return `started ${whenSaid(l.first, now)} to ${sameDay(l.first, l.last) ? clock(l.last) : whenSaid(l.last, now)}`
}
/** What it took and what came of it. `short` is the same in fewer words, for a narrow place. */
export function lineFacts(l: Line, all: number, short = false): string {
  const share = all > 0 ? Math.round((100 * l.rows) / all) : 0
  const took = `${count(l.rows)} ${l.rows === 1 ? "attempt" : "attempts"}${all > 0 && l.rows > 0 ? `, ${share === 0 ? "under 1" : share}%${short ? "" : " of all"}` : ""}`
  const came = l.paths.length === 1 ? (l.improved ? "it improved the best" : "it has not improved the best")
    : l.improved ? `${l.improved} ${short ? "" : "of its paths "}improved the best` : `none ${short ? "" : "of its paths "}improved the best`
  return `${took} · ${came}`
}
/**
 * The line against itself, in words: its own best and where it began, how often it bettered its own best, and how
 * many attempts it has made since. Empty where none of its attempts has a score. A method that pays rarely reads
 * as paying here (three gains in four thousand attempts), where each of its attempts alone reads as no gain.
 */
export function lineOwn(l: Line): string {
  const o = l.own
  if (!o) return ""
  const [best, first] = preciseAll([o.best, o.first])
  const tries = (n: number) => `${count(n)} ${n === 1 ? "attempt" : "attempts"}`
  if (!o.gains) return `its own best ${best}, where it began · no gain of its own${o.since ? ` in ${tries(o.since)} since` : ""}`
  return `its own best ${best}, from ${first} · ${o.gains === 1 ? "1 gain" : `${count(o.gains)} gains`} of its own, ${o.since ? `the last ${tries(o.since)} ago` : "the last with its latest attempt"}`
}
/** How the attempts are spread over the lines, in words: "as if over 6.5 of 9 lines". Empty before any attempt. */
export function spreadSaid(x: Lines): string {
  const spread = spreadOf(x.lines.map(l => l.rows))
  if (!spread || x.lines.length < 2) return ""
  return `The attempts are spread as if over ${spreadShown(spread)} of the ${count(x.lines.length)} lines.`
}
/**
 * Where the lines of work have landed, in words: how far apart their own bests lie, and the best result known of
 * others where one is ahead of them all. Empty until two lines have a score.
 *
 * Why it is said: the spread counts where the attempts went, and says nothing of where they arrived. In a live run
 * (Santa 2026, 2026-12-11) the attempts were spread as if over 5.2 of 9 lines, and the own bests of the eight lines
 * with a score lay within 1.5% of each other (154,053 to 156,389) while the best known of others was 122,168: every
 * line searched the same way, taking only what was shorter. The one that led never asked for its lines by the
 * command (no call of roguescientist lines in 8.5 hours) and was told what its new paths joined 14 times, so this
 * is said with what it is told anyway: the result of a request for paths, and the sentence of a plateau.
 *
 * It says what is counted and no more. Lines often begin from the best of the run, so own bests that lie near are
 * in part how the work was begun: what follows from the number stays with the one that leads.
 */
export function landedSaid(x: Lines, known?: number): string {
  const goal = x.paths.find(p => p.goal)?.goal ?? "min", bests = x.lines.flatMap(l => (l.own ? [l.own.best] : []))
  if (bests.length < 2) return ""
  const best = bests.reduce((a, b) => (beats(b, a, goal) ? b : a)), worst = bests.reduce((a, b) => (beats(a, b, goal) ? b : a))
  const ahead = known !== undefined && Number.isFinite(known) && beats(known, best, goal)
  const [b, w, k] = preciseAll([best, worst, ahead ? known : undefined])
  const others = ahead ? ` The best result known of others is ${k}.` : ""
  const whose = `The own bests of the ${count(bests.length)} lines of work that have a score`
  if (best === worst) return `${whose} are the same, ${b}.${others}`
  const share = best !== 0 ? (100 * Math.abs(worst - best)) / Math.abs(best) : undefined
  return `${whose} lie ${share !== undefined ? `within ${String(Number(share.toPrecision(share >= 1 ? 2 : 1)))}% of each other (${b} to ${w})` : `between ${b} and ${w}`}.${others}`
}
/** The spread as it is written: one decimal, and none where it is a whole number. */
export const spreadShown = (over: number) => (Math.abs(over - Math.round(over)) < 0.05 ? String(Math.round(over)) : over.toFixed(1))
/** The share of all attempts as a bar of this many cells: every line that took any has one cell at least. */
export function shareBar(rows: number, all: number, cells: number): string {
  const full = all > 0 && rows > 0 ? Math.max(1, Math.round((cells * rows) / all)) : 0
  return "█".repeat(Math.min(cells, full)) + "░".repeat(Math.max(0, cells - full))
}
/** The first sentences of the page and of the command: what is grouped, and how much work it is. */
export function linesHead(x: Lines): string {
  const n = x.paths.length
  if (!n) return "No research path has been started yet."
  return `${n === 1 ? "1 research path" : `${count(n)} research paths`} in ${x.lines.length === 1 ? "1 line of work" : `${count(x.lines.length)} lines of work`}, grouped by what their tasks say. ${count(x.rows)} ${x.rows === 1 ? "attempt" : "attempts"} by paths.`
}
/** One path of a line, in a row: what it took, when it began, and the earlier path whose task is nearest to its own. */
export function pathRow(x: Lines, i: number, now = Date.now()): string {
  const p = x.paths[i]!, near = x.nearest[i]
  return `${p.name}: ${count(p.rows)} ${p.rows === 1 ? "attempt" : "attempts"}${p.improved ? `, ${p.improved === 1 ? "1 of them" : `${count(p.improved)} of them`} a new best` : ""}, started ${whenSaid(p.started, now)}${p.atWork ? ", at work" : ""}${near !== undefined ? `, nearest before it: ${x.paths[near]!.name}` : ""}`
}
/**
 * What a request for paths added, by what the tasks say: for each line of work a new path is in, whether it joins
 * paths that were there, and what those took and brought, or begins a line. Said with the result of the request, as
 * a fact and nothing more: the one that leads writes every task, and nothing told it that the tenth read like the
 * nine before it (a live run, 2026-12-09: one line of work held 42% of all attempts by paths).
 */
export function alikeSaid(x: Lines, names: string[]): string {
  const fresh = new Set(names.map(n => x.paths.findIndex(p => p.name === n.trim().toLowerCase())).filter(i => i >= 0))
  if (!fresh.size) return ""
  const and = (all: string[]) => (all.length < 2 ? all.join("") : `${all.slice(0, -1).join(", ")} and ${all.at(-1)}`)
  const said: string[] = []
  for (const l of x.lines) {
    const mine = l.paths.filter(i => fresh.has(i)).reverse(), before = l.paths.filter(i => !fresh.has(i))
    if (!mine.length) continue
    const who = and(mine.map(i => x.paths[i]!.name))
    if (!before.length) { said.push(`${who} ${mine.length > 1 ? "begin a line of work together" : "begins a line of work of its own"}.`); continue }
    const rows = before.reduce((s, i) => s + x.paths[i]!.rows, 0), improved = before.filter(i => x.paths[i]!.improved > 0).length
    const share = x.rows > 0 && rows > 0 ? Math.round((100 * rows) / x.rows) : -1
    const whose = before.length > 1 ? `${x.paths[before[0]!]!.name} and ${before.length - 1} before it` : x.paths[before[0]!]!.name
    const took = `${count(rows)} ${rows === 1 ? "attempt" : "attempts"}${share >= 0 ? `, ${share === 0 ? "under 1" : share}% of all by paths` : ""}`
    const came = before.length === 1 ? (improved ? "it improved the best" : "it has not improved the best") : improved ? `${improved} of its paths improved the best` : "none of its paths improved the best"
    said.push(`${who} ${mine.length > 1 ? "join" : "joins"} the line of work of ${whose}: ${took} so far, and ${came}.`)
  }
  return `By what their tasks say (roguescientist lines): ${said.join(" ")}`
}
/** The facts of a line as two sentences. */
const factsSaid = (l: Line, all: number) => lineFacts(l, all).split(" · ").map(part => part[0]!.toUpperCase() + part.slice(1) + ".").join(" ")
/** The whole of it as text, for the command. With a name, the paths of the line that path is in. `known` is the best result known of others, where the goal has one. */
export function linesText(x: Lines, name?: string, now = Date.now(), known?: number): string[] {
  if (!x.paths.length) return [linesHead(x)]
  if (name) {
    const i = x.paths.findIndex(p => p.name === name.trim().toLowerCase())
    if (i < 0) return [`No path named "${name}" was started here. The lines: ${x.lines.map(l => l.name).join(", ")}.`]
    const l = x.lines[x.lineOf[i]!]!
    const own = lineOwn(l)
    return [`${lineTitle(l)} (${lineState(l, now)})`, `  ${factsSaid(l, x.rows)}`, ...(own ? [`  ${own.split(" · ").map(part => part[0]!.toUpperCase() + part.slice(1) + ".").join(" ")}`] : []), ...l.paths.map(j => `- ${pathRow(x, j, now)}`)]
  }
  const own = (l: Line) => { const said = lineOwn(l); return said ? [`  ${said.split(" · ").map(part => part[0]!.toUpperCase() + part.slice(1) + ".").join(" ")}`] : [] }
  return [[linesHead(x), spreadSaid(x), landedSaid(x, known)].filter(Boolean).join(" "), "", ...x.lines.flatMap(l => [`${lineTitle(l)} (${lineState(l, now)})`, `  ${factsSaid(l, x.rows)}`, ...own(l)]), "", "roguescientist lines NAME names the paths of the line that path is in."]
}
