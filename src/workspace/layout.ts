/**
 * Recursive pane layout, in the spirit of Zellij's tiled tree.
 * Pure data + pure functions: serializable as-is, trivially testable.
 *
 * A pane only *references* a session. Removing a pane never touches the session.
 */
import type { Target } from "../core/types"

export type PaneContent =
  | { type: "session"; sessionId: string }
  /** A fresh pane: a composer waiting for its first prompt. */
  | { type: "new"; target?: Target; draft?: string }
  | { type: "logs"; sessionId?: string }
  | { type: "terminal"; termId: string; argv?: string[]; colabSignIn?: true }
  | { type: "file"; path: string }
  | { type: "diff"; cwd: string }
  | { type: "activity"; runId?: string }
  /** The board of a conversation: charts drawn from files its agent named, redrawn as they grow. */
  | { type: "board"; sessionId: string }
  /** The column kept for the other models of a conversation, before any is brought in: it becomes the conversation of the first that is. */
  | { type: "others"; sessionId: string }
  /** What was thought of in a conversation's research and has no answer yet: under its sub agents. */
  | { type: "ideas"; sessionId: string }
  | { type: "spent"; sessionId: string }
  /** Every agent at work, as one tree: conversations, the helpers they asked for, their subagents, background jobs and collaboration runs. */
  | { type: "agents" }
  | { type: "compute" }
  /** The lines of work of a conversation that leads research: where its attempts went and what came of them. */
  | { type: "analytics"; sessionId: string }
  /** The prior work of a conversation that leads research: what was searched, read and noted, and how the survey stands. */
  | { type: "prior"; sessionId: string }

export interface Pane { id: string; content: PaneContent }

export type Node =
  | { type: "pane"; pane: Pane }
  | { type: "stack"; panes: Pane[]; active: number }
  /** `even`: equalize() set the ratio as a share of panes. place() then counts the divider too, so equal shares are equal to the cell at any size. */
  | { type: "split"; id: string; axis: "x" | "y"; ratio: number; a: Node; b: Node; even?: boolean }

export interface Floating { pane: Pane; x: number; y: number; w: number; h: number }
export interface Rect { x: number; y: number; w: number; h: number }
export interface Tile { rect: Rect; panes: Pane[]; active: number }
export interface Divider { id: string; axis: "x" | "y"; bar: Rect; bounds: Rect; min: number; max: number }

/**
 * Where a divider is taken by the mouse. Beside a pane that draws its own frame the divider is a blank gap and the
 * line a person sees and drags is the frame's edge, so that edge is taken too: the column at each framed side of a
 * divider between columns, and the bottom edge above a divider between rows. Not the row below it: the top edge of a
 * frame holds its title and the mark that closes it.
 */
export function gripOf(d: Divider, before: boolean, after: boolean): Rect {
  const { bar, bounds } = d
  if (d.axis === "x") {
    const x = Math.max(bounds.x, bar.x - (before ? 1 : 0)), end = Math.min(bounds.x + bounds.w, bar.x + bar.w + (after ? 1 : 0))
    return { x, y: bar.y, w: end - x, h: bar.h }
  }
  const y = Math.max(bounds.y, bar.y - (before ? 1 : 0))
  return { x: bar.x, y, w: bar.w, h: bar.y + bar.h - y }
}
export type Dir = "left" | "right" | "up" | "down"

export const MIN_W = 16
export const MIN_H = 4

export const leaf = (pane: Pane): Node => ({ type: "pane", pane })

export function panesOf(node: Node | null): Pane[] {
  if (!node) return []
  if (node.type === "pane") return [node.pane]
  if (node.type === "stack") return node.panes
  return [...panesOf(node.a), ...panesOf(node.b)]
}
export const hasPane = (node: Node | null, id: string) => panesOf(node).some(p => p.id === id)
export const findPane = (node: Node | null, id: string) => panesOf(node).find(p => p.id === id)

/** Replace the group (pane or stack) that contains `id`. */
function editGroup(node: Node, id: string, edit: (group: Node) => Node): Node {
  if (node.type === "split") return { ...node, a: editGroup(node.a, id, edit), b: editGroup(node.b, id, edit) }
  return hasPane(node, id) ? edit(node) : node
}

let splitSeq = 0
const splitId = () => `s${Date.now().toString(36)}${(splitSeq++).toString(36)}`

/** Insert `pane` next to the group containing `targetId`. */
export function splitPane(node: Node, targetId: string, pane: Pane, how: "right" | "down" | "stack"): Node {
  return editGroup(node, targetId, group => {
    if (how === "stack") {
      const members = panesOf(group)
      return { type: "stack", panes: [...members, pane], active: members.length }
    }
    return { type: "split", id: splitId(), axis: how === "right" ? "x" : "y", ratio: 0.5, a: group, b: leaf(pane) }
  })
}

/** Remove a pane; collapses empty splits and single-member stacks. */
export function removePane(node: Node, id: string): Node | null {
  if (node.type === "pane") return node.pane.id === id ? null : node
  if (node.type === "stack") {
    const next = node.panes.filter(p => p.id !== id)
    if (next.length === node.panes.length) return node
    if (next.length === 0) return null
    if (next.length === 1) return leaf(next[0]!)
    // the pane in front stays in front; when it is the one removed, the pane that moves into its place is
    const front = next.indexOf(node.panes[node.active]!)
    return { ...node, panes: next, active: front >= 0 ? front : Math.max(0, Math.min(node.active, next.length - 1)) }
  }
  const a = removePane(node.a, id), b = removePane(node.b, id)
  if (a && b) return a === node.a && b === node.b ? node : { ...node, a, b }
  return a ?? b
}

export function updatePane(node: Node, id: string, edit: (pane: Pane) => Pane): Node {
  if (node.type === "pane") return node.pane.id === id ? leaf(edit(node.pane)) : node
  if (node.type === "stack") return node.panes.some(p => p.id === id) ? { ...node, panes: node.panes.map(p => (p.id === id ? edit(p) : p)) } : node
  return { ...node, a: updatePane(node.a, id, edit), b: updatePane(node.b, id, edit) }
}

export function swapPanes(node: Node, idA: string, idB: string): Node {
  const a = findPane(node, idA), b = findPane(node, idB)
  if (!a || !b || idA === idB) return node
  const swap = (p: Pane) => (p.id === idA ? b : p.id === idB ? a : p)
  const walk = (n: Node): Node =>
    n.type === "pane" ? leaf(swap(n.pane)) : n.type === "stack" ? { ...n, panes: n.panes.map(swap) } : { ...n, a: walk(n.a), b: walk(n.b) }
  return walk(node)
}

/** Move a divider. A ratio that is not a finite number (a division by zero upstream) changes nothing. */
export function setRatio(node: Node, id: string, ratio: number): Node {
  if (node.type !== "split" || !Number.isFinite(ratio)) return node
  if (node.id !== id) return { ...node, a: setRatio(node.a, id, ratio), b: setRatio(node.b, id, ratio) }
  const next = Math.max(0.05, Math.min(0.95, ratio))
  // a divider moved by hand is a share of cells again, not of panes
  return next === node.ratio ? node : { type: "split", id, axis: node.axis, ratio: next, a: node.a, b: node.b }
}

/**
 * Set the share of the split a pane was opened by: the split whose second side is that pane alone. The first side
 * keeps `ratio` of the room, as setRatio gives it. Nothing changes when no split has the pane as its second side.
 */
export function shareBefore(node: Node, id: string, ratio: number): Node {
  if (node.type !== "split") return node
  if (node.b.type === "pane" && node.b.pane.id === id) return setRatio(node, node.id, ratio)
  const a = shareBefore(node.a, id, ratio), b = shareBefore(node.b, id, ratio)
  return a === node.a && b === node.b ? node : { ...node, a, b }
}

/** Bring a stacked pane to the front of its stack. */
export function activateInStack(node: Node, id: string): Node {
  if (node.type === "stack") { const i = node.panes.findIndex(p => p.id === id); return i >= 0 && i !== node.active ? { ...node, active: i } : node }
  if (node.type !== "split") return node
  const a = activateInStack(node.a, id), b = activateInStack(node.b, id)
  return a === node.a && b === node.b ? node : { ...node, a, b }
}

/** The pane each tile draws in full: the focused one when it is in the tile, else the front of the stack. The others are title rows. */
export function shownPanes(node: Node | null, focus?: string): Pane[] {
  if (!node) return []
  if (node.type === "pane") return [node.pane]
  if (node.type === "stack") return [node.panes.find(p => p.id === focus) ?? node.panes[node.active] ?? node.panes[0]!]
  return [...shownPanes(node.a, focus), ...shownPanes(node.b, focus)]
}

export function minSize(node: Node): { w: number; h: number } {
  if (node.type === "pane") return { w: MIN_W, h: MIN_H }
  if (node.type === "stack") return { w: MIN_W, h: MIN_H + node.panes.length - 1 }
  const a = minSize(node.a), b = minSize(node.b)
  return node.axis === "x" ? { w: a.w + b.w + 1, h: Math.max(a.h, b.h) } : { w: Math.max(a.w, b.w), h: a.h + b.h + 1 }
}

/**
 * Resolve the tree to concrete cell rectangles. Splits keep a 1-cell divider.
 * In an area of at least minSize(node) every pane gets its minimum. In a smaller one the first side of a split
 * keeps what it needs and the second gets what is left, down to nothing: every pane still has a tile, no size is
 * negative and nothing leaves the area. A divider without a cell of its own is left out.
 */
export function place(node: Node, bounds: Rect): { tiles: Tile[]; dividers: Divider[] } {
  const tiles: Tile[] = [], dividers: Divider[] = []
  const walk = (n: Node, r: Rect) => {
    if (n.type !== "split") { tiles.push({ rect: r, panes: panesOf(n), active: n.type === "stack" ? n.active : 0 }); return }
    const horizontal = n.axis === "x"
    const size = horizontal ? r.w : r.h, total = size - 1
    const ma = minSize(n.a), mb = minSize(n.b)
    const min = Math.min(horizontal ? ma.w : ma.h, Math.max(1, total - 1))
    const max = Math.max(min, total - (horizontal ? mb.w : mb.h))
    const ratio = Number.isFinite(n.ratio) ? n.ratio : 0.5
    // an even split shares panes, not cells: with the divider counted on the first side, equal shares come out equal
    const wanted = n.even ? Math.round((size + 1) * ratio) - 1 : Math.round(total * ratio)
    const first = Math.min(size, Math.max(min, Math.min(max, wanted)))
    const thick = Math.min(1, size - first), rest = size - first - thick
    const bar = horizontal ? { x: r.x + first, y: r.y, w: thick, h: r.h } : { x: r.x, y: r.y + first, w: r.w, h: thick }
    if (bar.w && bar.h) dividers.push({ id: n.id, axis: n.axis, bar, bounds: r, min, max })
    walk(n.a, horizontal ? { ...r, w: first } : { ...r, h: first })
    walk(n.b, horizontal ? { x: r.x + first + thick, y: r.y, w: rest, h: r.h } : { x: r.x, y: r.y + first + thick, w: r.w, h: rest })
  }
  walk(node, { ...bounds, w: Math.max(0, bounds.w), h: Math.max(0, bounds.h) })
  return { tiles, dividers }
}

/** The panes place() cannot give their minimum size in this area. None, when the area holds minSize(node). */
export function cramped(node: Node, bounds: Rect): Pane[] {
  return place(node, bounds).tiles.filter(t => t.rect.w < MIN_W || t.rect.h < MIN_H + t.panes.length - 1).flatMap(t => t.panes)
}

/** The pane you would reach by moving `dir` from `id`, judged by geometry like Zellij does. */
export function neighbor(node: Node, id: string, dir: Dir, bounds: Rect = { x: 0, y: 0, w: 1000, h: 1000 }): Pane | undefined {
  const { tiles } = place(node, bounds)
  const from = tiles.find(t => t.panes.some(p => p.id === id))
  if (!from) return undefined
  // within a stack, up/down walks the stack first
  if (from.panes.length > 1 && (dir === "up" || dir === "down")) {
    const i = from.panes.findIndex(p => p.id === id) + (dir === "down" ? 1 : -1)
    if (i >= 0 && i < from.panes.length) return from.panes[i]
  }
  const a = from.rect
  let best: { tile: Tile; score: number } | undefined
  for (const t of tiles) {
    if (t === from) continue
    const b = t.rect
    const beyond = dir === "left" ? b.x + b.w <= a.x : dir === "right" ? b.x >= a.x + a.w : dir === "up" ? b.y + b.h <= a.y : b.y >= a.y + a.h
    if (!beyond) continue
    const overlap = dir === "left" || dir === "right"
      ? Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
      : Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)
    if (overlap <= 0) continue
    const gap = dir === "left" ? a.x - (b.x + b.w) : dir === "right" ? b.x - (a.x + a.w) : dir === "up" ? a.y - (b.y + b.h) : b.y - (a.y + a.h)
    const score = gap * 1000 - overlap
    if (!best || score < best.score) best = { tile: t, score }
  }
  return best ? best.tile.panes[best.tile.active] ?? best.tile.panes[0] : undefined
}

/**
 * Grow the pane toward `dir` by moving the nearest enclosing divider on that
 * side. If there is no divider on that side, shrink from the opposite one.
 */
export function resizeToward(node: Node, id: string, dir: Dir, step = 0.05): Node {
  const axis = dir === "left" || dir === "right" ? "x" : "y"
  const forward = dir === "right" || dir === "down"
  // path of splits from root to the pane
  const path: Array<{ split: Extract<Node, { type: "split" }>; inA: boolean }> = []
  let cur: Node = node
  while (cur.type === "split") {
    const inA = hasPane(cur.a, id)
    path.push({ split: cur, inA })
    cur = inA ? cur.a : cur.b
  }
  // a divider lies in direction `forward` when the pane sits in the first child (and vice versa)
  const wanted = [...path].reverse().find(p => p.split.axis === axis && p.inA === forward)
  const fallback = [...path].reverse().find(p => p.split.axis === axis)
  const hit = wanted ?? fallback
  if (!hit) return node
  return setRatio(node, hit.split.id, hit.split.ratio + (forward ? step : -step))
}

export function firstPane(node: Node | null): Pane | undefined { return panesOf(node)[0] }

/** Evenly balance every split: panes that share a row or a column then differ by one cell at most, whatever the area. */
export function equalize(node: Node): Node {
  if (node.type !== "split") return node
  const count = (n: Node, axis: "x" | "y"): number => (n.type === "split" && n.axis === axis ? count(n.a, axis) + count(n.b, axis) : 1)
  const a = count(node.a, node.axis), b = count(node.b, node.axis)
  return { ...node, ratio: a / (a + b), even: true, a: equalize(node.a), b: equalize(node.b) }
}

/**
 * Give a group of neighbouring panes equal room, without touching any split outside the group.
 * Works on the smallest part of the tree that holds exactly these panes; if they do not form one, nothing changes.
 */
export function evenOut(node: Node, ids: string[]): Node {
  const want = new Set(ids)
  const inside = (n: Node) => panesOf(n).filter(p => want.has(p.id)).length
  if (node.type !== "split" || inside(node) < want.size) return node
  if (panesOf(node).length === want.size) return equalize(node)
  const a = evenOut(node.a, ids), b = evenOut(node.b, ids)
  return a === node.a && b === node.b ? node : { ...node, a, b }
}

/**
 * Give a group of neighbouring panes room by weight, without touching any split outside the group: as evenOut
 * does, with a share for each pane (1 where none is given). A pane that needs a few rows then takes a few, and
 * the others share what is left alike.
 */
export function weighOut(node: Node, weights: Record<string, number>): Node {
  const want = new Set(Object.keys(weights))
  const inside = (n: Node) => panesOf(n).filter(p => want.has(p.id)).length
  if (node.type !== "split" || inside(node) < want.size) return node
  if (panesOf(node).length !== want.size) {
    const a = weighOut(node.a, weights), b = weighOut(node.b, weights)
    return a === node.a && b === node.b ? node : { ...node, a, b }
  }
  // along the split the weights add up; across it, and in a stack, the heaviest counts
  const weight = (n: Node, axis: "x" | "y"): number =>
    n.type === "pane" ? weights[n.pane.id] ?? 1
      : n.type === "stack" ? Math.max(...n.panes.map(p => weights[p.id] ?? 1))
        : n.axis === axis ? weight(n.a, axis) + weight(n.b, axis) : Math.max(weight(n.a, axis), weight(n.b, axis))
  const weigh = (n: Node): Node => {
    if (n.type !== "split") return n
    const a = weight(n.a, n.axis), b = weight(n.b, n.axis)
    const { even: _, ...rest } = n
    return { ...rest, ratio: a / (a + b), a: weigh(n.a), b: weigh(n.b) }
  }
  return weigh(node)
}

// ── a saved tree, read without trusting it ──────────────────────────────────

export const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v)
const isText = (v: unknown): v is string => typeof v === "string"
/** Ids met so far while reading one saved layout: every pane and every split has to keep an id of its own. */
export interface Seen { panes: Set<string>; splits: Set<string> }
/** Nesting deeper than this is not a layout anyone arranged; reading stops there instead of exhausting the stack. */
const MAX_DEPTH = 100

/** What a saved pane shows, or undefined when it is nothing a pane can show. */
function readContent(v: unknown): PaneContent | undefined {
  if (!isRecord(v)) return undefined
  switch (v.type) {
    case "session": return isText(v.sessionId) ? { type: "session", sessionId: v.sessionId } : undefined
    case "new": {
      const t = v.target
      const target: Target | undefined = isRecord(t) && isText(t.provider) ? { provider: t.provider, ...(isText(t.model) ? { model: t.model } : {}) } : undefined
      return { type: "new", ...(target ? { target } : {}), ...(isText(v.draft) ? { draft: v.draft } : {}) }
    }
    case "logs": return { type: "logs", ...(isText(v.sessionId) ? { sessionId: v.sessionId } : {}) }
    case "file": return isText(v.path) ? { type: "file", path: v.path } : undefined
    case "diff": return isText(v.cwd) ? { type: "diff", cwd: v.cwd } : undefined
    case "activity": return { type: "activity", ...(isText(v.runId) ? { runId: v.runId } : {}) }
    case "board": return isText(v.sessionId) ? { type: "board", sessionId: v.sessionId } : undefined
    case "others": return isText(v.sessionId) ? { type: "others", sessionId: v.sessionId } : undefined
    case "ideas": return isText(v.sessionId) ? { type: "ideas", sessionId: v.sessionId } : undefined
    case "spent": return isText(v.sessionId) ? { type: "spent", sessionId: v.sessionId } : undefined
    case "agents": return { type: "agents" }
    case "compute": return { type: "compute" }
    case "analytics": return isText(v.sessionId) ? { type: "analytics", sessionId: v.sessionId } : undefined
    case "prior": return isText(v.sessionId) ? { type: "prior", sessionId: v.sessionId } : undefined
    // a terminal cannot outlive the process that owned it, and a kind this version does not know cannot be drawn
    default: return undefined
  }
}

/** A saved pane. One whose content cannot be shown comes back as a fresh pane; one without an id of its own is left out. */
function readPane(v: unknown, seen: Seen): Pane | undefined {
  if (!isRecord(v) || !isText(v.id) || !v.id || seen.panes.has(v.id)) return undefined
  seen.panes.add(v.id)
  return { id: v.id, content: readContent(v.content) ?? { type: "new" } }
}

/** A saved floating pane. A position or size that is not a number becomes the smallest one a floating pane is opened with. */
export function readFloating(v: unknown, seen: Seen): Floating | undefined {
  const pane = isRecord(v) ? readPane(v.pane, seen) : undefined
  if (!isRecord(v) || !pane) return undefined
  const num = (n: unknown, fallback: number) => (typeof n === "number" && Number.isFinite(n) ? n : fallback)
  return { pane, x: num(v.x, 1), y: num(v.y, 1), w: num(v.w, 40), h: num(v.h, 10) }
}

/**
 * A saved layout tree. Whatever cannot be understood is repaired or left out: a split that lost a side becomes the
 * other side, a stack keeps the panes that can be read, a ratio that is no share becomes one. What comes back is a
 * tree every function in this file can work on, or null when nothing in it could be read.
 */
export function readNode(v: unknown, seen: Seen, depth = 0): Node | null {
  if (!isRecord(v) || depth > MAX_DEPTH) return null
  if (v.type === "pane") { const pane = readPane(v.pane, seen); return pane ? leaf(pane) : null }
  if (v.type === "stack") {
    const saved: unknown[] = Array.isArray(v.panes) ? v.panes : []
    const front = saved[typeof v.active === "number" ? v.active : 0]
    const panes = saved.flatMap(p => readPane(p, seen) ?? [])
    if (panes.length < 2) return panes[0] ? leaf(panes[0]) : null
    return { type: "stack", panes, active: Math.max(0, panes.findIndex(p => isRecord(front) && p.id === front.id)) }
  }
  if (v.type !== "split") return null
  const a = readNode(v.a, seen, depth + 1), b = readNode(v.b, seen, depth + 1)
  if (!a || !b) return a ?? b
  const id = isText(v.id) && v.id && !seen.splits.has(v.id) ? v.id : splitId()
  seen.splits.add(id)
  const r = v.ratio
  const ratio = typeof r !== "number" || !Number.isFinite(r) ? 0.5 : r > 0 && r < 1 ? r : Math.max(0.05, Math.min(0.95, r))
  // anything but "x" has always been laid out top to bottom
  return { type: "split", id, axis: v.axis === "x" ? "x" : "y", ratio, a, b, ...(v.even === true ? { even: true } : {}) }
}
