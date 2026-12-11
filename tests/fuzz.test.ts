/**
 * Seeded property tests for the pure and state-machine parts of Rogue Scientist: the
 * workspace, the layout functions, the transcript reducer, config validation,
 * the store and the small pure helpers.
 *
 * FUZZ_RUNS (default 60) is the base number of runs. Each property runs a fixed
 * multiple of it: once per base run for the costly state machines (workspace,
 * store), up to 25 times for the cheap pure helpers. Run number i of every
 * property uses the seed FUZZ_SEED + i (default 20261205). A failure names that
 * seed and lists the steps taken, so one failing case is replayed with
 *
 *   FUZZ_SEED=<seed> FUZZ_RUNS=1 bun test tests/fuzz.test.ts
 *
 * Randomness comes only from the generator below (mulberry32). Rogue Scientist makes
 * pane and tab ids with crypto.randomUUID, so steps name tabs and panes by
 * position ("tab#1", "pane#0"), never by id: one seed gives one call sequence.
 *
 * Tests named "BUG: ..." are skipped. Each asserts the correct behaviour for a
 * defect found in src/. The open properties stay away from exactly those
 * inputs, at lines marked "gate:", so everything else keeps being checked.
 */
import { describe, expect, test } from "bun:test"
import { existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { join, resolve } from "node:path"
import type { KeyEvent } from "@opentui/core"
import { parseBlocker, parseMessages, patternWorkflow, providerForRuntime } from "../src/collab/runner"
import { loadConfig, parseChord, updateConfig, validateConfig } from "../src/config/config"
import { DEFAULT_CONFIG, DEFAULT_KEYS, DEFAULT_LIMITS, type Config } from "../src/config/schema"
import { Bus } from "../src/core/bus"
import { titleFrom } from "../src/core/lab"
import { clip, lastAssistantText, reduceItems } from "../src/core/reduce"
import { cut as cutText, type AgentEvent, type Item, type SessionRecord, type Source, type ToolKind, type ToolStatus } from "../src/core/types"
import { parseClaudeTranscript } from "../src/discovery/claude"
import { parseCodexRollout } from "../src/discovery/codex"
import { antigravityTime } from "../src/discovery/others"
import { cleanTitle, isInjected } from "../src/discovery/types"
import { claudeEditDiff, claudeToolKind, claudeToolTitle } from "../src/discovery/transcript-format"
import { unwrapShell } from "../src/discovery/transcript-format"
import { buildProviders } from "../src/providers/registry"
import { inside } from "../src/providers/tools"
import { Store } from "../src/store/db"
import { expandHome, tildify } from "../src/store/paths"
import { chordLabel, matches } from "../src/ui/context"
import { fit, scrollThumb } from "../src/ui/overlays/fit"
import { previewLines, unmark, wrap } from "../src/ui/preview-text"
import { ago, clamp, compact, crop, cropStart, fuzzy, listKeys, pad, windowStart } from "../src/ui/primitives"
import { THEMES, mix, themeByName } from "../src/ui/theme"
import { diffStat, expandable, toMarkdown } from "../src/ui/transcript"
import { MIN_H, MIN_W, activateInStack, equalize, evenOut, findPane, leaf, minSize, neighbor, panesOf, place, removePane, resizeToward, setRatio, splitPane, swapPanes, updatePane, type Dir, type Node, type Pane, type PaneContent, type Rect } from "../src/workspace/layout"
import { Workspace, defaultName, type Tab, type WorkspaceState } from "../src/workspace/workspace"
import { tempDir } from "./helpers"

/** Tests named "BUG: ..." assert the correct behaviour for a known defect. They are skipped until it is fixed; RUN_BUG_TESTS=1 runs them. */
const bug = process.env.RUN_BUG_TESTS ? test : test.skip

// ── Seeded generator and property runner ────────────────────────────────────

const envInt = (name: string, fallback: number) => { const raw = process.env[name], n = Number(raw); return raw !== undefined && raw.trim() !== "" && Number.isFinite(n) ? Math.floor(n) : fallback }
const SEED = envInt("FUZZ_SEED", 20261205) >>> 0
const RUNS = Math.max(1, envInt("FUZZ_RUNS", 60))
const TIMEOUT = 120_000
/** One scratch directory for the whole file; every run gets its own files inside it. */
const ROOT = realpathSync(tempDir("roguescientist-fuzz-"))
/**
 * The database file of one run of a property. The file of the run before it is removed first (three exact names,
 * nothing recursive), so a whole run of this file leaves a few megabytes behind and not one database per run.
 * A failing run stops its property, so its database stays where the failure message can be checked against it.
 */
const lastDb = new Map<string, string>()
function scratchDb(kind: string, seed: number): string {
  const before = lastDb.get(kind), path = join(ROOT, `${kind}-${seed}.db`)
  if (before && before !== path) for (const side of ["", "-wal", "-shm"]) rmSync(before + side, { force: true })
  lastDb.set(kind, path)
  return path
}
const YAML = (Bun as any).YAML as { parse(text: string): unknown; stringify(value: unknown, replacer?: null, space?: number): string }

function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
/** FNV-1a: gives each property its own stream from the same seed. */
const hash = (s: string) => { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) } return h >>> 0 }

class Rng {
  private next: () => number
  constructor(seed: number) { this.next = mulberry32(seed) }
  /** Uniform in [0, 1). */
  real() { return this.next() }
  /** Whole number from min to max, both included. */
  int(min: number, max: number) { return min + Math.floor(this.next() * (max - min + 1)) }
  chance(p: number) { return this.next() < p }
  pick<T>(from: readonly T[]): T { if (!from.length) throw new Error("pick from an empty list"); return from[Math.floor(this.next() * from.length)]! }
  /** Pick by weight: weighted([[3, "common"], [1, "rare"]]). */
  weighted<T>(table: ReadonlyArray<readonly [number, T]>): T {
    let at = this.next() * table.reduce((sum, [w]) => sum + w, 0)
    for (const [w, value] of table) { at -= w; if (at < 0) return value }
    return table[table.length - 1]![1]
  }
  shuffle<T>(list: readonly T[]): T[] {
    const out = [...list]
    for (let i = out.length - 1; i > 0; i--) { const j = this.int(0, i); [out[i], out[j]] = [out[j]!, out[i]!] }
    return out
  }
  some<T>(list: readonly T[], max: number): T[] { return this.shuffle(list).slice(0, this.int(0, Math.min(max, list.length))) }
}

type Log = (step: string) => void

/** Short, safe rendering of any value for step logs and failure messages. */
function show(value: unknown, max = 200): string {
  let s: string
  try {
    s = JSON.stringify(value, (_k, v) => (typeof v === "number" && !Number.isFinite(v) ? `<${v}>` : typeof v === "string" && v.length > 80 ? `${v.slice(0, 40)}...<${v.length} chars>` : v === undefined ? "<undefined>" : v)) ?? String(value)
  } catch { s = `<${typeof value} that cannot be printed>` }
  return s.length > max ? `${s.slice(0, max)}...<${s.length} chars>` : s
}
function check(ok: unknown, message: string | (() => string)): asserts ok { if (!ok) throw new Error(typeof message === "string" ? message : message()) }
/** Deep equality for JSON-like data: own keys only, a missing key equals an undefined one, NaN equals NaN, -0 equals 0. */
function same(a: unknown, b: unknown): boolean {
  if (Object.is(a, b) || (a === 0 && b === 0)) return true
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  if (Array.isArray(a)) { const other = b as unknown[]; return a.length === other.length && a.every((x, i) => same(x, other[i])) }
  const x = a as Record<string, unknown>, y = b as Record<string, unknown>
  const kx = Object.keys(x).filter(k => x[k] !== undefined), ky = Object.keys(y).filter(k => y[k] !== undefined)
  return kx.length === ky.length && kx.every(k => Object.prototype.hasOwnProperty.call(y, k) && same(x[k], y[k]))
}
function checkSame(actual: unknown, expected: unknown, what: string) { if (!same(actual, expected)) throw new Error(`${what}: got ${show(actual, 700)}, expected ${show(expected, 700)}`) }
const jsonClone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T

function report(name: string, seed: number, steps: string[], err: unknown): Error {
  const message = [
    `property failed: ${name}`,
    `seed ${seed}. Replay with: FUZZ_SEED=${seed} FUZZ_RUNS=1 bun test tests/fuzz.test.ts`,
    String((err as Error)?.message ?? err),
    `steps (${steps.length}):`,
    ...steps.map((s, i) => `  ${i + 1}. ${s}`),
  ].join("\n")
  return new Error(message, { cause: err })
}
/** Run `body` once per seed. `share` scales the number of runs for cheap or costly properties. */
function property(name: string, share: number, body: (r: Rng, log: Log, seed: number) => void) {
  test(name, () => {
    for (let i = 0, runs = Math.max(1, Math.round(RUNS * share)); i < runs; i++) {
      const seed = (SEED + i) >>> 0, steps: string[] = []
      try { body(new Rng((seed ^ hash(name)) >>> 0), s => { steps.push(s) }, seed) }
      catch (err) { throw report(name, seed, steps, err) }
    }
  }, TIMEOUT)
}

// ── Shared value generators ─────────────────────────────────────────────────

const INHERITED = ["__proto__", "constructor", "toString", "valueOf", "hasOwnProperty"]
const WORDS = ["alpha", "beta", "gamma", "cache", "deploy", "src", "main.ts", "README", "fix", "the", "bug", "run", "tests", "Port", "8080"]
const ODD = ["", " ", "  ", "\n", "\t", "\r\n", "é", "ñ", "日本語", "のテスト", "\u{1F680}", "\u{1F525}", "\u{1F468}\u200D\u{1F469}\u200D\u{1F467}",
  "\u0627\u0644\u0639\u0631\u0628\u064A\u0629", "e\u0301", "\u202Eabc", "\u200B", "'", "\"", "\\", "`", "%", "_", "#", ": ", "- ", "{{input}}", "{{steps.s1.output}}", "<b>", "&amp;", "$HOME", "~", "..", "/",
  "null", "true", "yes", "no", "1e3", "0x10", "-", "---", "...", "|", ">", "[", "]", "{", "}", ",", "*", "&", "!", "@", "?"]
const LONE = ["\uD800", "\uDFFF", "\uD83D", "\uDE00"]

interface TextOptions { nul?: boolean; lone?: boolean; long?: boolean }
/** Text of mixed scripts. Well formed unless `lone` asks for lone surrogates; NUL characters only with `nul`. */
function text(r: Rng, o: TextOptions = {}): string {
  const parts: string[] = []
  for (let i = 0, n = r.weighted([[2, 0], [6, 1], [6, 2], [4, 4], [1, 9]]); i < n; i++) {
    const k = r.int(0, 9)
    parts.push(k < 5 ? r.pick(WORDS) : k < 8 ? r.pick(ODD) : k === 8 ? (o.nul ? "\u0000" : " ") : o.lone ? r.pick(LONE) : r.pick(INHERITED))
    if (r.chance(0.5)) parts.push(" ")
  }
  return parts.join("") + (o.long && r.chance(0.06) ? r.pick(["x", "ab ", "é", "\u{1F680}"]).repeat(r.int(500, 20_000)) : "")
}
/** An own enumerable property, also for "__proto__": what JSON.parse and the YAML parser produce. */
const setOwn = (o: object, k: string, v: unknown) => { Object.defineProperty(o, k, { value: v, enumerable: true, writable: true, configurable: true }) }

interface JunkOptions { depth?: number; nan?: boolean; lone?: boolean; nul?: boolean; avoidKeys?: readonly string[] }
const junkKey = (r: Rng, o: JunkOptions = {}): string => { for (;;) { const k = r.weighted([[4, r.pick(WORDS)], [3, r.pick(INHERITED)], [2, r.pick(ODD)]]); if (!o.avoidKeys?.includes(k)) return k } }
/** A JSON-like value of any type: null, booleans, ordinary and extreme numbers, text, lists and mappings with awkward keys. */
function junk(r: Rng, o: JunkOptions = {}, level = 0): unknown {
  switch (r.int(0, level >= (o.depth ?? 4) ? 5 : 8)) {
    case 0: return null
    case 1: return r.chance(0.5)
    case 2: return r.pick([0, 1, -1, 2, 7, 42, 0.5, -0.25, 1e21, -1e21, 1e308, Number.MAX_SAFE_INTEGER, Number.MIN_SAFE_INTEGER, 2 ** 53 + 2, 5e-324, 123456789.125])
    case 3: return o.nan ? r.pick([NaN, Infinity, -Infinity]) : r.int(-1000, 1000)
    case 4: return text(r, { nul: o.nul, lone: o.lone, long: true })
    case 5: return r.pick(["", "0", "false", "null", "[]", "{}", "x"])
    case 6: return Array.from({ length: r.int(0, 4) }, () => junk(r, o, level + 1))
    default: { const out: Record<string, unknown> = {}; for (let i = 0, n = r.int(0, 4); i < n; i++) setOwn(out, junkKey(r, o), junk(r, o, level + 1)); return out }
  }
}
/** Wrap a value in `depth` levels of lists and mappings. */
function nest(r: Rng, value: unknown, depth: number, o: JunkOptions = {}): unknown {
  let out = value
  for (let i = 0; i < depth; i++) { if (r.chance(0.5)) out = [out]; else { const m = {}; setOwn(m, junkKey(r, o), out); out = m } }
  return out
}

// ── 1. Workspace ────────────────────────────────────────────────────────────

const DIRS: Dir[] = ["left", "right", "up", "down"]
const SESSIONS = ["s-alpha", "s-beta", "s-gamma", "s-delta"]
const CWDS = ["/work/app", "/work/app/packages/web", "/", "", "relative/dir", "/tmp/日本語", "/work/app/"]
const ids = (panes: Pane[]) => panes.map(p => p.id)
const tabPanes = (t: Tab): Pane[] => [...panesOf(t.root), ...t.floating.map(f => f.pane)]
const splitsOf = (n: Node | null): Array<Extract<Node, { type: "split" }>> => (!n || n.type !== "split" ? [] : [n, ...splitsOf(n.a), ...splitsOf(n.b)])
/** The tiles of a tree in order: single panes and stacks. */
const groups = (n: Node | null): Pane[][] => (!n ? [] : n.type === "split" ? [...groups(n.a), ...groups(n.b)] : [panesOf(n)])
/** Id of the pane in front of the stack that holds `id`; undefined when the pane is not stacked. */
function frontOf(n: Node | null, id: string): string | undefined {
  if (!n || n.type === "pane") return undefined
  if (n.type === "stack") return n.panes.some(p => p.id === id) ? n.panes[n.active]?.id : undefined
  return frontOf(n.a, id) ?? frontOf(n.b, id)
}
/** Ids of the panes whose tile is under the minimum size when the tree is laid out in `area`. */
const tight = (n: Node | null, area: Rect): string[] => (!n ? [] : place(n, area).tiles.filter(t => t.rect.w < MIN_W || t.rect.h < MIN_H + t.panes.length - 1).flatMap(t => ids(t.panes)))
const paneOk = (p: Pane | undefined) => !!p && typeof p.id === "string" && !!p.id && !!p.content && typeof p.content.type === "string"

/** What is wrong with a layout tree: empty splits or stacks, ratios outside (0, 1) or not finite, malformed panes. */
function treeProblems(node: Node | null | undefined, where: string, out: string[] = []): string[] {
  if (node === null) return out
  if (!node || typeof node !== "object") { out.push(`${where}: not a node (${show(node)})`); return out }
  if (node.type === "pane") { if (!paneOk(node.pane)) out.push(`${where}: malformed pane ${show(node.pane)}`) }
  else if (node.type === "stack") {
    if (!Array.isArray(node.panes) || node.panes.length < 2) out.push(`${where}: a stack of ${show(node.panes?.length)} panes`)
    else if (!Number.isInteger(node.active) || node.active < 0 || node.active >= node.panes.length) out.push(`${where}: stack front index ${node.active} of ${node.panes.length}`)
    for (const p of node.panes ?? []) if (!paneOk(p)) out.push(`${where}: malformed stacked pane ${show(p)}`)
  } else if (node.type === "split") {
    if (typeof node.id !== "string" || !node.id) out.push(`${where}: split without an id`)
    if (node.axis !== "x" && node.axis !== "y") out.push(`${where}: split axis ${show(node.axis)}`)
    if (typeof node.ratio !== "number" || !Number.isFinite(node.ratio) || node.ratio <= 0 || node.ratio >= 1) out.push(`${where}: split ratio ${node.ratio}`)
    if (!node.a || !node.b) out.push(`${where}: a split with an empty side`)
    else { treeProblems(node.a, `${where}.a`, out); treeProblems(node.b, `${where}.b`, out) }
  } else out.push(`${where}: unknown node type ${show((node as { type?: unknown }).type)}`)
  return out
}

/** What is wrong with a workspace: the invariants every operation has to keep. */
function workspaceProblems(ws: Workspace): string[] {
  const out: string[] = [], s = ws.state
  if (!Array.isArray(s.tabs) || s.tabs.length < 1) return [`there is no tab: ${show(s.tabs)}`]
  if (Object.keys(s.tabs).length !== s.tabs.length) out.push(`the tab list has holes or stray entries: ${show(Object.keys(s.tabs))}`)
  const paneAt = new Map<string, string>(), tabIds = new Set<string>(), splitIds = new Set<string>()
  const lists: Array<[string, Tab[]]> = [["tab", s.tabs], ["closed tab", s.closed]]
  for (const [label, tabs] of lists) for (let i = 0; i < tabs.length; i++) {
    const t = tabs[i], where = `${label} ${i}`
    if (!t || typeof t !== "object") { out.push(`${where} is ${show(t)}`); continue }
    if (typeof t.id !== "string" || !t.id) out.push(`${where}: id ${show(t.id)}`)
    if (tabIds.has(t.id)) out.push(`${where}: its id is used by another tab`)
    tabIds.add(t.id)
    if (typeof t.name !== "string" || typeof t.cwd !== "string") out.push(`${where}: name ${show(t.name)}, cwd ${show(t.cwd)}`)
    if (typeof t.zoomed !== "boolean" || typeof t.floatingVisible !== "boolean") out.push(`${where}: zoomed ${show(t.zoomed)}, floatingVisible ${show(t.floatingVisible)}`)
    const before = out.length
    treeProblems(t.root, `${where} root`, out)
    if (!Array.isArray(t.floating)) out.push(`${where}: floating is ${show(t.floating)}`)
    else for (const f of t.floating) if (!f || !paneOk(f.pane) || ![f.x, f.y, f.w, f.h].every(n => typeof n === "number" && Number.isFinite(n))) out.push(`${where}: malformed floating pane ${show(f)}`)
    if (out.length > before) continue
    const panes = tabPanes(t)
    for (const p of panes) { if (paneAt.has(p.id)) out.push(`pane ${p.id} appears in ${paneAt.get(p.id)} and in ${where}`); paneAt.set(p.id, where) }
    for (const sp of splitsOf(t.root)) { if (splitIds.has(sp.id)) out.push(`${where}: split id ${sp.id} is used twice`); splitIds.add(sp.id) }
    if (!panes.length) out.push(`${where} has no pane at all`)
    else if (!panes.some(p => p.id === t.focus)) out.push(`${where}: the focused pane ${show(t.focus)} is not in the tab`)
    else if (!t.floatingVisible && t.floating.some(f => f.pane.id === t.focus)) out.push(`${where}: the focused pane is a floating pane while the floating panes are hidden`)
  }
  if (!s.tabs.some(t => t && t.id === s.active)) out.push(`the active tab ${show(s.active)} does not exist`)
  if (s.closed.length > 10) out.push(`${s.closed.length} closed tabs are kept`)
  return out
}

/** What a restart is expected to bring back: the same tabs and panes, terminals replaced by fresh panes, no closed tabs. */
function restoredView(state: WorkspaceState): WorkspaceState {
  const s = jsonClone(state)
  const fresh = (p: Pane): Pane => (p.content.type === "terminal" ? { ...p, content: { type: "new" } } : p)
  const walk = (n: Node | null): Node | null => (!n ? n : n.type === "pane" ? leaf(fresh(n.pane)) : n.type === "stack" ? { ...n, panes: n.panes.map(fresh) } : { ...n, a: walk(n.a)!, b: walk(n.b)! })
  return { tabs: s.tabs.map(t => ({ ...t, root: walk(t.root), floating: t.floating.map(f => ({ ...f, pane: fresh(f.pane) })) })), active: s.active, closed: [] }
}
const openWorkspace = (name: string) => { const path = join(ROOT, `${name}.db`), store = new Store(path); return { path, store, ws: new Workspace(store, new Bus(), "/work/app") } }

describe("workspace", () => {
  // Property: whatever sequence of tab and pane commands runs, with valid and with deliberately wrong arguments,
  // nothing throws, the invariants of workspaceProblems hold, each command does what its name says, and a second
  // Workspace built over the same store restores an equivalent layout.
  property("workspace: random commands keep tabs, panes, focus and the saved layout consistent", 1, (r, log, seed) => {
    const path = scratchDb("workspace", seed)
    let store = new Store(path), ws = new Workspace(store, new Bus(), "/work/app")
    const tabs = () => ws.state.tabs
    const tabIds = () => tabs().map(t => t.id)
    const content = (): PaneContent => r.weighted<() => PaneContent>([
      [3, () => ({ type: "new" })],
      [1, () => ({ type: "new", draft: text(r, { nul: true, lone: true }) })],
      [1, () => ({ type: "new", target: { provider: r.pick(["sim", "claude", "codex"]), model: r.chance(0.5) ? "m1" : undefined } })],
      [4, () => ({ type: "session", sessionId: r.pick(SESSIONS) })],
      [1, () => ({ type: "logs", sessionId: r.chance(0.5) ? r.pick(SESSIONS) : undefined })],
      [2, () => ({ type: "terminal", termId: `term${r.int(1, 99)}` })],
      [1, () => ({ type: "file", path: `/work/app/${text(r)}` })],
      [1, () => ({ type: "diff", cwd: "/work/app" })],
      [1, () => ({ type: "activity", runId: r.chance(0.5) ? "run1" : undefined })],
    ])()
    /** A tab by position, or now and then an id no open tab has. `at` is -1 for those. */
    const anyTab = (): { id: string; at: number; label: string } => {
      if (r.chance(0.85)) { const at = r.int(0, tabs().length - 1); return { id: tabs()[at]!.id, at, label: `tab#${at}` } }
      const kind = r.pick(["empty", "nope", "closed", "pane"] as const)
      return { id: kind === "closed" ? ws.state.closed[0]?.id ?? "gone" : kind === "pane" ? ws.tab.focus : kind === "empty" ? "" : "nope", at: -1, label: `unknown tab (${kind})` }
    }
    /** A pane of the active tab by position, or a pane of another tab, or an id no pane has. */
    const anyPane = (): { id: string; where: "here" | "elsewhere" | "nowhere"; label: string } => {
      const here = tabPanes(ws.tab), k = r.real()
      if (k < 0.85 && here.length) { const at = r.int(0, here.length - 1); return { id: here[at]!.id, where: "here", label: `pane#${at}` } }
      const others = tabs().filter(t => t.id !== ws.state.active && tabPanes(t).length)
      if (k < 0.93 && others.length) { const t = r.pick(others), list = tabPanes(t), at = r.int(0, list.length - 1); return { id: list[at]!.id, where: "elsewhere", label: `tab#${tabs().indexOf(t)}/pane#${at}` } }
      const kind = r.pick(["empty", "nope", "tab"] as const)
      return { id: kind === "tab" ? ws.state.active : kind === "empty" ? "" : "nope", where: "nowhere", label: `unknown pane (${kind})` }
    }
    /** True when the tiles of the selected tab with one more pane beside `anchor` fit the area: such a split may not be refused. */
    const fits = (how: "right" | "down" | "stack", anchor: string | undefined) => {
      const root = ws.tab.root
      if (!root || anchor === undefined) return true
      const need = minSize(splitPane(root, anchor, P("probe"), how))
      return need.w <= ws.bounds.w && need.h <= ws.bounds.h
    }
    /** The same for a pane that may go beside a tile (the focused one, else the first) in any way there is room for. */
    const fitsSomehow = (anchor = [ws.tab.focus, ids(panesOf(ws.tab.root))[0]].find(id => id !== undefined && !!findPane(ws.tab.root, id))) => fits("right", anchor) || fits("down", anchor) || fits("stack", anchor)
    /** The panes of the selected tab that are under the minimum size now and were not when its tiles were `before`. A tab without tiles gets its first one whatever the area. */
    const squeezed = (before: Node | null) => { const were = tight(before, ws.bounds); return before ? tight(ws.tab.root, ws.bounds).filter(id => !were.includes(id)) : [] }

    const ops: Array<readonly [number, () => void]> = [
      [2, () => {
        const w = r.pick([1, 2, 3, 17, 33, 40, 80, 120, 200, 400, r.int(1, 400)]), h = r.pick([1, 2, 5, 10, 24, 36, 60, 120, r.int(1, 120)])
        log(`bounds = ${w}x${h}`); ws.bounds = { x: 0, y: 0, w, h }
      }],
      [1, () => { log("save, quit and start again"); ws.save(); store.close(); store = new Store(path); ws = new Workspace(store, new Bus(), "/elsewhere"); check(ws.restored, "the layout was not restored at the next start") }],
      [5, () => {
        const cwd = r.chance(0.3) ? undefined : r.pick(CWDS), name = r.chance(0.6) ? undefined : text(r), c = r.chance(0.5) ? undefined : content()
        log(`newTab(${show(cwd)}, ${show(name)}, ${show(c)})`)
        const n = tabs().length, tab = ws.newTab(cwd, name, c)
        check(tabs().length === n + 1 && tabs()[n]!.id === tab.id && ws.state.active === tab.id, "newTab did not add and select the new tab")
        check(tabPanes(tab).length === 1 && same(tabPanes(tab)[0]!.content, c ?? { type: "new" }), "the new tab does not hold exactly the pane asked for")
        if (name === undefined) check(tabs().filter(t => t.name === tab.name).length === 1, `the default tab name ${show(tab.name)} is already in use`)
        else check(tab.name === name, "newTab did not use the given name")
      }],
      [4, () => { const t = anyTab(), was = ws.state.active; log(`switchTab(${t.label})`); ws.switchTab(t.id); check(ws.state.active === (t.at >= 0 ? t.id : was), "switchTab selected the wrong tab") }],
      [2, () => {
        const n = tabs().length, i = r.pick([-1, 0, 1, 2, n - 1, n, 99, 1.5, NaN, Infinity, 1e9]), was = ws.state.active
        log(`switchTabIndex(${i})`); ws.switchTabIndex(i)
        check(ws.state.active === (Number.isInteger(i) && i >= 0 && i < n ? tabs()[i]!.id : was), "switchTabIndex selected the wrong tab")
      }],
      [3, () => {
        const n = tabs().length, i = tabs().findIndex(t => t.id === ws.state.active)
        // any number is a number of whole steps, and one that is not finite is no step at all
        const delta = r.weighted([[5, 1], [5, -1], [1, 0], [2, r.int(-n, n)], [1, r.int(0, 1000)], [1, r.pick([-7, -1000, 1.5, -2.5, NaN, Infinity, -Infinity])]]), by = Number.isFinite(delta) ? Math.trunc(delta) : 0
        log(`cycleTab(${delta})`); ws.cycleTab(delta)
        check(ws.state.active === tabs()[(((i + by) % n) + n) % n]!.id, "cycleTab landed on the wrong tab")
      }],
      [2, () => {
        const t = anyTab(), name = r.pick(["", "   ", "\n", text(r), " padded ", "x"]), was = tabs().map(x => x.name)
        log(`renameTab(${t.label}, ${show(name)})`); ws.renameTab(t.id, name)
        checkSame(tabs().map(x => x.name), was.map((old, i) => (i === t.at && name.trim() ? name.trim() : old)), "tab names after renameTab")
      }],
      [1, () => {
        const t = anyTab(), cwd = r.pick(CWDS), was = tabs().map(x => x.cwd)
        log(`setTabCwd(${t.label}, ${show(cwd)})`); ws.setTabCwd(t.id, cwd)
        checkSame(tabs().map(x => x.cwd), was.map((old, i) => (i === t.at ? cwd : old)), "tab directories after setTabCwd")
      }],
      [3, () => {
        // a tab moves by the whole part of the number, and not at all by one that is not finite
        const t = anyTab(), delta = r.pick([1, -1, 1, -1, 0, 2, -2, 99, -99, 0.5, -1.5, NaN, Infinity]), was = tabIds(), want = [...was], j = t.at + (Number.isFinite(delta) ? Math.trunc(delta) : 0)
        log(`moveTab(${t.label}, ${delta})`); ws.moveTab(t.id, delta)
        if (t.at >= 0 && j >= 0 && j < want.length) { want[t.at] = was[j]!; want[j] = was[t.at]! }
        checkSame(tabIds(), want, "tab order after moveTab")
      }],
      [2, () => {
        const t = anyTab(), n = tabs().length, index = r.pick([0, 1, 2, n - 1, n, n + 5, -1, -99, 1e9, 1.5, NaN]), was = tabIds(), want = [...was]
        log(`moveTabTo(${t.label}, ${index})`); ws.moveTabTo(t.id, index)
        if (!Number.isInteger(index)) { checkSame([...tabIds()].sort(), [...was].sort(), "the set of tabs after moveTabTo"); return }
        if (t.at >= 0 && index !== t.at) { want.splice(t.at, 1); want.splice(Math.max(0, Math.min(want.length, index)), 0, t.id) }
        checkSame(tabIds(), want, "tab order after moveTabTo")
      }],
      [3, () => {
        const t = anyTab(), was = tabIds(), wasActive = ws.state.active, kept = ws.state.closed.length, cwd = t.at >= 0 ? tabs()[t.at]!.cwd : ""
        log(`closeTab(${t.label})`); ws.closeTab(t.id)
        if (t.at < 0) { checkSame(tabIds(), was, "tabs after closing an unknown tab"); return }
        check(ws.state.closed[0]?.id === t.id && ws.state.closed.length === Math.min(10, kept + 1), "the closed tab was not kept for reopening")
        if (was.length === 1) { check(tabs().length === 1 && tabs()[0]!.id !== t.id && tabs()[0]!.cwd === cwd && tabPanes(tabs()[0]!).length === 1 && ws.state.active === tabs()[0]!.id, "closing the only tab did not leave one fresh tab in the same directory"); return }
        const rest = was.filter(id => id !== t.id)
        checkSame(tabIds(), rest, "tabs after closeTab")
        check(ws.state.active === (wasActive === t.id ? rest[Math.max(0, t.at - 1)]! : wasActive), "closeTab selected the wrong tab")
      }],
      [2, () => {
        const closed = ws.state.closed.map(t => t.id), was = tabIds(), state = ws.state
        log("reopenTab()"); const ok = ws.reopenTab()
        check(ok === closed.length > 0, `reopenTab returned ${ok} with ${closed.length} closed tabs`)
        if (!ok) { check(ws.state === state, "reopenTab with nothing to reopen changed something"); return }
        checkSame(tabIds(), [...was, closed[0]!], "tabs after reopenTab")
        check(ws.state.active === closed[0], "the reopened tab is not selected")
        checkSame(ws.state.closed.map(t => t.id), closed.slice(1), "closed tabs after reopenTab")
      }],
      [6, () => {
        const p = anyPane(), state = ws.state, had = ws.tab.focus === p.id
        log(`focus(${p.label})`); ws.focus(p.id)
        if (p.where !== "here") { check(ws.state === state, "focusing a pane that is not in this tab changed something"); return }
        const front = frontOf(ws.tab.root, p.id)
        // a pane that already has the focus is left as it is, also when another pane is recorded as the front of
        // its stack (attach() stacks a pane without moving the focus)
        check(ws.tab.focus === p.id && (had || front === undefined || front === p.id), "the pane was not focused and brought to the front of its stack")
      }],
      [5, () => {
        const dir = r.chance(0.95) ? r.pick(DIRS) : ("sideways" as Dir), state = ws.state, was = ws.tab.focus, floating = ws.isFloating(was)
        log(`focusDir(${dir})`); const moved = ws.focusDir(dir)
        if (!moved) check(ws.state === state, "focusDir reported no move but changed the layout")
        else check(!floating && ws.tab.focus !== was && panesOf(ws.tab.root).some(p => p.id === ws.tab.focus), "focusDir moved from or to a pane that is not tiled")
      }],
      [4, () => {
        const all = tabPanes(ws.tab).filter(p => ws.tab.floatingVisible || !ws.isFloating(p.id)), n = all.length, i = all.findIndex(p => p.id === ws.tab.focus), state = ws.state
        // any number is a number of whole steps, and one that is not finite is no step at all
        const delta = n < 2 ? r.pick([1, -1]) : r.weighted([[5, 1], [3, -1], [1, r.int(1 - n, n)], [1, r.int(0, 50)], [1, r.pick([-7, -100, 1.5, NaN, -Infinity])]]), by = Number.isFinite(delta) ? Math.trunc(delta) : 0
        log(`focusNext(${delta})`); ws.focusNext(delta)
        if (n < 2) check(ws.state === state, "focusNext with fewer than two panes on screen changed something")
        else check(ws.tab.focus === all[(((i + by) % n) + n) % n]!.id, "focusNext landed on the wrong pane")
      }],
      [8, () => {
        const how = r.weighted([[4, "right"], [4, "down"], [3, "stack"], [1, "diagonal" as "down"]] as const), c = r.chance(0.4) ? content() : undefined, target = r.chance(0.5) ? undefined : anyPane()
        const tiled = ids(panesOf(ws.tab.root)), wanted = target?.id ?? ws.tab.focus, anchor = tiled.includes(wanted) ? wanted : tiled[0]
        const group = anchor === undefined ? [] : ids(groups(ws.tab.root).find(g => g.some(p => p.id === anchor))!)
        log(`split(${how}, ${show(c)}, ${target ? target.label : "the focused pane"})`)
        const state = ws.state, room = fits(how, anchor), root = ws.tab.root
        const pane = ws.split(how, c, target?.id), now = ids(panesOf(ws.tab.root))
        // refused, with the reason and nothing changed, only when the tiles with one more pane do not fit the area
        if ("refused" in pane) { check(!room && !!pane.refused && ws.state === state, "split was refused although there was room, gave no reason or changed something"); return }
        check(ws.tab.focus === pane.id && now.length === tiled.length + 1 && same(pane.content, c ?? { type: "new" }), "split did not add and focus one new tiled pane")
        check(!squeezed(root).length, "split left a pane under its minimum size")
        if (anchor === undefined) { checkSame(now, [pane.id], "the tiles after splitting a tab without tiles"); return }
        // the new pane sits right after the pane or stack it was split from
        const end = tiled.indexOf(group[group.length - 1]!)
        checkSame(now, [...tiled.slice(0, end + 1), pane.id, ...tiled.slice(end + 1)], "pane order after split")
        const mates = ids(groups(ws.tab.root).find(g => g.some(p => p.id === pane.id))!)
        if (how === "stack") { checkSame(mates, [...group, pane.id], "the stack after split"); check(frontOf(ws.tab.root, pane.id) === pane.id, "the new stacked pane is not in front") }
        else checkSame(mates, [pane.id], "the tile of the new pane")
      }],
      [3, () => {
        const c = r.chance(0.4) ? content() : undefined, n = panesOf(ws.tab.root).length
        const state = ws.state, room = fitsSomehow(), root = ws.tab.root
        log(`splitAuto(${show(c)})`); const pane = ws.splitAuto(c)
        // refused, with the reason and nothing changed, only when neither a split nor a stack fits the area
        if ("refused" in pane) { check(!room && !!pane.refused && ws.state === state, "splitAuto was refused although there was room, gave no reason or changed something"); return }
        check(ws.tab.focus === pane.id && panesOf(ws.tab.root).length === n + 1 && panesOf(ws.tab.root).some(p => p.id === pane.id), "splitAuto did not add and focus one new tiled pane")
        check(!squeezed(root).length, "splitAuto left a pane under its minimum size")
      }],
      // attach and adopt are how Rogue Scientist opens panes on its own, in whichever tab holds the pane named: one new tiled
      // pane there, and the selected tab, every focus, the floating panes and all other tabs stay as they were
      [3, () => {
        const how = r.weighted([[3, "right"], [3, "down"], [3, "stack"], [1, "diagonal" as "down"]] as const), c = content(), p = anyPane(), state = ws.state
        const holder = tabs().find(t => tabPanes(t).some(x => x.id === p.id)), tiled = holder ? ids(panesOf(holder.root)) : []
        const even = !holder || r.chance(0.5) ? [] : [...r.some(tiled, 3), ...(r.chance(0.2) ? ["nope"] : [])]
        const anchor = tiled.includes(p.id) ? p.id : tiled[tiled.length - 1]
        const group = anchor === undefined ? [] : ids(groups(holder!.root).find(g => g.some(x => x.id === anchor))!)
        log(`attach(${how}, ${show(c)}, ${p.label}, evening out tiles ${show(even.map(id => tiled.indexOf(id)))})`)
        const pane = ws.attach(how, c, p.id, even)
        if (!holder) { check(pane === undefined && ws.state === state, "attach beside a pane that is nowhere opened something"); return }
        const now = tabs().find(t => t.id === holder.id)!
        check(!!pane && same(pane.content, c) && ws.state.active === state.active && now.focus === holder.focus && same(now.floating, holder.floating), "attach did not leave the selected tab, the focus and the floating panes alone")
        check(tabs().length === state.tabs.length && tabs().every(t => t.id === holder.id || state.tabs.includes(t)), "attach changed another tab")
        if (anchor === undefined) { checkSame(ids(panesOf(now.root)), [pane.id], "the tiles after attaching to a tab without tiles"); return }
        // the new pane sits right after the pane or stack it was put beside; beside a floating pane, after the last tile
        const end = tiled.indexOf(group[group.length - 1]!)
        checkSame(ids(panesOf(now.root)), [...tiled.slice(0, end + 1), pane.id, ...tiled.slice(end + 1)], "pane order after attach")
        checkSame(ids(groups(now.root).find(g => g.some(x => x.id === pane.id))!), how === "stack" ? [...group, pane.id] : [pane.id], "the tile of the attached pane")
      }],
      [3, () => {
        const c = content(), p = anyPane(), state = ws.state, holder = tabs().find(t => tabPanes(t).some(x => x.id === p.id)), all = holder ? ids(tabPanes(holder)) : []
        const group = !holder || r.chance(0.3) ? [] : [...r.some(all.filter(id => id !== p.id), 4), ...(r.chance(0.15) ? ["nope"] : [])]
        log(`adopt(${p.label}, ${show(c)}, group of panes ${show(group.map(id => all.indexOf(id)))})`)
        const pane = ws.adopt(p.id, c, group)
        if (!holder) { check(pane === undefined && ws.state === state, "adopt for an owner that is nowhere opened something"); return }
        const now = tabs().find(t => t.id === holder.id)!
        check(!!pane && same(pane.content, c) && panesOf(now.root).some(x => x.id === pane.id), "adopt did not open one tiled pane in the tab of its owner")
        checkSame(ids(tabPanes(now)).filter(id => id !== pane.id), all, "the other panes after adopt")
        check(ws.state.active === state.active && now.focus === holder.focus && tabs().length === state.tabs.length && tabs().every(t => t.id === holder.id || state.tabs.includes(t)), "adopt moved a focus, changed the selected tab or touched another tab")
      }],
      [3, () => {
        const c = r.chance(0.4) ? content() : undefined, n = ws.tab.floating.length
        log(`float(${show(c)})`); const pane = ws.float(c), f = ws.tab.floating[n]
        check(!!f && f.pane.id === pane.id && ws.tab.floating.length === n + 1 && ws.tab.focus === pane.id && ws.tab.floatingVisible, "float did not add, show and focus one floating pane")
        check(f.x >= 0 && f.y >= 0 && f.w >= 24 && f.h >= 6 && same(pane.content, c ?? { type: "new" }), `the new floating pane is not usable: ${show(f)}`)
      }],
      [3, () => {
        const tab = ws.tab, n = tab.floating.length, visible = tab.floatingVisible, state = ws.state
        log("toggleFloatingLayer()"); const refusal = ws.toggleFloatingLayer()
        // floating panes that are all a tab has stay in view: hiding them is refused, with the reason and nothing changed
        if (n && visible && !tab.root) { check(!!refusal?.refused && ws.state === state, "hiding the floating panes of a tab without tiles was not refused"); return }
        check(!refusal, "the floating layer was not switched although the tab has tiles or nothing floating")
        if (!n) { check(ws.tab.floating.length === 1 && ws.tab.floatingVisible && ws.tab.focus === ws.tab.floating[0]!.pane.id, "toggling an empty floating layer did not open a floating pane"); return }
        check(ws.tab.floating.length === n && ws.tab.floatingVisible === !visible, "the floating layer did not switch")
        check(ws.isFloating(ws.tab.focus) === ws.tab.floatingVisible, "after switching the floating layer the focus is on the other layer")
      }],
      [3, () => {
        const target = r.chance(0.5) ? undefined : anyPane(), tab = ws.tab, id = target?.id ?? tab.focus, state = ws.state
        const floating = ws.isFloating(id), tiled = ids(panesOf(tab.root)), room = fitsSomehow(tiled[0])
        log(`toggleFloat(${target ? target.label : "the focused pane"})`); const refusal = ws.toggleFloat(target?.id)
        // embedding is refused, with the reason and nothing changed, only when the tiles with one more pane do not fit the area
        if (refusal) { check(floating && !room && !!refusal.refused && ws.state === state, "toggleFloat was refused although there was room, gave no reason or changed something"); return }
        if (floating) check(!ws.isFloating(id) && panesOf(ws.tab.root).some(p => p.id === id) && ws.tab.focus === id && !squeezed(tab.root).length, "a floating pane was not embedded and focused, or a pane was left under its minimum size")
        else if (tiled.includes(id) && tiled.length >= 2) check(ws.isFloating(id) && !panesOf(ws.tab.root).some(p => p.id === id) && ws.tab.floatingVisible && ws.tab.focus === tab.focus && panesOf(ws.tab.root).length === tiled.length - 1, "a tiled pane was not floated")
        else check(ws.state === state, "toggleFloat on a pane that cannot be floated changed something")
      }],
      [3, () => {
        const list = ws.tab.floating, at = list.length && r.chance(0.7) ? r.int(0, list.length - 1) : -1, p = at >= 0 ? { id: list[at]!.pane.id, label: `floating#${at}` } : anyPane()
        // a number that is not finite leaves that side of the pane as it was
        const num = () => r.pick([0, 1, 5, -1, -50, 39.5, 1e6, 1e12, NaN, Infinity, r.int(0, 200)]), or = (n: number | undefined, old: number) => (n !== undefined && Number.isFinite(n) ? n : old)
        const x = num(), y = num(), w = r.chance(0.5) ? undefined : num(), h = r.chance(0.5) ? undefined : num(), was = list.map(f => ({ ...f }))
        log(`moveFloating(${p.label}, ${x}, ${y}, ${w}, ${h})`); ws.moveFloating(p.id, x, y, w, h)
        checkSame(ws.tab.floating, was.map(f => (f.pane.id === p.id ? { ...f, x: Math.max(0, or(x, f.x)), y: Math.max(0, or(y, f.y)), w: Math.max(24, or(w, f.w)), h: Math.max(6, or(h, f.h)) } : f)), "floating panes after moveFloating")
      }],
      [6, () => {
        const target = r.chance(0.4) ? undefined : anyPane(), tab = ws.tab, id = target?.id ?? tab.focus, label = target ? target.label : "the focused pane"
        const all = ids(tabPanes(tab)), wasTabs = tabIds()
        log(`closePane(${label})`); ws.closePane(target?.id)
        if (!all.includes(id)) { checkSame(tabIds(), wasTabs, "tabs after closing a pane that is not in this tab"); checkSame(ids(tabPanes(ws.tab)), all, "panes after closing a pane that is not in this tab"); check(ws.tab.focus === tab.focus, "closing a pane that is not in this tab moved the focus"); return }
        check(!tabs().some(t => tabPanes(t).some(p => p.id === id)), "the closed pane is still there")
        if (all.length > 1) {
          check(ws.tab.id === tab.id, "closing one of several panes left the tab")
          checkSame(ids(tabPanes(ws.tab)), all.filter(x => x !== id), "panes after closePane")
          if (id !== tab.focus) check(ws.tab.focus === tab.focus, "closing a pane that was not focused moved the focus")
        } else if (wasTabs.length > 1) { checkSame(tabIds(), wasTabs.filter(x => x !== tab.id), "tabs after closing the last pane of a tab"); check(ws.state.closed[0]?.id === tab.id, "the tab closed with its last pane cannot be reopened") }
        else check(ws.tab.id === tab.id && tabPanes(ws.tab).length === 1 && ws.tab.focus === tabPanes(ws.tab)[0]!.id, "closing the very last pane did not leave one fresh pane")
      }],
      [5, () => {
        const p = anyPane(), c = content(), state = ws.state
        log(`setContent(${p.label}, ${show(c)})`); ws.setContent(p.id, c)
        if (p.where === "nowhere") { check(ws.state === state, "setContent on an unknown pane changed something"); return }
        const found = tabs().flatMap(tabPanes).find(x => x.id === p.id)
        check(!!found && same(found.content, c), "setContent did not replace the content")
      }],
      [1, () => {
        const p = anyPane(), target = { provider: r.pick(["sim", "codex"]), model: r.chance(0.5) ? "big" : undefined }, before = ws.pane(p.id), state = ws.state
        log(`setTarget(${p.label}, ${show(target)})`); ws.setTarget(p.id, target)
        if (before?.content.type === "new") checkSame(ws.pane(p.id)?.content, { ...before.content, target }, "the pane after setTarget")
        else check(ws.state === state, "setTarget on a pane that is not a fresh one changed something")
      }],
      [2, () => { const was = ws.tab.zoomed; log("toggleZoom()"); ws.toggleZoom(); check(ws.tab.zoomed === !was, "toggleZoom did not switch") }],
      [4, () => {
        // a step that is not finite moves no divider (the ratios stay ones that workspaceProblems accepts)
        const dir = r.pick(DIRS), size = r.chance(0.6) ? undefined : r.pick([0.04, 0.5, -0.3, 0, 5, -5, 1e9, 1e-9, NaN, Infinity]), was = ids(tabPanes(ws.tab)), f = ws.tab.floating.find(x => x.pane.id === ws.tab.focus)
        log(`resize(${dir}, ${size})`); ws.resize(dir, size)
        checkSame(ids(tabPanes(ws.tab)), was, "panes after resize")
        if (f) checkSame(ws.tab.floating.find(x => x.pane.id === f.pane.id), { ...f, x: Math.max(0, f.x), y: Math.max(0, f.y), w: Math.max(24, f.w + (dir === "right" ? 4 : dir === "left" ? -4 : 0)), h: Math.max(6, f.h + (dir === "down" ? 2 : dir === "up" ? -2 : 0)) }, "the floating pane after resize")
      }],
      [3, () => {
        const splits = splitsOf(ws.tab.root), at = splits.length && r.chance(0.85) ? r.int(0, splits.length - 1) : -1, id = at >= 0 ? splits[at]!.id : r.pick(["", "nope", ws.tab.focus])
        // a ratio that is not finite leaves the divider where it is
        const ratio = r.pick([0.5, 0.05, 0.95, 0, 1, -1, 2, 1 / 3, 1e9, -1e9, 1e-12, NaN, Infinity, -Infinity, r.real()])
        log(`setRatio(${at >= 0 ? `split#${at}` : "unknown split"}, ${ratio})`); ws.setRatio(id, ratio)
        checkSame(splitsOf(ws.tab.root).map(s => s.ratio), splits.map((s, i) => (i === at && Number.isFinite(ratio) ? Math.max(0.05, Math.min(0.95, ratio)) : s.ratio)), "split ratios after setRatio")
      }],
      [1, () => {
        const was = ids(panesOf(ws.tab.root))
        log("equalize()"); ws.equalize(); const once = splitsOf(ws.tab.root).map(s => s.ratio); ws.equalize()
        checkSame(ids(panesOf(ws.tab.root)), was, "panes after equalize"); checkSame(splitsOf(ws.tab.root).map(s => s.ratio), once, "ratios after equalizing twice")
      }],
      [3, () => {
        const dir = r.pick(DIRS), tab = ws.tab, was = ids(panesOf(tab.root)), f = tab.floating.find(x => x.pane.id === tab.focus)
        log(`movePane(${dir})`); ws.movePane(dir)
        const now = ids(panesOf(ws.tab.root)), moved = now.filter((id, i) => id !== was[i])
        check(ws.tab.focus === tab.focus && now.length === was.length && [...now].sort().join() === [...was].sort().join() && (moved.length === 0 || (moved.length === 2 && moved.includes(tab.focus))), "movePane did more than swap the focused pane with one neighbour")
        if (f) checkSame(ws.tab.floating.find(x => x.pane.id === f.pane.id), { ...f, x: Math.max(0, f.x + (dir === "right" ? 4 : dir === "left" ? -4 : 0)), y: Math.max(0, f.y + (dir === "down" ? 2 : dir === "up" ? -2 : 0)), w: Math.max(24, f.w), h: Math.max(6, f.h) }, "the floating pane after movePane")
      }],
      [2, () => {
        const tab = ws.tab, all = ids(tabPanes(tab)), pane = ws.focused, state = ws.state, n = tabs().length
        log("breakToTab()"); ws.breakToTab()
        if (!pane || all.length < 2) { check(ws.state === state, "breakToTab with a single pane changed something"); return }
        const made = tabs()[n]
        check(tabs().length === n + 1 && !!made && ws.state.active === made.id && made.cwd === tab.cwd && made.focus === pane.id, "breakToTab did not open and select a new tab in the same directory")
        checkSame(tabPanes(made), [pane], "the panes of the new tab")
        checkSame(ids(tabPanes(tabs().find(t => t.id === tab.id)!)), all.filter(id => id !== pane.id), "the panes left in the old tab")
        check(tabs().filter(t => t.name === made.name).length === 1, "the new tab took a name that is already in use")
      }],
      [6, () => {
        const sid = r.chance(0.95) ? r.pick(SESSIONS) : text(r), where = r.weighted([[3, undefined], [2, "current"], [2, "split"], [2, "tab"], [2, "float"], [1, "elsewhere" as "current"]] as const)
        const tabName = r.chance(0.3) ? text(r) : undefined, cwd = r.chance(0.3) ? r.pick(CWDS) : undefined, found = ws.locate(sid), state = ws.state, room = fitsSomehow()
        log(`openSession(${show(sid)}, ${where}, ${show(tabName)}, ${show(cwd)})`); const refusal = ws.openSession(sid, where, tabName, cwd)
        // a conversation that was to open in a new pane is refused, with the reason and nothing changed, only when no pane fits
        if (refusal) { check(!found && where === "split" && !room && !!refusal.refused && ws.state === state, "openSession was refused although there was room, gave no reason or changed something"); return }
        const at = ws.locate(sid)
        check(!!at && at.tab.id === ws.state.active && ws.focused?.id === at.pane.id, "the session is not in the focused pane of the selected tab")
        if (found) check(at.pane.id === found.pane.id && (ws.tab.floatingVisible || !ws.isFloating(at.pane.id)), "a session that was already open was not brought to the front")
      }],
    ]

    try {
      for (let i = 0, n = r.int(15, 70); i < n; i++) {
        r.weighted(ops)()
        const problems = workspaceProblems(ws)
        check(!problems.length, () => problems.join("; "))
        // "in front of the person": exactly the conversations that a pane drawn in full, with at least its minimum size,
        // shows. Hidden floating panes draw nothing, a pane behind another in its stack is a title row, a maximized tile
        // hides the other tiles and has the whole area, and a tile under its minimum size shows little or nothing.
        // The conversation in the focused pane is among them whenever that pane is drawn with room for it.
        const tab = ws.tab, fronts = groups(tab.root).map(g => g.find(p => p.id === tab.focus) ?? g.find(p => p.id === frontOf(tab.root, p.id)) ?? g[0]!)
        const alone = tab.zoomed ? fronts.find(p => p.id === tab.focus) : undefined
        const small = alone ? tight(leaf(alone), ws.bounds) : tight(tab.root, ws.bounds)
        const drawn = [...(tab.floatingVisible ? tab.floating.map(f => f.pane) : []), ...(alone ? [alone] : fronts).filter(p => !small.includes(p.id))]
        for (const sid of SESSIONS) { const inFront = drawn.some(p => p.content.type === "session" && p.content.sessionId === sid); check(ws.sessionVisible(sid) === inFront, `conversation ${sid} ${inFront ? "does not count as visible although a pane drawn in full shows it" : "counts as visible although no pane drawn in full shows it"}`) }
        // a second workspace over the same store restores an equivalent layout
        ws.save()
        const second = new Store(path)
        try { const again = new Workspace(second, new Bus(), "/elsewhere"); check(again.restored, "the saved layout was not restored"); checkSame(again.state, restoredView(ws.state), "the restored layout") }
        finally { second.close() }
      }
      // A fresh start keeps the last layout aside: saving the untouched fresh tab must not erase it, and it can be brought back.
      log("start fresh over the same store, save untouched, then restore the previous layout")
      ws.save()
      const expected = restoredView(ws.state), saved = jsonClone({ ...ws.state, closed: [] }), other = new Store(path)
      try {
        const fresh = new Workspace(other, new Bus(), "/fresh", false)
        check(!fresh.restored && fresh.state.tabs.length === 1 && tabPanes(fresh.state.tabs[0]!).length === 1 && fresh.state.tabs[0]!.cwd === "/fresh", "a fresh start is not one new tab")
        checkSame(fresh.previous, expected, "the layout kept aside by a fresh start")
        fresh.save()
        checkSame(other.get<WorkspaceState | null>("workspace", null), saved, "the stored layout after saving an untouched fresh start")
        check(fresh.restorePrevious() && !fresh.restorePrevious(), "restorePrevious did not work exactly once")
        checkSame(fresh.state, expected, "the layout after restorePrevious")
        fresh.save()
      } finally { other.close() }
    } finally { try { ws.save() } catch { /* the failure being reported matters more */ } store.close() }
  })

  // Property: panes opened one after another for one owner (the helpers of a conversation, the agents of a run) all
  // land in the owner's tab in the order they were opened, the focus stays on the owner, the divider between the owner
  // and the first of them is never moved by the later ones, and once a pane had to be stacked every later one is
  // stacked too. (The owner's rectangle itself may still shrink by a row when a stack below it grows a title row.)
  property("workspace: panes adopted for one owner leave it the focus and its share", 2, (r, log, seed) => {
    const store = new Store(scratchDb("adopt", seed)), ws = new Workspace(store, new Bus(), "/work/app")
    try {
      const w = r.pick([20, 60, 80, 81, 100, 101, 120, 200, r.int(20, 300)]), h = r.pick([6, 16, 18, 19, 24, 36, 60, r.int(6, 80)])
      log(`bounds = ${w}x${h}`); ws.bounds = { x: 0, y: 0, w, h }
      const lead = ws.focused!, group: string[] = []
      let share: unknown, count = 1, stacked = false
      for (let i = 0, n = r.int(1, 9); i < n; i++) {
        log(`adopt(the owner, h${i + 1}, the ${group.length} panes opened so far)`)
        const pane = ws.adopt(lead.id, { type: "session", sessionId: `h${i + 1}` }, [...group])
        check(!!pane, "adopt returned nothing for an owner that is on screen")
        group.push(pane.id)
        const problems = workspaceProblems(ws)
        check(!problems.length, () => problems.join("; "))
        checkSame(ids(panesOf(ws.tab.root)), [lead.id, ...group], "the panes of the tab, in the order they were opened")
        check(ws.tab.focus === lead.id && !ws.tab.floating.length && ws.state.tabs.length === 1, "adopt moved the focus, opened a floating pane or a tab")
        const tiles = place(ws.tab.root!, ws.bounds).tiles, root = ws.tab.root!
        // the owner's side of the layout: alone on the first side of the top split, or in one stack with everything
        const mine = root.type === "split" ? { id: root.id, axis: root.axis, ratio: root.ratio, first: ids(panesOf(root.a)) } : { stack: root.type }
        if (i === 0) share = mine; else checkSame(mine, share, "the owner's side of the layout after one more pane")
        check(root.type !== "split" || (mine.first?.length === 1 && mine.first[0] === lead.id), "the owner no longer has the first side of the layout to itself")
        if (stacked) check(tiles.length === count, "a pane got a tile of its own after an earlier one had to be stacked")
        else if (tiles.length === count) stacked = true
        count = tiles.length
      }
    } finally { ws.save(); store.close() }
  })

  test("closing the last floating pane of a tab without tiles keeps the tab usable", () => {
    const { ws, store } = openWorkspace("bug-empty-tab")
    const tiled = ws.focused!, floating = ws.float()
    ws.closePane(tiled.id)      // the tab now holds only the floating pane
    ws.closePane(floating.id)   // ... and now nothing: no pane, focus ""
    try { expect(workspaceProblems(ws)).toEqual([]); expect(ws.focused).toBeDefined() } finally { ws.save(); store.close() }
  })

  test("the focused pane is one that is on screen", () => {
    const problems: string[] = []
    const hidden = (ws: Workspace) => ws.isFloating(ws.tab.focus) && !ws.tab.floatingVisible
    const a = openWorkspace("bug-hidden-focus-a")
    a.ws.float(); a.ws.toggleFloatingLayer()   // hide the floating pane: focus goes back to the tile
    a.ws.closePane()                           // close that tile: nothing is drawn any more
    if (hidden(a.ws)) problems.push("closing the last tile while floating panes are hidden leaves the focus on a hidden pane and an empty screen")
    a.ws.save(); a.store.close()
    const b = openWorkspace("bug-hidden-focus-b")
    const tile = b.ws.focused!
    b.ws.float(); b.ws.closePane(tile.id)      // only a floating pane is left
    b.ws.toggleFloatingLayer()                 // hide it
    if (hidden(b.ws)) problems.push("hiding the floating layer when nothing is tiled leaves the focus on a hidden pane and an empty screen")
    b.ws.save(); b.store.close()
    expect(problems).toEqual([])
  })

  test("openSession focuses the pane that shows the session, also when floating panes were hidden", () => {
    const { ws, store } = openWorkspace("bug-open-hidden")
    const first = ws.float({ type: "session", sessionId: "A" })
    ws.float({ type: "session", sessionId: "B" })
    ws.toggleFloatingLayer()   // hide both
    ws.openSession("A")
    try { expect(ws.tab.floatingVisible).toBe(true); expect(ws.focused?.id).toBe(first.id) } finally { ws.save(); store.close() }
  })

  test("closing a pane that does not have the focus disturbs nothing else", () => {
    const problems: string[] = []
    const a = openWorkspace("bug-close-other-a")
    const tile = a.ws.focused!, one = a.ws.float()
    a.ws.float()
    a.ws.focus(tile.id)
    a.ws.closePane(one.id)     // a floating pane that is not focused
    if (a.ws.tab.focus !== tile.id) problems.push("closing a floating pane that was not focused moved the focus off the tile that had it")
    a.ws.save(); a.store.close()
    const b = openWorkspace("bug-close-other-b")
    const last = b.ws.focused!
    b.ws.float()
    const second = b.ws.float()
    b.ws.closePane(last.id)    // the only tile, while the second floating pane has the focus
    if (b.ws.tab.focus !== second.id) problems.push("closing the last tile moved the focus from one floating pane to another")
    b.ws.save(); b.store.close()
    const c = openWorkspace("bug-close-other-c")
    c.ws.split("right"); c.ws.toggleZoom()
    c.ws.closePane("no-such-pane")
    if (!c.ws.tab.zoomed) problems.push("closing a pane that does not exist ended the zoom")
    c.ws.save(); c.store.close()
    expect(problems).toEqual([])
  })

  test("hiding the floating panes keeps the focus on the tile that had it", () => {
    const { ws, store } = openWorkspace("bug-hide-layer-focus")
    const second = ws.split("right") as Pane
    ws.float()
    ws.focus(second.id)
    ws.toggleFloatingLayer()
    try { expect(ws.tab.focus).toBe(second.id) } finally { ws.save(); store.close() }
  })

  test("a command that moves the focus to a stacked pane brings it to the front, as focus() does", () => {
    const problems: string[] = []
    const behind = (ws: Workspace) => { const front = frontOf(ws.tab.root, ws.tab.focus); return front !== undefined && front !== ws.tab.focus }
    // A stack shows its focused pane while the focus is in it, and the pane recorded as its front otherwise. focus()
    // keeps the two the same. When a command moves the focus without doing so, the stack flips to another pane as
    // soon as the focus moves to a neighbouring tile, and coming back lands on that other pane.
    const a = openWorkspace("bug-stack-front-a")
    a.ws.split("stack")          // two panes stacked, the new one in front
    a.ws.float()
    a.ws.toggleFloatingLayer()   // hide the floating pane: the focus goes to the stacked pane that was behind
    if (behind(a.ws)) problems.push("hiding the floating panes focuses a pane that is behind another in its stack")
    a.ws.save(); a.store.close()
    const b = openWorkspace("bug-stack-front-b")
    const first = b.ws.focused!, middle = b.ws.split("stack") as Pane
    b.ws.split("stack")          // three panes stacked
    b.ws.focus(middle.id)
    b.ws.closePane()             // close the middle one: the focus goes to the first, the stack's front to the third
    if (b.ws.tab.focus !== first.id || behind(b.ws)) problems.push("closing the middle pane of a stack leaves the focused pane behind another")
    b.ws.save(); b.store.close()
    expect(problems).toEqual([])
  })

  test("a conversation the person cannot see is not counted as in front of them", () => {
    // Lab asks sessionVisible() whether to announce "finished" or "is asking" in the inbox: yes means no announcement.
    // A hidden floating pane draws nothing at all, not even a title row.
    const { ws, store } = openWorkspace("bug-visible")
    ws.float({ type: "session", sessionId: "A" })
    ws.toggleFloatingLayer()   // the floating pane is hidden now, the focus is back on the tile
    try { expect(ws.tab.floatingVisible).toBe(false); expect(ws.sessionVisible("A")).toBe(false) } finally { ws.save(); store.close() }
  })

  test("panes that share room evenly differ by at most one cell, and adopt() opens none under its readable size", () => {
    const problems: string[] = []
    // four panes in a column of 39 rows: three dividers leave 36 rows, nine each
    let column: Node = leaf(P("p0"))
    for (let i = 1; i < 4; i++) column = splitPane(column, `p${i - 1}`, P(`p${i}`), "down")
    const heights = place(equalize(column), { x: 0, y: 0, w: 80, h: 39 }).tiles.map(t => t.rect.h)
    if (Math.max(...heights) - Math.min(...heights) > 1) problems.push(`equalize gives four panes in 39 rows the heights ${heights.join(", ")}`)
    // adopt() stacks a pane instead of splitting when "one more would leave panes too small to read" (9 rows, READABLE_H)
    const { ws, store } = openWorkspace("bug-even-shares")
    ws.bounds = { x: 0, y: 0, w: 120, h: 39 }
    const lead = ws.focused!, group: string[] = []
    for (let i = 1; i <= 4; i++) group.push(ws.adopt(lead.id, { type: "session", sessionId: `h${i}` }, [...group])!.id)
    const small = place(ws.tab.root!, ws.bounds).tiles.filter(t => t.rect.h < 9).map(t => `${t.panes.map(p => (p.content.type === "session" ? p.content.sessionId : "owner")).join("+")} has ${t.rect.h} rows`)
    if (small.length) problems.push(`after adopting four panes in 120x39: ${small.join(", ")}`)
    ws.save(); store.close()
    expect(problems).toEqual([])
  })

  test("tab and pane commands take any number without throwing or corrupting the layout", () => {
    const { ws, store } = openWorkspace("bug-numbers")
    const problems: string[] = []
    const attempt = (label: string, fn: () => void) => { try { fn() } catch (e) { problems.push(`${label} threw ${(e as Error).message}`) } for (const p of workspaceProblems(ws)) problems.push(`${label}: ${p}`) }
    ws.newTab(); ws.newTab(); ws.split("right"); ws.split("down")
    const split = splitsOf(ws.tab.root)[0]!.id, floating = ws.float()
    for (const delta of [-7, -100, 1.5, NaN, Infinity]) attempt(`cycleTab(${delta})`, () => ws.cycleTab(delta))
    for (const delta of [-7, -100, 1.5, NaN]) attempt(`focusNext(${delta})`, () => ws.focusNext(delta))
    attempt("setRatio(NaN)", () => ws.setRatio(split, NaN))
    attempt("moveFloating(NaN, -5, Infinity)", () => ws.moveFloating(floating.id, NaN, -5, Infinity))
    ws.focus(panesOf(ws.tab.root)[0]!.id)
    attempt("resize(right, NaN)", () => ws.resize("right", NaN))
    attempt("moveTab(0.5)", () => ws.moveTab(ws.state.active, 0.5))
    attempt("moveTab(NaN)", () => ws.moveTab(ws.state.active, NaN))
    try { expect(problems).toEqual([]) } finally { try { ws.save() } catch { /* a corrupted layout may not save */ } store.close() }
  })
})

// ── 2. Layout functions ─────────────────────────────────────────────────────

const P = (id: string): Pane => ({ id, content: { type: "new" } })
/** A tree built the way the workspace builds one: repeated splits and stacks, with some dividers moved. */
function randomTree(r: Rng, log: Log, maxPanes = 12): Node {
  let tree: Node = leaf(P("p0"))
  for (let n = 1, count = r.int(1, maxPanes); n < count; n++) {
    const target = r.pick(panesOf(tree)).id, how = r.pick(["right", "down", "stack"] as const)
    log(`splitPane(${target}, p${n}, ${how})`)
    tree = splitPane(tree, target, P(`p${n}`), how)
    const splits = splitsOf(tree)
    if (splits.length && r.chance(0.3)) { const at = r.int(0, splits.length - 1), ratio = r.pick([0.05, 0.2, 0.5, 0.8, 0.95, r.real()]); log(`setRatio(split#${at}, ${ratio})`); tree = setRatio(tree, splits[at]!.id, ratio) }
  }
  return tree
}
/** What is wrong with the rectangles place() gives. `roomy` adds what holds when the area is at least minSize(tree). */
function placementProblems(tree: Node, area: Rect, roomy: boolean): string[] {
  const out: string[] = [], { tiles, dividers } = place(tree, area), want = groups(tree)
  if (tiles.length !== want.length || tiles.some((t, i) => ids(t.panes).join() !== ids(want[i]!).join())) out.push("the tiles are not the panes of the tree in order")
  const within = (q: Rect) => q.x >= area.x && q.y >= area.y && q.x + q.w <= area.x + area.w && q.y + q.h <= area.y + area.h
  const overlap = (p: Rect, q: Rect) => p.w > 0 && p.h > 0 && q.w > 0 && q.h > 0 && p.x < q.x + q.w && q.x < p.x + p.w && p.y < q.y + q.h && q.y < p.y + p.h
  tiles.forEach((t, i) => {
    const q = t.rect, name = `tile ${i} (${ids(t.panes).join(",")}) ${show(q)}`
    if (![q.x, q.y, q.w, q.h].every(Number.isInteger)) out.push(`${name}: not whole cells`)
    if (q.w < 0 || q.h < 0) out.push(`${name}: negative size`)
    else if (!within(q)) out.push(`${name}: outside the area`)
    if (roomy && (q.w < MIN_W || q.h < MIN_H + t.panes.length - 1)) out.push(`${name}: smaller than the minimum`)
    if (!Number.isInteger(t.active) || t.active < 0 || t.active >= t.panes.length) out.push(`${name}: front index ${t.active}`)
  })
  const rects = [...tiles.map(t => t.rect), ...(roomy ? dividers.map(d => d.bar) : [])]
  for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) if (overlap(rects[i]!, rects[j]!)) out.push(`${show(rects[i])} overlaps ${show(rects[j])}`)
  if (!roomy) return out
  // tiles and dividers together cover the area exactly, and every divider is one cell thick inside its limits
  if (rects.reduce((sum, q) => sum + q.w * q.h, 0) !== area.w * area.h) out.push("tiles and dividers do not cover the area exactly")
  if (dividers.length !== splitsOf(tree).length) out.push(`${dividers.length} dividers for ${splitsOf(tree).length} splits`)
  for (const d of dividers) {
    const at = d.axis === "x" ? d.bar.x - d.bounds.x : d.bar.y - d.bounds.y
    if ((d.axis === "x" ? d.bar.w : d.bar.h) !== 1 || !within(d.bar) || at < d.min || at > d.max) out.push(`divider ${show(d)} is misplaced`)
  }
  return out
}

describe("layout", () => {
  // Property: in an area of at least minSize(tree), place() gives every pane a rectangle of whole cells inside the
  // area, at least MIN_W by MIN_H (plus one row per extra stacked pane), nothing overlaps, and tiles plus dividers
  // cover the area exactly. neighbor() finds a pane on a side exactly when the tile does not touch that edge.
  property("layout: with enough room every pane gets a separate rectangle of at least the minimum size", 4, (r, log) => {
    const tree = randomTree(r, log), min = minSize(tree)
    const area: Rect = { x: r.int(0, 5), y: r.int(0, 5), w: r.int(min.w, Math.max(min.w, 400)), h: r.int(min.h, Math.max(min.h, 120)) }
    log(`place in ${show(area)}, minimum ${show(min)}`)
    const problems = placementProblems(tree, area, true)
    check(!problems.length, () => problems.join("; "))
    const { tiles } = place(tree, area)
    for (const tile of tiles) for (const [index, pane] of tile.panes.entries()) for (const dir of DIRS) {
      const next = neighbor(tree, pane.id, dir, area), q = tile.rect
      const inStack = tile.panes.length > 1 && ((dir === "up" && index > 0) || (dir === "down" && index < tile.panes.length - 1))
      const atEdge = dir === "left" ? q.x === area.x : dir === "right" ? q.x + q.w === area.x + area.w : dir === "up" ? q.y === area.y : q.y + q.h === area.y + area.h
      if (inStack) check(next?.id === tile.panes[index + (dir === "down" ? 1 : -1)]!.id, `${dir} of ${pane.id} should walk its stack, got ${show(next?.id)}`)
      else {
        check(!!next === !atEdge, `${dir} of ${pane.id}: ${next ? `found ${next.id} beyond the edge` : "found nothing although a pane is there"}`)
        if (next) { const back = dir === "left" ? "right" : dir === "right" ? "left" : dir === "up" ? "down" : "up"; check(!tile.panes.some(p => p.id === next.id) && !!neighbor(tree, next.id, back, area), `${dir} of ${pane.id} leads to ${next.id}, from where nothing leads back`) }
      }
    }
  })

  // Property: for any area from 1x1 up, place() and neighbor() never throw, every pane is in exactly one tile, all
  // numbers are whole, no size is negative, nothing leaves the area, no two tiles overlap, and every divider that
  // is given has a cell of its own inside the area.
  property("layout: place and neighbor accept any area from 1x1 up", 4, (r, log) => {
    const tree = randomTree(r, log), area: Rect = { x: 0, y: 0, w: r.pick([1, 2, 3, 8, 15, 16, 17, 33, 80, r.int(1, 400)]), h: r.pick([1, 2, 3, 4, 5, 9, 24, r.int(1, 120)]) }
    log(`place in ${show(area)}`)
    const { tiles, dividers } = place(tree, area)
    checkSame(tiles.flatMap(t => ids(t.panes)), ids(panesOf(tree)), "the panes placed")
    const problems = placementProblems(tree, area, false)
    check(!problems.length, () => problems.join("; "))
    check(dividers.every(d => d.bar.w > 0 && d.bar.h > 0 && (d.axis === "x" ? d.bar.w : d.bar.h) === 1 && d.bar.x >= 0 && d.bar.y >= 0 && d.bar.x + d.bar.w <= area.w && d.bar.y + d.bar.h <= area.h), "a divider has no cell of its own inside the area")
    check([...tiles.map(t => t.rect), ...dividers.map(d => d.bar)].every(q => [q.x, q.y, q.w, q.h].every(Number.isInteger)), "a rectangle is not in whole cells")
    for (const pane of panesOf(tree)) for (const dir of DIRS) { const next = neighbor(tree, pane.id, dir, area); check(next === undefined || (next.id !== pane.id && !!findPane(tree, next.id)), `${dir} of ${pane.id} gave ${show(next)}`) }
    check(neighbor(tree, "nope", "left", area) === undefined && neighbor(tree, "p0", "right") === neighbor(tree, "p0", "right", { x: 0, y: 0, w: 1000, h: 1000 }), "neighbor of an unknown pane, or the default area, is off")
  })

  test("place() keeps every pane inside the area with a size that is not negative, however small the area", () => {
    const problems: string[] = []
    const pair = splitPane(leaf(P("a")), "a", P("b"), "right")
    for (const w of [1, 2]) problems.push(...placementProblems(pair, { x: 0, y: 0, w, h: 10 }, false).map(p => `two panes in ${w}x10: ${p}`))
    // seven panes side by side in an ordinary 80 column terminal: the last one gets width -1 at column 81
    let row: Node = leaf(P("p0"))
    for (let i = 1; i < 7; i++) row = splitPane(row, `p${i - 1}`, P(`p${i}`), "right")
    problems.push(...placementProblems(row, { x: 0, y: 0, w: 80, h: 24 }, false).map(p => `seven panes in 80x24: ${p}`))
    // seven panes one below another in the 22 rows an 80x24 terminal leaves for panes: the last one gets height -2.
    // The view hands that rectangle to the renderer, which throws, and the whole interface is replaced by the error.
    let column: Node = leaf(P("p0"))
    for (let i = 1; i < 7; i++) column = splitPane(column, `p${i - 1}`, P(`p${i}`), "down")
    problems.push(...placementProblems(column, { x: 0, y: 0, w: 80, h: 22 }, false).map(p => `seven panes in a column of 22 rows: ${p}`))
    expect(problems).toEqual([])
  })

  // Property: in a grid of equal rows and columns, moving right, left, up or down reaches exactly the adjacent cell,
  // so going one way and back returns to the starting pane; at the border there is no neighbour.
  property("layout: in a plain grid every direction leads to the adjacent cell and back", 2, (r, log) => {
    const rows = r.int(1, 4), cols = r.int(1, 5), byRows = r.chance(0.5), leftNested = r.chance(0.5)
    let seq = 0
    const chain = (nodes: Node[], axis: "x" | "y"): Node => (leftNested ? nodes.reduce((a, b) => ({ type: "split", id: `s${seq++}`, axis, ratio: 0.5, a, b })) : nodes.reduceRight((b, a) => ({ type: "split", id: `s${seq++}`, axis, ratio: 0.5, a, b })))
    const cell = (row: number, col: number) => `r${row}c${col}`
    const lines = byRows ? Array.from({ length: rows }, (_, row) => chain(Array.from({ length: cols }, (_, col) => leaf(P(cell(row, col)))), "x")) : Array.from({ length: cols }, (_, col) => chain(Array.from({ length: rows }, (_, row) => leaf(P(cell(row, col)))), "y"))
    const grid = equalize(chain(lines, byRows ? "y" : "x")), min = minSize(grid)
    const area: Rect = { x: r.int(0, 3), y: r.int(0, 3), w: r.int(min.w, 400), h: r.int(min.h, 120) }
    log(`${rows} rows by ${cols} columns, ${byRows ? "rows of columns" : "columns of rows"}, ${leftNested ? "left" : "right"} nested, in ${show(area)}`)
    for (let row = 0; row < rows; row++) for (let col = 0; col < cols; col++) {
      const want: Record<Dir, string | undefined> = { left: col > 0 ? cell(row, col - 1) : undefined, right: col < cols - 1 ? cell(row, col + 1) : undefined, up: row > 0 ? cell(row - 1, col) : undefined, down: row < rows - 1 ? cell(row + 1, col) : undefined }
      for (const dir of DIRS) check(neighbor(grid, cell(row, col), dir, area)?.id === want[dir], `${dir} of ${cell(row, col)} is ${show(neighbor(grid, cell(row, col), dir, area)?.id)}, expected ${show(want[dir])}`)
    }
  })

  // Property: removing every pane one by one, in any order, never throws, keeps the tree well formed with the other
  // panes in their order, and ends with no tree. Removing an unknown pane returns the same tree.
  property("layout: removing every pane one by one keeps the tree well formed and ends empty", 4, (r, log) => {
    let tree: Node | null = randomTree(r, log)
    for (const id of r.shuffle(ids(panesOf(tree)))) {
      check(tree !== null, "the tree ended before its panes were all removed")
      const was = ids(panesOf(tree))
      check(removePane(tree, "nope") === tree, "removing an unknown pane made a new tree")
      log(`removePane(${id})`)
      tree = removePane(tree, id)
      const problems = treeProblems(tree, "tree")
      check(!problems.length, () => problems.join("; "))
      checkSame(ids(panesOf(tree)), was.filter(x => x !== id), "panes after removePane")
    }
    check(tree === null && panesOf(tree).length === 0, "the tree is not empty after removing every pane")
  })

  test("removing a pane from a stack keeps the same pane in front", () => {
    let stack: Node = splitPane(splitPane(leaf(P("a")), "a", P("b"), "stack"), "a", P("c"), "stack")
    stack = activateInStack(stack, "b")
    expect(frontOf(stack, "b")).toBe("b")
    expect(frontOf(removePane(stack, "a"), "b")).toBe("b")   // "c" comes to the front instead
  })

  // Property: the editing functions change only what they are asked to. swapPanes exchanges two panes and is its own
  // inverse; updatePane touches one pane; setRatio clamps one divider into [0.05, 0.95]; activateInStack brings one
  // pane to the front; resizeToward moves at most one divider; equalize is idempotent; minSize never shrinks when a
  // pane is added. The tree stays well formed throughout.
  property("layout: editing a tree changes only what was asked and keeps it well formed", 4, (r, log) => {
    let tree = randomTree(r, log)
    for (let i = 0, n = r.int(5, 25); i < n; i++) {
      const order = ids(panesOf(tree)), id = r.chance(0.9) ? r.pick(order) : "nope", ratios = splitsOf(tree).map(s => s.ratio), fronts = order.map(x => frontOf(tree, x))
      switch (r.int(0, 6)) {
        case 0: {
          const other = r.chance(0.9) ? r.pick(order) : "nope"
          log(`swapPanes(${id}, ${other})`)
          const next = swapPanes(tree, id, other)
          if (id === other || id === "nope" || other === "nope") check(next === tree, "swapping with itself or an unknown pane made a new tree")
          else { checkSame(ids(panesOf(next)), order.map(x => (x === id ? other : x === other ? id : x)), "pane order after swapPanes"); checkSame(ids(panesOf(swapPanes(next, id, other))), order, "pane order after swapping back") }
          tree = next; break
        }
        case 1: {
          const draft = text(r)
          log(`updatePane(${id}, draft ${show(draft)})`)
          const next = updatePane(tree, id, p => ({ ...p, content: { type: "new", draft } }))
          checkSame(panesOf(next), panesOf(tree).map(p => (p.id === id ? { ...p, content: { type: "new", draft } } : p)), "panes after updatePane")
          tree = next; break
        }
        case 2: {
          const splits = splitsOf(tree), at = splits.length && r.chance(0.85) ? r.int(0, splits.length - 1) : -1, ratio = r.pick([0.5, 0, 1, -3, 7, 0.05, 0.95, 1e9, r.real()])
          log(`setRatio(${at >= 0 ? `split#${at}` : "unknown split"}, ${ratio})`)
          tree = setRatio(tree, at >= 0 ? splits[at]!.id : "nope", ratio)
          checkSame(splitsOf(tree).map(s => s.ratio), ratios.map((old, k) => (k === at ? Math.max(0.05, Math.min(0.95, ratio)) : old)), "ratios after setRatio"); break
        }
        case 3: {
          log(`activateInStack(${id})`)
          tree = activateInStack(tree, id)
          const mates = ids(groups(tree).find(g => g.some(p => p.id === id)) ?? [])
          checkSame(order.map(x => frontOf(tree, x)), order.map((x, k) => (mates.length > 1 && mates.includes(x) ? id : fronts[k])), "stack fronts after activateInStack"); break
        }
        case 4: {
          const dir = r.pick(DIRS), size = r.pick([0.05, 0.3, -0.2, 0, 4, -4])
          log(`resizeToward(${id}, ${dir}, ${size})`)
          tree = resizeToward(tree, id, dir, size)
          check(splitsOf(tree).filter((s, k) => s.ratio !== ratios[k]).length <= 1, "resizeToward moved more than one divider"); break
        }
        case 5: {
          log("equalize()")
          tree = equalize(tree)
          checkSame(splitsOf(equalize(tree)).map(s => s.ratio), splitsOf(tree).map(s => s.ratio), "ratios after equalizing twice"); break
        }
        default: {
          const how = r.pick(["right", "down", "stack"] as const), before = minSize(tree)
          log(`splitPane(${id}, n${i}, ${how})`)
          tree = splitPane(tree, id, P(`n${i}`), how)
          checkSame(ids(panesOf(tree)).filter(x => x !== `n${i}`), order, "the earlier panes after splitPane")
          check(ids(panesOf(tree)).includes(`n${i}`) === (id !== "nope") && minSize(tree).w >= before.w && minSize(tree).h >= before.h, "splitPane lost the new pane, or the minimum size shrank")
        }
      }
      if (r.int(0, 6) !== 0) checkSame(ids(panesOf(tree)).filter(x => !x.startsWith("n")).sort(), order.filter(x => !x.startsWith("n")).sort(), "the set of original panes")
      const problems = treeProblems(tree, "tree")
      check(!problems.length, () => problems.join("; "))
    }
  })

  // Property: evenOut(tree, names) balances the one part of the tree that holds exactly the named panes, the way
  // equalize() would balance that part alone, and leaves every other split, every pane and their order as they were.
  // Names that do not make up one such part (a subset, one stack, an unknown or no name) give the same tree back.
  property("layout: evenOut balances one group of panes and leaves every other split alone", 4, (r, log) => {
    const tree = randomTree(r, log), all = ids(panesOf(tree))
    const parts = (n: Node): Node[] => (n.type === "split" ? [n, ...parts(n.a), ...parts(n.b)] : [n])
    const names = r.weighted<() => string[]>([
      [5, () => r.shuffle(ids(panesOf(r.pick(parts(tree)))))],
      [3, () => r.some(all, all.length)],
      [1, () => [...r.some(all, 3), "nope"]],
      [1, () => []],
    ])()
    if (names.length && r.chance(0.2)) names.push(names[0]!)   // a name given twice
    log(`evenOut(${show(names)})`)
    const out = evenOut(tree, names), want = new Set(names)
    const group = parts(tree).find(n => n.type === "split" && panesOf(n).length === want.size && panesOf(n).every(p => want.has(p.id)))
    if (!group) check(out === tree, "names that do not make up one part of the tree changed it")
    else {
      const expected = (n: Node): Node => (n === group ? equalize(n) : n.type === "split" ? { ...n, a: expected(n.a), b: expected(n.b) } : n)
      checkSame(out, expected(tree), "the tree after evenOut")
    }
    const problems = treeProblems(out, "tree")
    check(!problems.length, () => problems.join("; "))
    checkSame(evenOut(out, names), out, "the tree after evening out twice")
  })
})

// ── 3. Transcript reducer ───────────────────────────────────────────────────

const TOOL_KINDS: ToolKind[] = ["exec", "edit", "read", "search", "fetch", "think", "agent", "mcp", "other"]
const TOOL_STATUS: ToolStatus[] = ["pending", "running", "ok", "error", "denied", "cancelled"]
/** clip() keeps 200,000 characters plus one short marker line. */
const OUTPUT_BOUND = 200_000 + 64
function deepFreeze<T>(v: T): T { if (v && typeof v === "object" && !Object.isFrozen(v)) { Object.freeze(v); for (const k of Object.keys(v)) deepFreeze((v as Record<string, unknown>)[k]) } return v }
const uniqueIds = (items: Item[]) => new Set(items.map(i => i.id)).size === items.length
/** What is wrong with transcript items, whoever made them: every field the views and the store rely on has its type. */
function itemProblems(items: Item[]): string[] {
  const out: string[] = []
  items.forEach((it, i) => {
    const bad = (what: string) => { out.push(`item ${i} (${show(it, 160)}): ${what}`) }
    if (!it || typeof it !== "object") { bad("not an item"); return }
    if (typeof it.id !== "string" || !it.id) bad("its id is not text")
    if (typeof it.ts !== "number" || !Number.isFinite(it.ts)) bad("its time is not a number")
    if (it.kind === "user" || it.kind === "assistant" || it.kind === "reasoning" || it.kind === "notice") { if (typeof it.text !== "string") bad("its text is not text") }
    else if (it.kind === "tool") {
      if (typeof it.tool !== "string" || typeof it.title !== "string") bad("its tool name or title is not text")
      if (!TOOL_KINDS.includes(it.toolKind) || !TOOL_STATUS.includes(it.status)) bad("its kind or status is unknown")
      if (it.output !== undefined && typeof it.output !== "string") bad("its output is not text")
    } else bad("its kind is unknown")
  })
  return out
}

describe("transcript reducer", () => {
  // Property: for any stream of events, in order or not (tool-end without tool-start, updates after the end, text
  // after the final text, permission events for unknown ids, turn-end without turn-start, events after closed),
  // reduceItems never throws, never changes its input (the caller compares arrays and items by identity, so inputs
  // are frozen here), keeps item ids unique, adds at most one item per event, keeps earlier items in place, leaves
  // nothing streaming or running after a turn-end, bounds tool output, and returns the same array when the event
  // shows nothing. Ids are unique per kind here; one id shared by different kinds is the skipped test below.
  property("reducer: any event stream gives a consistent transcript without touching its input", 3, (r, log) => {
    const pools = { text: ["a-1", "a-2", "a-3"], reasoning: ["r-1", "r-2"], tool: ["t-1", "t-2", "t-3"] }
    const chaos = r.pick([0, 0.2, 0.6, 1]), big = { left: 3 }
    const body = () => (big.left > 0 && r.chance(0.03) ? (big.left--, r.pick(["x", "line\n", "é"]).repeat(r.int(60_000, 110_000))) : text(r, { nul: true, lone: true }))
    const output = () => (big.left > 0 && r.chance(0.1) ? (big.left--, "o".repeat(r.int(200_001, 450_000))) : text(r, { nul: true, lone: true }))
    const maybe = <T>(p: number, make: () => T): T | undefined => (r.chance(p) ? make() : undefined)
    const toolId = () => (r.chance(0.85) ? r.pick(pools.tool) : r.pick(["t-unknown", "", "a-1"]))
    const random = (): AgentEvent => {
      switch (r.int(0, 16)) {
        case 0: return { type: "session", nativeId: text(r), model: "m", cwd: "/w", contextWindow: r.int(0, 1_000_000) }
        case 1: return { type: "turn-start", by: maybe(0.3, () => "agent" as const) }
        case 2: case 3: return { type: "text-delta", id: r.pick(pools.text), text: body() }
        case 4: return { type: "text", id: r.pick(pools.text), text: body() }
        case 5: return { type: "reasoning-delta", id: r.pick(pools.reasoning), text: body() }
        case 6: return { type: "reasoning", id: r.pick(pools.reasoning), text: body() }
        case 7: case 8: return { type: "tool-start", id: r.pick(pools.tool), tool: text(r), toolKind: r.pick(TOOL_KINDS), title: text(r), input: maybe(0.5, () => junk(r, { depth: 2 })), paths: maybe(0.3, () => [text(r)]) }
        case 9: case 10: return { type: "tool-update", id: toolId(), title: maybe(0.3, () => text(r)), output: maybe(0.3, output), appendOutput: maybe(0.5, output), diff: maybe(0.2, () => "--- a/x\n+++ b/x\n"), input: maybe(0.2, () => junk(r, { depth: 2 })) }
        case 11: return { type: "tool-end", id: toolId(), status: r.pick(TOOL_STATUS), output: maybe(0.6, output), diff: maybe(0.2, () => text(r)), exitCode: maybe(0.4, () => r.int(-1, 255)) }
        case 12: return { type: "permission", request: { id: r.pick(["p-1", "t-1", ""]), tool: "Bash", toolKind: "exec", title: text(r), options: [{ id: "allow", label: "Allow once", kind: "allow" }, { id: "deny", label: "Deny", kind: "deny" }] } }
        case 13: return { type: "permission-resolved", id: r.pick(["p-1", "p-unknown", "t-1"]), optionId: "allow", by: r.pick(["user", "policy", "provider"] as const) }
        case 14: return r.pick<AgentEvent>([{ type: "usage", usage: { inputTokens: r.int(0, 1_000_000), outputTokens: r.int(0, 1000) } }, { type: "raw", direction: r.pick(["in", "out", "stderr"] as const), data: text(r) }, { type: "closed", error: maybe(0.5, () => text(r)) }])
        case 15: return { type: "notice", level: r.pick(["info", "warn", "error"] as const), text: body() }
        default: return { type: "turn-end", reason: r.pick(["completed", "cancelled", "error", "limit"] as const), error: maybe(0.5, () => text(r)) }
      }
    }
    /** One well formed turn: reasoning, text and tools, each streamed and then finished, then turn-end. */
    const scripted = (turn: number): AgentEvent[] => {
      const out: AgentEvent[] = [{ type: "turn-start" }]
      for (let k = 0, n = r.int(1, 4); k < n; k++) {
        const kind = r.int(0, 2), parts = Array.from({ length: r.int(0, 4) }, () => text(r, { nul: true, lone: true }))
        if (kind === 0) { const id = `a-turn${turn}-${k}`; pools.text.push(id); for (const p of parts) out.push({ type: "text-delta", id, text: p }); out.push({ type: "text", id, text: parts.join("") }) }
        else if (kind === 1) { const id = `r-turn${turn}-${k}`; pools.reasoning.push(id); for (const p of parts) out.push({ type: "reasoning-delta", id, text: p }); out.push({ type: "reasoning", id, text: parts.join("") }) }
        else { const id = `t-turn${turn}-${k}`; pools.tool.push(id); out.push({ type: "tool-start", id, tool: "shell", toolKind: "exec", title: text(r) }); for (const p of parts) out.push({ type: "tool-update", id, appendOutput: p }); out.push({ type: "tool-end", id, status: r.pick(["ok", "error", "denied"] as const), exitCode: r.int(0, 2) }) }
      }
      out.push({ type: "turn-end", reason: "completed" })
      return out
    }
    const texts = new Map<string, string>(), status = new Map<string, ToolStatus>()
    let items: Item[] = deepFreeze(r.chance(0.5) ? [] : [{ kind: "user", id: "u-0", ts: 1, text: "hello", source: "user" } satisfies Item])
    let queue: AgentEvent[] = [], turn = 0, now = 1000
    for (let i = 0, n = r.int(10, 80); i < n; i++) {
      if (!queue.length) queue = scripted(turn++)
      const e = deepFreeze(r.chance(chaos) ? random() : queue.shift()!)
      now += r.pick([0, 1, 1, 5, 1000, -3])
      log(`${show(e, 220)} at ${now}`)
      const next = reduceItems(items, e, now)
      // the same model the reducer is documented to follow, kept by kind and id
      if (e.type === "text-delta" || e.type === "reasoning-delta") { const k = `${e.type === "text-delta" ? "assistant" : "reasoning"}:${e.id}`; texts.set(k, (texts.get(k) ?? "") + e.text) }
      if (e.type === "text" || e.type === "reasoning") texts.set(`${e.type === "text" ? "assistant" : "reasoning"}:${e.id}`, e.text)
      if (e.type === "tool-start") status.set(e.id, "running")
      if (e.type === "tool-end" && status.has(e.id)) status.set(e.id, e.status)
      // a tool the agent never said the end of is not taken for a success: "unreported", not "ok"
      if (e.type === "turn-end") for (const [id, st] of status) if (st === "running" || st === "pending") status.set(id, e.reason === "completed" ? "unreported" : "cancelled")

      check(Array.isArray(next) && next.length - items.length >= 0 && next.length - items.length <= 1, `one event changed the number of items from ${items.length} to ${next.length}`)
      check(uniqueIds(next), () => `item ids are not unique: ${show(next.map(x => `${x.kind}:${x.id}`), 600)}`)
      for (let k = 0; k < items.length; k++) check(next[k]!.id === items[k]!.id && next[k]!.kind === items[k]!.kind && next[k]!.ts === items[k]!.ts, `item ${k} changed its id, kind or time`)
      for (const it of next) {
        check(typeof it.id === "string" && typeof it.ts === "number" && ["user", "assistant", "reasoning", "tool", "notice"].includes(it.kind), `malformed item ${show(it)}`)
        if (it.kind === "assistant" || it.kind === "reasoning") check(it.text === texts.get(`${it.kind}:${it.id}`), `${it.kind} ${it.id} holds ${show(it.text)}, expected ${show(texts.get(`${it.kind}:${it.id}`))}`)
        if (it.kind === "tool") { check(it.status === status.get(it.id), `tool ${it.id} is ${it.status}, expected ${status.get(it.id)}`); check(it.output === undefined || (typeof it.output === "string" && it.output.length <= OUTPUT_BOUND), `tool ${it.id} holds ${it.output?.length} characters of output`) }
        if (it.kind === "notice") check(typeof it.text === "string" && ["info", "warn", "error"].includes(it.level), `malformed notice ${show(it)}`)
      }
      if (e.type === "turn-end") check(!next.some(x => ((x.kind === "assistant" || x.kind === "reasoning") && x.streaming) || (x.kind === "tool" && (x.status === "running" || x.status === "pending"))), "something is still streaming or running after turn-end")
      // a stream with nothing out of order needs no repair: every tool ended as its tool-end said and no notice was added
      if (e.type === "turn-end" && chaos === 0) check(next.every(x => x.kind !== "notice" && (x.kind !== "tool" || ["ok", "error", "denied"].includes(x.status))), "a well formed turn left a notice or a tool that did not end as reported")
      const silent = ["session", "turn-start", "permission", "permission-resolved", "usage", "closed", "raw"].includes(e.type) || ((e.type === "tool-update" || e.type === "tool-end") && !items.some(x => x.kind === "tool" && x.id === e.id))
      if (silent) check(next === items, `${e.type} shows nothing but returned a new array`)
      items = deepFreeze(next)
    }
    // lastAssistantText: the last answer with any text after the last user message, trimmed; "" when there is none
    let want = ""
    for (let k = items.length - 1; k >= 0 && items[k]!.kind !== "user"; k--) { const it = items[k]!; if (it.kind === "assistant" && it.text.trim()) { want = it.text.trim(); break } }
    check(lastAssistantText(items) === want, `lastAssistantText gave ${show(lastAssistantText(items))}, expected ${show(want)}`)
  })

  test("item ids stay unique when a provider uses one id for a message, its reasoning and a tool", () => {
    let items: Item[] = []
    for (const e of [{ type: "reasoning", id: "m1", text: "thinking" }, { type: "text", id: "m1", text: "answer" }, { type: "tool-start", id: "m1", tool: "shell", toolKind: "exec", title: "ls" }] satisfies AgentEvent[]) items = reduceItems(items, e, 1)
    expect(items.length).toBe(3)
    expect(new Set(items.map(i => i.id)).size).toBe(3)   // all three are "m1": the store keeps one row per id, so two are lost on reload
  })

  test("tool output replaced by a tool-update stays within the output bound", () => {
    let items = reduceItems([], { type: "tool-start", id: "t", tool: "shell", toolKind: "exec", title: "cat big" }, 1)
    items = reduceItems(items, { type: "tool-update", id: "t", output: "x".repeat(1_000_000) }, 2)
    items = reduceItems(items, { type: "tool-end", id: "t", status: "ok" }, 3)
    const tool = items[0] as Extract<Item, { kind: "tool" }>
    expect(tool.output!.length).toBeLessThanOrEqual(OUTPUT_BOUND)
  })

  // Property: clip() returns short text unchanged, and for longer text keeps the first and the last half of the
  // budget around one marker line, so the result is never more than a marker longer than the budget.
  property("reducer: clip keeps the head and the tail within the budget", 4, (r, log) => {
    const max = r.pick([2, 3, 10, 100, 1000, r.int(2, 5000)]), value = r.pick(["x", "ab\n", "é", "\u{1F680}"]).repeat(r.int(0, 3000)) + text(r, { lone: true })
    log(`clip(${value.length} characters, ${max})`)
    const out = clip(value, max), half = Math.floor(max / 2)
    if (value.length <= max) check(out === value, "text within the budget was changed")
    else check(out.startsWith(value.slice(0, half)) && out.endsWith(value.slice(-half)) && out.includes("characters omitted") && out.length <= max + 64, `clipped text of ${out.length} characters does not keep head and tail within ${max}`)
    check(clip(value) === (value.length <= 200_000 ? value : clip(value, 200_000)), "the default budget is not 200,000")
  })
})

// ── 4. Config ───────────────────────────────────────────────────────────────

const MODES = ["allow-all", "ask", "accept-edits", "read-only"]
const ACTIONS = Object.keys(DEFAULT_KEYS)
const LIMITS = Object.keys(DEFAULT_LIMITS)
const SETTINGS = [...Object.keys(DEFAULT_CONFIG), "default_model", "instructions"]
const KEY_NAMES = [..."abcdefghijklmnopqrstuvwxyz0123456789", ...Array.from({ length: 12 }, (_, i) => `f${i + 1}`), "space", "tab", "escape", "return", "up", "down", "left", "right", "pageup", "pagedown", "home", "end", "[", "]", "\\", "/", ",", ".", ";", "'", "`", "=", "-"]
const MODIFIERS = ["ctrl", "alt", "shift", "meta", "option"]
/** Key names no default chord uses, so a chord made from one cannot collide with a default. */
const FREE_KEYS = KEY_NAMES.filter(n => !Object.values(DEFAULT_KEYS).some(c => c.split("+").pop() === n))
const SAFE_NAMES = ["alpha", "beta", "impl", "reviewer", "local_1", "Z9", "planner"]
const NOT_CHORDS: unknown[] = [7, null, true, "", "ctrl+", "hyper+x", "ctrl+ctrl", "notakey", "f100", "++", ["ctrl+p"], { a: 1 }]
const canonical = (p: { ctrl: boolean; alt: boolean; shift: boolean; name: string }) => [p.ctrl ? "ctrl" : "", p.alt ? "alt" : "", p.shift ? "shift" : "", p.name].filter(Boolean).join("+")
const keyEvent = (p: { ctrl?: boolean; alt?: boolean; shift?: boolean; name: string }) => ({ name: p.name, ctrl: !!p.ctrl, meta: !!p.alt, option: false, shift: !!p.shift }) as unknown as KeyEvent
const chordWith = (r: Rng, name: string) => { const s = [...r.shuffle(MODIFIERS).slice(0, r.weighted([[3, 0], [4, 1], [2, 2], [1, 3]])), name].join("+"); return r.chance(0.3) ? s.toUpperCase() : s }
const isMap = (v: unknown): v is Record<string, any> => !!v && typeof v === "object" && !Array.isArray(v)
const plainMap = (v: unknown): v is Record<string, any> => isMap(v) && Object.getPrototypeOf(v) === Object.prototype
const optional = (v: unknown, ok: (x: unknown) => boolean) => v === undefined || ok(v)
const isText = (v: unknown) => typeof v === "string"
const isFlag = (v: unknown) => typeof v === "boolean"
const textList = (v: unknown) => Array.isArray(v) && v.every(isText)
const textMap = (v: unknown) => isMap(v) && Object.values(v).every(isText)
const amount = (v: unknown) => typeof v === "number" && Number.isFinite(v) && v >= 0

/** What is wrong with a validated config: every field, also the optional ones, has to have the type schema.ts declares. */
/** Every top-level setting the defaults have is present with the kind of value its default has: this covers settings added later. */
const topLevelProblems = (c: Config): string[] => Object.entries(DEFAULT_CONFIG as unknown as Record<string, unknown>).flatMap(([k, d]) => {
  const v = (c as unknown as Record<string, unknown>)[k]
  // a list is right where the default is a list (thinks_only is the first such setting), and it is a list of text
  return typeof v !== typeof d || v === null || Array.isArray(v) !== Array.isArray(d) || (Array.isArray(v) && !textList(v)) ? [`${k} is ${show(v)}, where the default is ${show(d)}`] : []
})
function configProblems(c: Config): string[] {
  const out: string[] = topLevelProblems(c), bad = (path: string, v: unknown) => { out.push(`${path} is ${show(v)}`) }
  if (c.helpers !== "ask" && c.helpers !== "off") bad("helpers", c.helpers)
  if (!isText(c.theme)) bad("theme", c.theme)
  if (!isText(c.default_agent)) bad("default_agent", c.default_agent)
  if (!optional(c.default_model, isText)) bad("default_model", c.default_model)
  if (!optional(c.instructions, isText)) bad("instructions", c.instructions)
  if (!MODES.includes(c.permission_mode)) bad("permission_mode", c.permission_mode)
  if (!isFlag(c.mascot)) bad("mascot", c.mascot)
  if (c.startup !== "new" && c.startup !== "restore") bad("startup", c.startup)
  for (const section of ["keys", "limits", "endpoints", "acp_agents", "mcp_servers", "agents", "workflows", "providers"] as const) if (!plainMap(c[section])) bad(section, c[section])
  if (out.length) return out
  if (Object.keys(c.keys).sort().join() !== [...ACTIONS].sort().join()) bad("keys (the actions)", Object.keys(c.keys))
  const taken = new Map<string, string>()
  for (const action of ACTIONS) {
    const chord = c.keys[action], parsed = typeof chord === "string" ? parseChord(chord) : null
    if (!parsed) { bad(`keys.${action}`, chord); continue }
    if (action === "newline") continue
    if (taken.has(canonical(parsed))) out.push(`keys.${taken.get(canonical(parsed))} and keys.${action} are both ${canonical(parsed)}`)
    taken.set(canonical(parsed), action)
  }
  if (Object.keys(c.limits).sort().join() !== [...LIMITS].sort().join()) bad("limits (the names)", Object.keys(c.limits))
  for (const k of LIMITS) if (!amount((c.limits as unknown as Record<string, unknown>)[k])) bad(`limits.${k}`, (c.limits as unknown as Record<string, unknown>)[k])
  for (const [name, e] of Object.entries(c.endpoints as Record<string, any>)) {
    const p = `endpoints.${name}`
    if (!isMap(e)) { bad(p, e); continue }
    if (!/^[a-z0-9][a-z0-9_-]*$/i.test(name)) bad(`${p} (the name)`, name)
    if (!isText(e.base_url) || !/^https?:\/\//.test(e.base_url)) bad(`${p}.base_url`, e.base_url)
    if (!optional(e.api_key_env, v => isText(v) && /^[A-Za-z_][A-Za-z0-9_]*$/.test(v as string))) bad(`${p}.api_key_env`, e.api_key_env)
    if (!optional(e.models, textList)) bad(`${p}.models`, e.models)
    if (!optional(e.category, v => ["hosted", "open-weight", "local", "custom"].includes(v as string))) bad(`${p}.category`, e.category)
    if (!optional(e.name, isText)) bad(`${p}.name`, e.name)
    if (!optional(e.headers, textMap)) bad(`${p}.headers`, e.headers)
    if (!optional(e.context_window, amount)) bad(`${p}.context_window`, e.context_window)
  }
  for (const section of ["acp_agents", "mcp_servers"] as const) for (const [name, e] of Object.entries(c[section] as Record<string, any>)) {
    const p = `${section}.${name}`
    if (!isMap(e)) { bad(p, e); continue }
    if (!isText(e.command) || !e.command) bad(`${p}.command`, e.command)
    if (!optional(e.args, textList)) bad(`${p}.args`, e.args)
    if (!optional(e.env, textMap)) bad(`${p}.env`, e.env)
    if (!optional(e.name, isText)) bad(`${p}.name`, e.name)
  }
  for (const [name, a] of Object.entries(c.agents as Record<string, any>)) {
    const p = `agents.${name}`
    if (!isMap(a)) { bad(p, a); continue }
    if (!isText(a.runtime)) bad(`${p}.runtime`, a.runtime)
    if (!optional(a.permission_mode, v => MODES.includes(v as string))) bad(`${p}.permission_mode`, a.permission_mode)
    if (!optional(a.model, isText)) bad(`${p}.model`, a.model)
    if (!optional(a.instructions, isText)) bad(`${p}.instructions`, a.instructions)
  }
  for (const [name, w] of Object.entries(c.workflows as Record<string, any>)) {
    const p = `workflows.${name}`
    if (!isMap(w) || !Array.isArray(w.steps) || !w.steps.length) { bad(p, w); continue }
    if (!optional(w.isolation, v => v === "shared" || v === "worktree")) bad(`${p}.isolation`, w.isolation)
    if (!optional(w.description, isText)) bad(`${p}.description`, w.description)
    if (!optional(w.peer_messages, isFlag)) bad(`${p}.peer_messages`, w.peer_messages)
    if (!optional(w.limits, v => isMap(v) && Object.entries(v).every(([k, n]) => LIMITS.includes(k) && amount(n)))) bad(`${p}.limits`, w.limits)
    const seen = new Set<string>()
    w.steps.forEach((s: any, i: number) => {
      const sp = `${p}.steps[${i}]`
      if (!isMap(s)) { bad(sp, s); return }
      if (!isText(s.agent) || !Object.prototype.hasOwnProperty.call(c.agents, s.agent)) bad(`${sp}.agent`, s.agent)
      if (!isText(s.task) || !s.task.trim()) bad(`${sp}.task`, s.task)
      if (!optional(s.id, isText)) bad(`${sp}.id`, s.id)
      const id = isText(s.id) ? s.id : `step${i + 1}`
      if (seen.has(id)) bad(`${sp}.id (used twice)`, id)
      if (!optional(s.revise, v => isText(v) && seen.has(v as string))) bad(`${sp}.revise`, s.revise)
      seen.add(id)
      if (!optional(s.parallel, isText)) bad(`${sp}.parallel`, s.parallel)
      if (!optional(s.share, textList)) bad(`${sp}.share`, s.share)
      if (!optional(s.until, isText)) bad(`${sp}.until`, s.until)
      if (!optional(s.optional, isFlag)) bad(`${sp}.optional`, s.optional)
    })
  }
  for (const [name, v] of Object.entries(c.providers)) if (!isMap(v)) bad(`providers.${name}`, v)
  return out
}

/**
 * A config as a person might write it: mostly sensible, with mistakes of the kinds the validator handles (wrong
 * types, unknown names, bad chords, bad URLs, credentials under endpoints, undefined agents, duplicate step ids).
 * The "gate:" lines mark the mistakes it does not make, each covered by a skipped test below.
 */
function writtenConfig(r: Rng): Record<string, unknown> {
  const raw: Record<string, unknown> = {}
  const scalar = (k: string, good: () => unknown) => { if (r.chance(0.5)) raw[k] = r.chance(0.75) ? good() : junk(r, { nan: true, depth: 2 }) }
  const opt = (p: number, k: string, v: () => unknown) => (r.chance(p) ? { [k]: v() } : {})
  scalar("theme", () => r.pick(["roguescientist", "nord", "no such theme", text(r)]))
  scalar("default_agent", () => r.pick(["auto", "claude", "codex", text(r)]))
  scalar("default_model", () => text(r))
  scalar("instructions", () => text(r, { long: true }))
  scalar("mascot", () => r.chance(0.5))
  scalar("startup", () => r.pick(["new", "restore"]))
  scalar("helpers", () => r.pick(["ask", "off"]))
  scalar("permission_mode", () => r.pick(MODES))
  if (r.chance(0.6)) {
    // gate: every chord uses its own key name and no spaces, action names are not inherited ones, and a wrong value has no
    // toString entry; see the BUG tests about duplicate chords, chords with spaces, inherited names and toString
    const names = r.shuffle(FREE_KEYS), keys: Record<string, unknown> = {}
    for (const action of r.some([...ACTIONS, "frobnicate", "Palette"], 6)) keys[action] = r.chance(0.7) ? chordWith(r, names.pop()!) : r.pick(NOT_CHORDS)
    raw.keys = r.chance(0.92) ? keys : r.pick([null, 7, "ctrl+p", [keys]])
  }
  if (r.chance(0.5)) {
    const limits: Record<string, unknown> = {}
    for (const k of r.some([...LIMITS, "max_everything"], 5)) limits[k] = r.pick([0, 1, 4, 30, 0.5, 1e9, -1, NaN, Infinity, "3", null, [1]])
    raw.limits = r.chance(0.92) ? limits : r.pick([null, 7, [limits]])
  }
  // gate: optional fields (name, headers, context_window, env, model, description, ...) have the right type when present;
  // see "BUG: optional fields are type-checked too"
  const endpoint = (): unknown => r.weighted<() => unknown>([
    [6, () => ({ base_url: r.pick(["http://localhost:11434/v1", "https://api.example.com/v1"]), ...opt(0.5, "api_key_env", () => r.pick(["OPENAI_API_KEY", "_KEY2"])), ...opt(0.5, "models", () => r.some(["m1", "m2", "big"], 3)), ...opt(0.4, "category", () => r.pick(["hosted", "open-weight", "local", "custom"])), ...opt(0.3, "name", () => text(r)), ...opt(0.3, "headers", () => ({ "X-Org": "lab" })), ...opt(0.3, "context_window", () => r.int(1000, 1_000_000)), ...opt(0.2, "note", () => junk(r, { depth: 2 })) })],
    [1, () => ({ base_url: r.pick([12, "ftp://x", "", null]) })],
    [1, () => ({ base_url: "http://x", api_key_env: r.pick(["sk-abcdefghijklmnop", "has space", 5]) })],
    [1, () => ({ base_url: "http://x", models: r.pick(["m1", [1], [null]]) })],
    [1, () => ({ base_url: "http://x", category: r.pick(["cloud", 3]) })],
    [1, () => ({ base_url: "http://x", api_key: "sk-abcdefghijklmnop" })],
    [1, () => ({ base_url: "http://x", headers: { Authorization: "Bearer abc" } })],
    [1, () => junk(r, { depth: 2 })],
  ])()
  // gate: nothing that looks like a credential outside endpoints; see "BUG: an entry holding a credential is dropped everywhere"
  const command = (): unknown => r.weighted<() => unknown>([
    [6, () => ({ command: r.pick(["opencode", "/usr/local/bin/agent", "npx"]), ...opt(0.5, "args", () => r.some(["acp", "--stdio", "-y"], 3)), ...opt(0.3, "env", () => ({ LOG_LEVEL: "debug" })) })],
    [1, () => ({ command: r.pick(["", 5, null]) })],
    [1, () => ({ command: "x", args: r.pick(["-y", [1], [null]]) })],
    [1, () => r.pick([null, "x", 5, []])],
  ])()
  const role = (): unknown => r.weighted<() => unknown>([
    [6, () => ({ runtime: r.pick(["sim", "codex", "claude", "claude-code", "my-ep"]), ...opt(0.4, "model", () => "m1"), ...opt(0.3, "instructions", () => text(r)), ...opt(0.3, "permission_mode", () => r.pick(MODES)) })],
    [1, () => ({ runtime: r.pick([5, null, ["sim"]]) })],
    [1, () => ({ runtime: "sim", permission_mode: r.pick(["yolo", 5]) })],
    [1, () => r.pick([null, "sim", 5])],
  ])()
  const workflow = (): unknown => {
    if (r.chance(0.15)) return r.pick([null, 5, {}, { steps: [] }, { steps: "x" }, { steps: [null] }])
    const steps: unknown[] = [], earlier: string[] = []
    for (let i = 0, n = r.int(1, 4); i < n; i++) {
      const id = r.chance(0.6) ? r.pick(["plan", "build", "check", "s1", "s2"]) : undefined, before = earlier.length ? r.pick(earlier) : "nothing"
      steps.push(r.chance(0.1) ? r.pick([null, 5, "step"]) : {
        ...(id !== undefined ? { id } : {}),
        agent: r.chance(0.85) ? r.pick(SAFE_NAMES) : r.pick([5, null, "nobody"]),
        task: r.chance(0.85) ? r.pick(["{{input}}", `Review {{steps.${before}.output}}`, `${text(r)} do it`, "{{ steps.later.output }}"]) : r.pick(["", "  ", 5, null]),
        ...opt(0.2, "revise", () => (r.chance(0.7) ? before : r.pick([5, "later"]))), ...opt(0.2, "parallel", () => "all"), ...opt(0.2, "share", () => ["diff"]), ...opt(0.2, "until", () => "APPROVED"), ...opt(0.2, "optional", () => r.chance(0.5)),
      })
      earlier.push(id ?? `step${i + 1}`)
    }
    return { steps, ...opt(0.3, "isolation", () => r.pick(["shared", "worktree", "sandbox"])), ...opt(0.3, "description", () => text(r)), ...opt(0.2, "peer_messages", () => r.chance(0.5)), ...opt(0.2, "limits", () => ({ max_retries: r.int(0, 3) })) }
  }
  const section = (k: string, names: readonly string[], make: () => unknown) => {
    if (!r.chance(0.5)) return
    const m: Record<string, unknown> = {}
    for (const name of r.some(names, 4)) setOwn(m, name, make())
    raw[k] = r.chance(0.92) ? m : r.pick([null, 5, "x", [m]])
  }
  section("endpoints", ["my-ep", "ollama", "9x", "-bad", "a b", "", "constructor", "__proto__", "toString", "local_1"], endpoint)
  // names every object answers to are among them: they must come out as ordinary entries or be refused, never be mistaken for something inherited
  const named = [...SAFE_NAMES, "constructor", "__proto__", "toString", "valueOf"]
  section("acp_agents", named, command); section("mcp_servers", named, command); section("agents", named, role); section("workflows", named, workflow)
  if (r.chance(0.5)) {
    // gate: every provider entry is a mapping; see "BUG: a provider entry that is not a mapping is reported"
    const providers: Record<string, unknown> = {}
    for (const name of r.some(["claude", "codex", "sim", "other"], 3)) providers[name] = r.pick<() => unknown>([() => ({}), () => ({ command: text(r) || "claude" }), () => ({ enabled: r.chance(0.5) }), () => ({ effort: "high", approval_policy: "never" }), () => { const o = {}; for (let i = 0, n = r.int(0, 3); i < n; i++) setOwn(o, junkKey(r), junk(r, { depth: 2 })); return o }])()
    raw.providers = r.chance(0.92) ? providers : r.pick([null, 5, [providers]])
  }
  for (let i = 0, n = r.int(0, 2); i < n; i++) setOwn(raw, r.pick(["colour", "Theme", "__proto__", "constructor", "toString", "x y", ""]), junk(r, { depth: 3, nan: true }))
  return raw
}
const prototypeNames = () => [Object.prototype, Array.prototype, Function.prototype].map(p => Object.getOwnPropertyNames(p).sort().join()).join("|")

describe("config", () => {
  // Property: validateConfig takes any JSON-like value, at the top or under any setting, including null, lists where
  // mappings are expected, NaN, huge numbers, very long text, nesting 300 levels deep and keys such as __proto__,
  // constructor and toString, without throwing, without adding anything to Object.prototype and without changing
  // the defaults. The simple settings, the default actions and the limits always come out with a valid type.
  property("config: validateConfig takes any JSON-like value and always returns usable settings", 6, (r, log) => {
    const defaults = JSON.stringify(DEFAULT_CONFIG), protos = prototypeNames()
    const value = () => { const o: JunkOptions = { nan: true, lone: true, nul: true, depth: 4 }, v = junk(r, o); return r.chance(0.08) ? nest(r, v, r.int(50, 300), o) : v }
    let raw: unknown
    if (r.chance(0.25)) raw = value()
    else { raw = {}; for (const k of r.some(SETTINGS, 5)) setOwn(raw as object, k, value()); if (r.chance(0.3)) setOwn(raw as object, junkKey(r), value()) }
    log(`validateConfig(${show(raw, 500)})`)
    const { config, issues } = validateConfig(raw)
    check(isText(config.theme) && isText(config.default_agent) && optional(config.default_model, isText) && optional(config.instructions, isText) && MODES.includes(config.permission_mode) && isFlag(config.mascot) && ["new", "restore"].includes(config.startup) && ["ask", "off"].includes(config.helpers), `a simple setting has the wrong type: ${show(config, 400)}`)
    const top = topLevelProblems(config)
    check(!top.length, () => top.join("; "))
    for (const action of ACTIONS) check(isText(config.keys[action]) && !!parseChord(config.keys[action]!), `keys.${action} is ${show(config.keys[action])}`)
    for (const k of LIMITS) check(amount((config.limits as unknown as Record<string, unknown>)[k]), `limits.${k} is ${show((config.limits as unknown as Record<string, unknown>)[k])}`)
    for (const section of ["endpoints", "acp_agents", "mcp_servers", "agents", "workflows", "providers"] as const) check(isMap(config[section]), `${section} is ${show(config[section])}`)
    check(Array.isArray(issues) && issues.every(i => isText(i.path) && isText(i.message) && !!i.message && (i.level === "error" || i.level === "warning")), `malformed issues: ${show(issues, 400)}`)
    check(JSON.stringify(DEFAULT_CONFIG) === defaults, "the defaults were changed")
    check(prototypeNames() === protos && ({} as Record<string, unknown>).polluted === undefined, "a built-in prototype was changed")
  })

  // Property: for a config as a person might write it, mistakes included, every field of the result has the type
  // schema.ts declares, no two actions share a chord, validating the result again reports nothing and changes
  // nothing, and the providers can be built from it.
  property("config: a written config validates to settings of the right types, and validating again changes nothing", 6, (r, log) => {
    const raw = writtenConfig(r)
    log(`validateConfig(${show(raw, 1500)})`)
    const first = validateConfig(raw)
    const problems = configProblems(first.config)
    check(!problems.length, () => problems.join("; "))
    const second = validateConfig(first.config)
    check(!second.issues.length, () => `validating the result again reports ${show(second.issues, 500)}`)
    checkSame(second.config, first.config, "the config after validating it again")
    check(buildProviders(first.config).length > 0, "no providers could be built")
  })

  test("a provider entry that is not a mapping is reported, not left to crash the start", () => {
    // every line under the entry commented out, as one does to go back to the default: the entry is then null
    const { config, issues } = validateConfig(YAML.parse("providers:\n  claude:\n    # command: /opt/claude\n"))
    const problems: string[] = []
    if (!issues.some(i => i.path.startsWith("providers"))) problems.push("no problem is reported")
    if (!Object.values(config.providers).every(isMap)) problems.push(`the loaded settings hold providers.claude = ${show(config.providers.claude)}`)
    try { buildProviders(config) } catch (e) { problems.push(`building the providers, as every start does, threw ${(e as Error).message}`) }
    expect(problems).toEqual([])
  })

  test("a key chord given as a mapping with a toString entry is reported, not thrown", () => {
    expect(() => validateConfig({ keys: { palette: { toString: 5 } } })).not.toThrow()
    const dir = join(ROOT, "bug-tostring"), path = join(dir, "config.yaml")
    mkdirSync(dir, { recursive: true }); writeFileSync(path, "keys:\n  palette:\n    toString: 5\n")
    expect(() => loadConfig(path)).not.toThrow()
  })

  test("names inherited from Object.prototype are not actions, limits, agents or runtimes", () => {
    const problems: string[] = []
    const a = validateConfig({ keys: { constructor: "f9", toString: "ctrl+p" }, limits: { valueOf: 3 }, agents: {}, workflows: { w: { steps: [{ agent: "constructor", task: "go" }] } } })
    problems.push(...configProblems(a.config))
    if (!a.issues.some(i => i.path === "keys.constructor")) problems.push("keys.constructor was accepted silently")
    if (a.issues.some(i => i.message.includes("function"))) problems.push(`a message prints a function: ${a.issues.find(i => i.message.includes("function"))!.message.slice(0, 80)}`)
    // an agent named "__proto__" (an own key, as JSON.parse and the YAML parser produce it)
    const b = validateConfig(JSON.parse('{"agents":{"__proto__":{"runtime":"sim","ghost":{"runtime":"sim"}}},"workflows":{"w":{"steps":[{"agent":"ghost","task":"go"}]}}}'))
    if (Object.getPrototypeOf(b.config.agents) !== Object.prototype) problems.push("an agent named __proto__ replaced the prototype of the agents map")
    if (b.config.workflows.w) problems.push("a step was accepted for the agent \"ghost\", which exists only on that prototype")
    if (typeof providerForRuntime("constructor") !== "string") problems.push("providerForRuntime(\"constructor\") is not text")
    expect(problems).toEqual([])
  })

  test("a key chord written with spaces works, or is rejected", () => {
    for (const chord of ["Ctrl + K", " ctrl+k "]) {
      const { config, issues } = validateConfig({ keys: { palette: chord } })
      if (issues.some(i => i.path === "keys.palette")) continue   // rejecting it would be fine too
      expect(matches(keyEvent({ ctrl: true, name: "k" }), config.keys.palette)).toBe(true)   // stored as "ctrl + k": never matches, the palette has no key
    }
  })

  test("no two actions share a chord after validation", () => {
    const problems: string[] = []
    const swapped = validateConfig({ keys: { sessions: "f3", inbox: "f2" } })     // sessions is put back to f2, which inbox now uses
    problems.push(...configProblems(swapped.config), ...validateConfig(swapped.config).issues.map(i => `validating the result again reports: ${i.message}`))
    const respelled = validateConfig({ keys: { palette: "ctrl+alt+x", sessions: "alt+ctrl+x", models: "meta+ctrl+x" } })   // three spellings of one chord
    problems.push(...configProblems(respelled.config))
    expect(problems).toEqual([])
  })

  test("an entry holding a credential is dropped everywhere, as it is under endpoints", () => {
    const secret = "sk-abcdefghijklmnopqrstuv", problems: string[] = []
    const { config, issues } = validateConfig({
      endpoints: { ep: { base_url: "http://localhost:1/v1", api_key: secret } },
      mcp_servers: { db: { command: "server", env: { TOKEN: "hunter2hunter2" } } },
      acp_agents: { helper: { command: "helper", api_key: secret } },
      providers: { codex: { api_key: secret } },
    })
    // all four are reported; only the endpoint is then left out of the settings that are used
    for (const section of ["endpoints", "mcp_servers", "acp_agents", "providers"] as const) {
      if (!issues.some(i => i.path.startsWith(`${section}.`) && i.message.includes("credential"))) problems.push(`${section}: the credential is not reported`)
      if (/sk-abcdefghijklmnopqrstuv|hunter2hunter2/.test(JSON.stringify(config[section]))) problems.push(`${section}: the credential is in the loaded settings all the same`)
    }
    expect(problems).toEqual([])
  })

  test("optional fields are type-checked too", () => {
    const raw = {
      endpoints: { local: { base_url: "http://localhost:1/v1", name: 5, headers: "X-Org: lab", context_window: "big" } },
      mcp_servers: { db: { command: "server", env: ["A=1"] } },
      agents: { dev: { runtime: "sim", model: 5, instructions: ["be brief"] } },
      // two steps with the id 1: validation names them step1 and step2, the runner uses the id as written
      workflows: { w: { description: 5, peer_messages: "no", limits: "none", steps: [{ id: 1, agent: "dev", task: "go", share: "diff", parallel: 2 }, { id: 1, agent: "dev", task: "{{steps.step1.output}}", until: 5 }] } },
    }
    const problems = configProblems(validateConfig(raw).config)
    // "optional: no" in the file is the text "no" to the YAML reader, and any text counts as yes where the runner tests it
    const fromFile = validateConfig(YAML.parse("agents:\n  dev:\n    runtime: sim\nworkflows:\n  w:\n    steps:\n      - agent: dev\n        task: go\n        optional: no\n"))
    const optional = (fromFile.config.workflows.w?.steps[0] as { optional?: unknown } | undefined)?.optional
    if (typeof optional === "string" && !fromFile.issues.length) problems.push(`"optional: no" is accepted as the text ${show(optional)}, without a word`)
    expect(problems).toEqual([])
  })

  test("very deep nesting is reported, not thrown", () => {
    let deep: unknown = "leaf"
    for (let i = 0; i < 100_000; i++) deep = { a: deep }
    expect(() => validateConfig({ providers: { claude: deep } })).not.toThrow()   // RangeError: Maximum call stack size exceeded
  })

  // Property: parseChord never throws; what it accepts is a key name (a letter, a digit, a named key, a punctuation
  // key, or "f" and one or two digits) with boolean modifiers, and writing the result back as text parses to the
  // same chord. A chord accepted without spaces, once validated and stored, matches the key event it describes and
  // no other key.
  property("config: parseChord never throws, round-trips, and agrees with the key matcher", 8, (r, log) => {
    const pieces = [...MODIFIERS, ...KEY_NAMES, "hyper", "", " ", "F5", "CTRL", "+", "plus", "enter", "f0", "f13", "f99", "aa"]
    const chord = r.weighted<() => string>([[4, () => chordWith(r, r.pick(KEY_NAMES))], [3, () => Array.from({ length: r.int(0, 4) }, () => r.pick(pieces)).join(r.pick(["+", "+", " + ", "-", ""]))], [2, () => text(r, { nul: true, lone: true, long: true })]])()
    log(`parseChord(${show(chord)})`)
    const parsed = parseChord(chord)
    if (!parsed) return
    check(isFlag(parsed.ctrl) && isFlag(parsed.alt) && isFlag(parsed.shift) && (KEY_NAMES.includes(parsed.name) || /^f\d{1,2}$/.test(parsed.name)), `parseChord gave ${show(parsed)}`)
    checkSame(parseChord(canonical(parsed)), parsed, "the chord parsed from its own canonical text")
    const action = r.pick(ACTIONS), { config, issues } = validateConfig({ keys: { [action]: chord } })
    if (issues.some(i => i.path === `keys.${action}`)) return   // it collided with another action's default and was put back
    check(matches(keyEvent(parsed), config.keys[action]), `the stored chord ${show(config.keys[action])} does not match its own key`)
    check(!matches(keyEvent({ ...parsed, name: parsed.name === "a" ? "b" : "a" }), config.keys[action]) && !matches(keyEvent({ ...parsed, ctrl: !parsed.ctrl }), config.keys[action]), `the stored chord ${show(config.keys[action])} matches another key`)
  })

  // Property: updateConfig followed by loadConfig returns what was written. Settings Rogue Scientist does not know stay in the
  // file, an edit that fails validation leaves the file as it was, a hand-written file with comments is kept once as
  // config.yaml.bak, and no temporary file is left behind.
  property("config: updateConfig then loadConfig returns what was written and keeps settings it does not know", 1, (r, log, seed) => {
    const dir = join(ROOT, `config-${seed}`), path = join(dir, "config.yaml")
    mkdirSync(dir, { recursive: true })
    let model: Record<string, any> = {}
    const original = "# my own settings\ntheme: nord\ncustom_tool:\n  keep: [1, two]\n"
    const handWritten = r.chance(0.5)
    if (handWritten) { writeFileSync(path, original); model = { theme: "nord", custom_tool: { keep: [1, "two"] } }; log("start from a hand-written file with a comment") }
    const names = r.shuffle(FREE_KEYS)
    const plain = () => r.pick([text(r), text(r, { long: true }), r.pick(ODD), r.pick(INHERITED), "line one\nline two\n", "  padded  "])
    for (let i = 0, n = r.int(1, 8); i < n; i++) {
      const edit = r.weighted<() => { label: string; valid: boolean; apply: (raw: Record<string, any>) => void }>([
        [3, () => { const v = plain(); return { label: `theme = ${show(v)}`, valid: true, apply: raw => { raw.theme = v } } }],
        [2, () => { const k = r.pick(["default_agent", "default_model", "instructions"]), v = plain(); return { label: `${k} = ${show(v)}`, valid: true, apply: raw => { raw[k] = v } } }],
        [2, () => { const v = r.chance(0.5); return { label: `mascot = ${v}`, valid: true, apply: raw => { raw.mascot = v } } }],
        [2, () => { const v = r.pick(["new", "restore"]); return { label: `startup = ${v}`, valid: true, apply: raw => { raw.startup = v } } }],
        [2, () => { const v = r.pick(MODES); return { label: `permission_mode = ${v}`, valid: true, apply: raw => { raw.permission_mode = v } } }],
        [2, () => { const k = r.pick(LIMITS), v = r.pick([0, 1, 7, 0.5, 120, 1e9]); return { label: `limits.${k} = ${v}`, valid: true, apply: raw => { raw.limits = { ...(isMap(raw.limits) ? raw.limits : {}), [k]: v } } } }],
        [2, () => { const k = r.pick(ACTIONS.filter(a => a !== "newline")), v = chordWith(r, names.pop()!).toLowerCase(); return { label: `keys.${k} = ${v}`, valid: true, apply: raw => { raw.keys = { ...(isMap(raw.keys) ? raw.keys : {}), [k]: v } } } }],
        [2, () => { const k = r.pick(["my-ep", "local_1"]), v = { base_url: "http://localhost:11434/v1", models: r.some(["m1", "m2"], 2), name: plain() }; return { label: `endpoints.${k} = ${show(v)}`, valid: true, apply: raw => { raw.endpoints = { ...(isMap(raw.endpoints) ? raw.endpoints : {}), [k]: jsonClone(v) } } } }],
        [3, () => { const k = r.pick(["colour", "Theme", "x y", "plugins", "constructor"]), v = junk(r, { depth: 3 }); return { label: `unknown setting ${show(k)} = ${show(v)}`, valid: true, apply: raw => { setOwn(raw, k, jsonClone(v)) } } }],
        [1, () => { const k = r.pick(["theme", "mascot", "colour", "limits", "nothing"]); return { label: `remove ${k}`, valid: true, apply: raw => { delete raw[k] } } }],
        [3, () => { const [k, v] = r.pick<[string, unknown]>([["mascot", "yes"], ["startup", "maybe"], ["permission_mode", "yolo"], ["theme", 7], ["limits", { max_retries: -1 }], ["keys", { palette: "notakey" }], ["endpoints", { bad: { base_url: 5 } }], ["providers", 5]]); return { label: `${k} = ${show(v)} (invalid)`, valid: false, apply: raw => { raw[k] = jsonClone(v) } } }],
      ])()
      log(`updateConfig: ${edit.label}`)
      const before = existsSync(path) ? readFileSync(path, "utf8") : undefined
      const result = updateConfig(raw => edit.apply(raw), path)
      check(!existsSync(`${path}.tmp`), "a temporary file was left behind")
      if (handWritten) check(readFileSync(`${path}.bak`, "utf8") === original, "the hand-written file was not kept as config.yaml.bak")
      if (!edit.valid) {
        check(result.issues.some(x => x.level === "error"), "an invalid edit was not reported")
        check((existsSync(path) ? readFileSync(path, "utf8") : undefined) === before, "an edit that failed validation changed the file")
        continue
      }
      edit.apply(model)
      check(!result.issues.some(x => x.level === "error"), () => `a valid edit was refused: ${show(result.issues, 400)}`)
      checkSame(YAML.parse(readFileSync(path, "utf8")), model, "the settings in the file")
      const loaded = loadConfig(path)
      check(loaded.exists && loaded.path === path, "loadConfig did not read the file")
      checkSame(loaded.config, result.config, "the config loaded back"); checkSame(loaded.issues, result.issues, "the issues after loading back")
      checkSame(loaded.config, validateConfig(jsonClone(model)).config, "the loaded config compared with the settings written")
    }
  })

  test("updateConfig keeps a copy of a file it could not read before replacing it", () => {
    const kept = (path: string, marker: string) => [path, `${path}.bak`].some(p => existsSync(p) && readFileSync(p, "utf8").includes(marker))
    const dir = join(ROOT, "bug-update-loses-file")
    mkdirSync(dir, { recursive: true })
    // a file with a typo that makes it unparseable, and no comment line: one settings change in the app replaces it
    const broken = join(dir, "broken.yaml")
    writeFileSync(broken, "theme: [not, a, theme\nkeys: 7\n  bad indent: {{{\ninstructions: my long careful instructions\n")
    updateConfig(raw => { raw.mascot = false }, broken)
    const problems: string[] = []
    if (!kept(broken, "my long careful instructions")) problems.push(`a file that could not be read was replaced by ${show(readFileSync(broken, "utf8"))} and no copy was kept`)
    // the same with a comment in it, once config.yaml.bak exists from an earlier change (Rogue Scientist's own header is a comment)
    const again = join(dir, "again.yaml")
    writeFileSync(again, "# mine\ntheme: nord\n")
    updateConfig(raw => { raw.mascot = false }, again)
    writeFileSync(again, "# mine\ntheme: [broken\ninstructions: second set of careful instructions\n")
    updateConfig(raw => { raw.mascot = true }, again)
    if (!kept(again, "second set of careful instructions")) problems.push("with config.yaml.bak already there, a later file that could not be read was replaced and no copy was kept")
    expect(problems).toEqual([])
  })
})

// ── 5. Store ────────────────────────────────────────────────────────────────

const SOURCES: Source[] = ["user", "agent", "tool", "roguescientist", "collab", "native-history"]
/** Text for a TEXT column: any script, NUL included, but well formed. Ill-formed text is the skipped test below. */
const storable = (r: Rng) => text(r, { nul: true, long: true })
const megabyte = (r: Rng) => r.pick(["x", "é", "line of text\n", "\u{1F680}", "\"quoted\\\""]).repeat(1).repeat(Math.ceil(1_000_000 / 12)) + "!".repeat(1_000_000)
function randomItem(r: Rng, id: string, ts: number, large: boolean): Item {
  const body = large ? megabyte(r) : text(r, { nul: true, lone: true, long: true })
  switch (r.int(0, 4)) {
    case 0: return { kind: "user", id, ts, text: body, source: r.pick(["user", "collab", "native-history"] as const), from: r.chance(0.3) ? "reviewer" : undefined }
    case 1: return { kind: "assistant", id, ts, text: body, streaming: r.chance(0.2) ? true : undefined, model: r.chance(0.3) ? "m1" : undefined }
    case 2: return { kind: "reasoning", id, ts, text: body }
    case 3: return { kind: "tool", id, ts, endedAt: ts + 5, tool: "shell", toolKind: r.pick(TOOL_KINDS), title: text(r, { lone: true }), status: r.pick(TOOL_STATUS), input: junk(r, { depth: 3, lone: true, nul: true }), output: body, diff: r.chance(0.3) ? "--- a\n+++ b\n" : undefined, exitCode: r.chance(0.5) ? r.int(0, 255) : undefined, paths: r.chance(0.3) ? [text(r)] : undefined }
    default: return { kind: "notice", id, ts, level: r.pick(["info", "warn", "error"] as const), text: body }
  }
}

describe("store", () => {
  // Property: sessions, transcript items, events, settings, prompts and messages between agents written with any
  // text (other scripts, emoji, NUL characters, megabyte bodies; lone surrogates wherever the value is stored as
  // JSON) read back as written, in the documented order, also after the store is closed and opened again. Event
  // summaries keep their first 500 characters; event data over 100,000 characters of JSON is replaced by a record
  // that says so and holds the beginning, and whatever is stored parses as JSON. Nothing throws.
  property("store: what is written reads back intact or within its bound, also after reopening", 1, (r, log, seed) => {
    const path = scratchDb("store", seed), started = Date.now()
    let store = new Store(path), clock = 1_000_000, large = 2
    const sessions = new Map<string, SessionRecord>(), items = new Map<string, Map<string, { seq: number; item: Item }>>(), nextSeq = new Map<string, number>()
    const events: Array<{ sessionId: string | null; runId: string | null; ts: number | undefined; type: string; source: Source; summary: string; data: unknown; stored: boolean }> = []
    const kv = new Map<string, unknown>(), prompts: string[] = [], messages = new Map<string, Array<{ runId: string; ts: number; from: string; to: string; type: string; body: string; step: string | null }>>()
    const maybe = <T>(p: number, make: () => T): T | undefined => (r.chance(p) ? make() : undefined)
    const SIDS = ["s1", "s2", "s3", "s é\u{1F680}", "s\u0000nul"], RUN_IDS = ["run1", "run2"]
    const wantItems = (sid: string) => [...(items.get(sid)?.values() ?? [])].sort((a, b) => a.seq - b.seq).map(x => jsonClone(x.item))
    const wantSessions = () => [...sessions.values()].sort((a, b) => b.updatedAt - a.updatedAt)
    /** What events() should give for a filter: newest first. Event ids count up and are never reused, so a deleted event leaves a gap. */
    const wantEvents = (f: { sessionId?: string; runId?: string; source?: Source; type?: string; limit?: number } = {}) => events.map((e, i) => ({ ...e, id: i + 1 })).filter(e => e.stored && (!f.sessionId || e.sessionId === f.sessionId) && (!f.runId || e.runId === f.runId) && (!f.source || e.source === f.source) && (!f.type || e.type === f.type)).reverse().slice(0, f.limit ?? 300)
    const checkEvents = (f: Parameters<typeof wantEvents>[0], what: string) => {
      const got = store.events(f), want = wantEvents(f)
      check(got.length === want.length, `${what}: ${got.length} events, expected ${want.length}`)
      got.forEach((g, i) => {
        const w = want[i]!
        check(g.id === w.id && g.sessionId === w.sessionId && g.runId === w.runId && g.type === w.type && g.source === w.source && g.summary === w.summary, `${what}: event ${w.id} reads ${show({ ...g, data: undefined })}, expected ${show({ ...w, data: undefined })}`)
        check(w.ts === undefined ? g.ts >= started && g.ts <= Date.now() : g.ts === w.ts, `${what}: event ${w.id} has time ${g.ts}`)
        if (w.data === undefined) { check(g.data === undefined, `${what}: event ${w.id} has data although none was given`); return }
        const full = JSON.stringify(w.data) ?? "null"
        if (full.length <= 100_000) checkSame(g.data, JSON.parse(full), `${what}: data of event ${w.id}`)
        else checkSame(g.data, { truncated: true, originalLength: full.length, preview: full.slice(0, 99_800) }, `${what}: bounded data of event ${w.id}`)
      })
    }
    const verify = (what: string) => {
      checkSame(store.sessions(1000), wantSessions(), `${what}: sessions`)
      for (const [id, s] of sessions) checkSame(store.session(id), s, `${what}: session ${show(id)}`)
      for (const sid of SIDS) {
        const want = wantItems(sid)
        checkSame(store.items(sid), want, `${what}: items of ${show(sid)}`)
        check(store.itemCount(sid) === want.length, `${what}: item count of ${show(sid)}`)
        checkSame(store.lastItems(sid, 3), want.slice(-3), `${what}: last items of ${show(sid)}`)
      }
      checkEvents({}, what)
      for (const row of store.db.query("SELECT id, data FROM events WHERE data IS NOT NULL").all() as Array<{ id: number; data: string }>) { JSON.parse(row.data); check(row.data.length <= 200_200, `${what}: event ${row.id} stores ${row.data.length} characters`) }
      for (const [k, v] of kv) checkSame(store.get(k, "fallback"), v, `${what}: setting ${show(k)}`)
      check(store.get("never written", "fallback") === "fallback", `${what}: a setting that was never written has a value`)
      checkSame(store.prompts(1000), [...prompts].reverse(), `${what}: prompts`)
      for (const run of RUN_IDS) checkSame(store.collabMessages(run).map(({ id: _id, ...m }) => m), messages.get(run) ?? [], `${what}: messages of ${run}`)
    }
    try {
      for (let i = 0, n = r.int(8, 40); i < n; i++) {
        switch (r.weighted([[4, "session"], [5, "items"], [5, "event"], [3, "setting"], [2, "prompt"], [2, "message"], [1, "delete"], [1, "reopen"], [2, "query"]] as const)) {
          case "session": {
            const id = r.pick(SIDS), old = sessions.get(id)
            const rec: SessionRecord = { id, title: storable(r), provider: r.pick(["sim", "claude", "codex", storable(r)]), model: maybe(0.5, () => storable(r)), cwd: storable(r), nativeId: maybe(0.4, () => r.pick(["n1", "n2", ""])), origin: r.pick(["roguescientist", "native"] as const), status: r.pick(["idle", "working", "waiting", "error", "ended"] as const), createdAt: clock++, updatedAt: clock++, usage: maybe(0.4, () => ({ inputTokens: r.int(0, 1_000_000), contextWindow: maybe(0.5, () => 200_000) })), runId: maybe(0.3, () => r.pick(RUN_IDS)), role: maybe(0.3, () => storable(r)), error: maybe(0.2, () => storable(r)) }
            log(`saveSession(${show(rec)})`)
            store.saveSession(rec)
            // a session keeps the origin and creation time it was first saved with
            sessions.set(id, jsonClone({ ...rec, origin: old?.origin ?? rec.origin, createdAt: old?.createdAt ?? rec.createdAt }))
            checkSame(store.session(id), sessions.get(id), `session ${show(id)}`)
            if (rec.nativeId !== undefined) checkSame(store.sessionByNative(rec.provider, rec.nativeId), wantSessions().find(s => s.provider === rec.provider && s.nativeId === rec.nativeId), "sessionByNative")
            break
          }
          case "items": {
            const sid = r.pick(SIDS), mine = items.get(sid) ?? new Map<string, { seq: number; item: Item }>(), batch: Array<{ seq: number; item: Item }> = []
            items.set(sid, mine)
            for (let k = 0, m = r.int(0, 4); k < m; k++) {
              const id = r.pick(["i1", "i2", "i3", "i4", "i é", `i${r.int(5, 30)}`]), big = large > 0 && r.chance(0.08)
              if (big) large--
              const item = randomItem(r, id, clock++, big), seq = mine.get(id)?.seq ?? batch.find(b => b.item.id === id)?.seq ?? (nextSeq.set(sid, (nextSeq.get(sid) ?? 0) + 1), nextSeq.get(sid)!)
              batch.push({ seq, item })
            }
            log(`saveItems(${show(sid)}, ${show(batch.map(b => `${b.seq}:${b.item.kind}:${b.item.id}:${JSON.stringify(b.item).length} chars`))})`)
            store.saveItems(sid, batch)
            for (const b of batch) mine.set(b.item.id, { seq: mine.get(b.item.id)?.seq ?? b.seq, item: b.item })
            checkSame(store.items(sid), wantItems(sid), `items of ${show(sid)}`)
            break
          }
          case "event": {
            const big = large > 0 && r.chance(0.1)
            if (big) large--
            const summary = r.chance(0.2) ? storable(r).repeat(r.int(1, 40)) : storable(r)
            const data = r.chance(0.3) ? undefined : big ? r.pick<() => unknown>([() => megabyte(r), () => ({ rows: Array.from({ length: 3000 }, (_, k) => ({ k, text: "\"quoted\" \\ text \u{1F680}" })) }), () => "\\\"".repeat(60_000)])() : junk(r, { depth: 4, nan: true, lone: true, nul: true })
            const e = { sessionId: maybe(0.6, () => r.pick(SIDS)), runId: maybe(0.3, () => r.pick(RUN_IDS)), type: r.pick(["turn.start", "tool", "raw.in", "collab.share", storable(r)]), source: r.pick(SOURCES), summary, data, ts: maybe(0.5, () => started - r.int(0, 5000)) }
            log(`logEvent(${show({ ...e, data: undefined })}, data of ${(JSON.stringify(data) ?? "").length} characters)`)
            store.logEvent(e)
            events.push({ sessionId: e.sessionId ?? null, runId: e.runId ?? null, ts: e.ts, type: e.type, source: e.source, summary: cutText(summary, 500), data, stored: true })
            checkEvents({ limit: 1 }, "the event just logged")
            break
          }
          case "setting": {
            const k = r.pick(["workspace", "models:sim", "k\u0000nul", "日本語", storable(r)]), v = junk(r, { depth: 4, nan: true, lone: true, nul: true })
            log(`set(${show(k)}, ${show(v)})`)
            store.set(k, v); kv.set(k, jsonClone(v))
            checkSame(store.get(k, "fallback"), kv.get(k), `setting ${show(k)}`)
            break
          }
          case "prompt": {
            const p = r.chance(0.3) && prompts.length ? prompts[prompts.length - 1]! : storable(r)
            log(`addPrompt(${show(p)})`)
            store.addPrompt(p, "/work/app")
            if (prompts[prompts.length - 1] !== p) prompts.push(p)   // the same prompt twice in a row is kept once
            checkSame(store.prompts(1), prompts.slice(-1), "the newest prompt")
            break
          }
          case "message": {
            const m = { runId: r.pick(RUN_IDS), ts: clock++, from: storable(r), to: storable(r), type: r.pick(["message", "review", storable(r)]), body: storable(r), step: r.chance(0.5) ? "s1" : null }
            log(`addCollabMessage(${show(m)})`)
            store.addCollabMessage(m)
            messages.set(m.runId, [...(messages.get(m.runId) ?? []), m])
            break
          }
          case "delete": {
            const id = r.pick(SIDS)
            log(`deleteSession(${show(id)})`)
            store.deleteSession(id)
            sessions.delete(id); items.delete(id)
            // event ids are never reused, so deleted events stay in the model as gaps
            for (const e of events) if (e.sessionId === id) e.stored = false
            break
          }
          case "reopen": { log("close the store and open it again"); store.close(); store = new Store(path); verify("after reopening"); break }
          default: {
            const f = { sessionId: maybe(0.4, () => r.pick(SIDS)), runId: maybe(0.2, () => r.pick(RUN_IDS)), source: maybe(0.3, () => r.pick(SOURCES)), type: maybe(0.3, () => r.pick(["turn.start", "tool", "raw.in"])), limit: maybe(0.4, () => r.int(1, 10)) }
            log(`events(${show(f)})`)
            checkEvents(f, `events(${show(f)})`)
            const limit = r.int(0, 4), offset = r.int(0, 3)
            checkSame(store.sessions(limit, offset), wantSessions().slice(offset, offset + limit), `sessions(${limit}, ${offset})`)
          }
        }
      }
      verify("at the end")
      store.close(); store = new Store(path)
      verify("after closing and opening again")
    } finally { store.close() }
  })

  test("text cut in the middle of an emoji is stored and read back as it was produced", () => {
    const problems: string[] = []
    const title = titleFrom(`${"a".repeat(60)}\u{1F600} and the rest of a long first line of the prompt`)
    if (!title.isWellFormed()) problems.push(`titleFrom cuts an emoji in half: ...${show(title.slice(-4))}`)
    const native = cleanTitle(`${"a".repeat(98)}\u{1F600} and more`)
    if (!native.isWellFormed()) problems.push(`cleanTitle cuts an emoji in half: ...${show(native.slice(-4))}`)
    const store = new Store(join(ROOT, "bug-ill-formed.db"))
    try {
      store.saveSession({ id: "s", title, provider: "sim", cwd: "/w", origin: "roguescientist", status: "idle", createdAt: 1, updatedAt: 2 })
      if (store.session("s")!.title !== title) problems.push(`the title ${show(title.slice(-4))} reads back as ${show(store.session("s")!.title.slice(-4))}`)
      const summary = `${"a".repeat(499)}\u{1F600} tail`
      store.logEvent({ type: "t", source: "roguescientist", summary })
      const kept = store.events({ limit: 1 })[0]!.summary
      if (!kept.isWellFormed()) problems.push("an event summary is cut in the middle of an emoji")
      if (kept !== "a".repeat(499)) problems.push(`the summary was not cut before the emoji: ...${show(kept.slice(-4))}`)
    } finally { store.close() }
    expect(problems).toEqual([])
  })

  test("searching the log for % or _ finds those characters, not everything", () => {
    const store = new Store(join(ROOT, "bug-search.db"))
    try {
      store.logEvent({ type: "disk", source: "roguescientist", summary: "disk at 100% now" })
      store.logEvent({ type: "time", source: "roguescientist", summary: "took 100 ms" })
      store.logEvent({ type: "name", source: "roguescientist", summary: "file x_y" })
      store.logEvent({ type: "name", source: "roguescientist", summary: "file xzy" })
      expect({ "100%": store.events({ search: "100%" }).map(e => e.summary), x_y: store.events({ search: "x_y" }).map(e => e.summary) })
        .toEqual({ "100%": ["disk at 100% now"], x_y: ["file x_y"] })   // "100%" also finds "took 100 ms", "x_y" also finds "file xzy"
    } finally { store.close() }
  })

  test("very deeply nested data is stored as a bounded record, not thrown", () => {
    let deep: unknown = 1
    for (let i = 0; i < 100_000; i++) deep = { a: deep }
    const store = new Store(join(ROOT, "bug-deep.db")), problems: string[] = []
    const attempt = (label: string, fn: () => void) => { try { fn() } catch (e) { problems.push(`${label} threw ${(e as Error).name}: ${(e as Error).message}`) } }
    try {
      attempt("logEvent", () => store.logEvent({ type: "t", source: "roguescientist", summary: "deep", data: deep }))
      attempt("set", () => store.set("deep", deep))
      attempt("saveItems", () => store.saveItems("s", [{ seq: 1, item: { kind: "tool", id: "t", ts: 1, tool: "x", toolKind: "other", title: "x", status: "ok", input: deep } }]))
    } finally { store.close() }
    expect(problems).toEqual([])
  })

  // Property: the log is not an archive. Opening the store drops raw protocol lines older than a week and anything
  // older than sixty days, and keeps everything newer.
  property("store: opening the store prunes old log entries and keeps recent ones", 0.5, (r, log, seed) => {
    const path = scratchDb("prune", seed), day = 86_400_000, now = Date.now()
    let store = new Store(path)
    const kept: string[] = []
    try {
      for (let i = 0, n = r.int(3, 20); i < n; i++) {
        const raw = r.chance(0.5), age = r.pick([0, 1, 6, 8, 30, 59, 61, 400]), type = raw ? r.pick(["raw.in", "raw.out", "raw.stderr"]) : r.pick(["turn.start", "tool", "rawish"])
        log(`logEvent(${type}, ${age} days old)`)
        store.logEvent({ type, source: "roguescientist", summary: `e${i}`, ts: now - age * day - 3_600_000 * (age ? -1 : 1) })
        // an hour of slack on the safe side of each limit, so a slow run cannot flip a case
        if (age <= 6 || (!raw && age <= 59)) kept.push(`e${i}`)
      }
      store.close(); store = new Store(path)
      checkSame(store.events({ limit: 1000 }).map(e => e.summary).reverse(), kept, "the log entries left after reopening")
    } finally { store.close() }
  })
})

// ── 6. Small pure helpers ───────────────────────────────────────────────────

/** Where a write to `path` would really land: follows every symbolic link, also one whose target does not exist. */
function landing(path: string): string {
  const parts = path.split("/").filter(Boolean)
  let cur = "/"
  for (let hops = 0; parts.length;) {
    const next = join(cur, parts.shift()!)
    let link = false
    try { link = lstatSync(next).isSymbolicLink() } catch { /* does not exist: nothing below it can be a link */ }
    if (!link) { cur = next; continue }
    if (++hops > 40) throw new Error("too many symbolic links")
    parts.unshift(...resolve(cur, readlinkSync(next)).split("/").filter(Boolean)); cur = "/"
  }
  return cur
}

describe("small helpers", () => {
  // Property: unwrapShell returns the script of a "sh -c" style wrapper exactly, whatever the script contains, and
  // returns anything that is not such a wrapper unchanged.
  property("helpers: unwrapShell returns the wrapped script, and other commands as they are", 8, (r, log) => {
    const script = r.pick([text(r, { nul: true, lone: true }), "echo 'a' && echo \"b\"", "line one\nline two", "", " spaced ", "bash -lc 'inner'"])
    const wrapper = `${r.pick(["", "/bin/", "/usr/bin/", "/opt/homebrew/bin/"])}${r.pick(["bash", "zsh", "sh"])}${r.pick([" ", "  ", "\t"])}${r.pick(["-lc", "-c"])}${r.pick([" ", "  "])}`, quote = r.pick(["'", "\""])
    const command = `${wrapper}${quote}${script}${quote}`
    log(`unwrapShell(${show(command)})`)
    check(unwrapShell(command) === script, `the script came back as ${show(unwrapShell(command))}`)
    const other = r.pick([script, `git commit -m ${quote}${script}${quote}`, `${wrapper}${script}`, `fish -c ${quote}${script}${quote}`, `bash -x ${quote}${script}${quote}`, `xbash -c ${quote}x${quote}`])
    if (!/^(?:\/\S+\/)?(?:ba|z)?sh\s+-l?c\s+(['"])[\s\S]*\1$/.test(other.trim())) check(unwrapShell(other) === other, `a command that is not a wrapper was changed: ${show(other)} gave ${show(unwrapShell(other))}`)
    check(unwrapShell(other).length <= other.length, "unwrapShell made a command longer")
  })

  // Property: a title made from a prompt is one line of at most 64 characters without surrounding space, the first
  // line of the prompt when that is short enough, and "Conversation" for a blank prompt. cleanTitle gives one line
  // within its limit and is idempotent. Whether the result is well formed text is the skipped test in the store block.
  property("helpers: titles are one short line", 8, (r, log) => {
    const prompt = r.pick([text(r, { nul: true, long: true }), `${text(r)}\n${text(r)}`, "\n\n  \n", `   ${"word ".repeat(r.int(0, 40))}`, "a".repeat(r.int(60, 70))])
    log(`titleFrom(${show(prompt)})`)
    const title = titleFrom(prompt), first = (prompt.trim().split("\n").find(l => l.trim()) ?? "Conversation").replace(/\s+/g, " ").trim()
    check(title.length <= 64 && !/[\n\r\t]/.test(title) && title === title.trim() && title.length > 0, `not one short line: ${show(title)}`)
    check(first.length > 64 ? title.endsWith("…") && first.startsWith(title.slice(0, -1)) : title === first, `the title ${show(title)} is not the start of ${show(first)}`)
    const max = r.pick([100, 10, 40, 2]), cleaned = cleanTitle(prompt, max)
    check(cleaned.length <= max && !/\s\s|[\n\r\t]/.test(cleaned) && cleanTitle(cleaned, max) === cleaned, `cleanTitle(${max}) gave ${show(cleaned)}`)
    check(isInjected(`<system-reminder>${prompt}`) && !isInjected(`Please ${prompt}`), "isInjected misjudged plain or injected text")
  })

  // Property: crop never returns text wider than the width asked for (nothing at all for no width), returns text
  // that fits unchanged, and what it keeps is the beginning of the text. pad always returns exactly the width.
  // cropStart keeps the end of plain text within the width (other scripts are the skipped test below).
  property("helpers: crop, pad and cropStart keep to the width", 8, (r, log) => {
    const value = r.pick([text(r), text(r, { long: true }), r.pick(ODD).repeat(r.int(1, 30)), "日本語".repeat(r.int(1, 10)), "abc\u{1F600}def"]).replace(/[\n\r\t]/g, " "), width = r.pick([0, 1, 2, 3, 5, 8, 20, 80, r.int(-3, 200)])
    log(`crop(${show(value)}, ${width})`)
    const cut = crop(value, width)
    check(Bun.stringWidth(cut) <= Math.max(0, width), `crop gave ${show(cut)}, ${Bun.stringWidth(cut)} wide`)
    check(width <= 0 ? cut === "" : Bun.stringWidth(value) <= width ? cut === value : cut.endsWith("…") && value.startsWith(cut.slice(0, -1)), `crop gave ${show(cut)}`)
    check(Bun.stringWidth(pad(value, width)) === Math.max(0, width), `pad gave ${show(pad(value, width))}, ${Bun.stringWidth(pad(value, width))} wide`)
    const path = `/work/${r.pick(WORDS)}/${"dir/".repeat(r.int(0, 20))}${r.pick(WORDS)}`, room = r.int(2, 60), tail = cropStart(path, room)
    check(Bun.stringWidth(tail) <= room && (tail === path || (tail.startsWith("…") && path.endsWith(tail.slice(1)))), `cropStart(${show(path)}, ${room}) gave ${show(tail)}`)
    // any script and any width as well: the end of the text, in whole characters, within the columns given
    const end = cropStart(value, width)
    check(Bun.stringWidth(end) <= Math.max(0, width) && end.isWellFormed() === value.isWellFormed() && (width <= 0 ? end === "" : end === value || (end.startsWith("…") && value.endsWith(end.slice(1)))), `cropStart(${show(value)}, ${width}) gave ${show(end)}`)
  })

  test("cropStart keeps to the width", () => {
    const problems: string[] = []
    const wide = cropStart("日本語".repeat(3), 6), split = cropStart("abc\u{1F600}def", 5), none = cropStart("abcdef", 0)
    if (Bun.stringWidth(wide) > 6) problems.push(`nine wide characters cropped to 6 columns take ${Bun.stringWidth(wide)}: characters are counted, not columns`)
    if (!split.isWellFormed()) problems.push(`the crop starts in the middle of an emoji: ${show(split)}`)
    if (Bun.stringWidth(none) > 0) problems.push(`a width of 0 gives ${show(none)}`)
    expect(problems).toEqual([])
  })

  // Property: ago gives "now" or a whole count with one unit, never negative, and an older time never gives a
  // smaller unit. compact gives a short figure close to the number. Both for finite numbers.
  property("helpers: ago and compact give short, ordered labels", 8, (r, log) => {
    const now = 1_800_000_000_000, age = r.pick([0, 1, 59_999, 60_000, 3_599_999, 3_600_000, 86_400_000, 86_400_000 * 29, 86_400_000 * 30, 86_400_000 * 364, 86_400_000 * 365, 86_400_000 * 4000, -5000, r.int(0, 86_400_000 * 800)])
    log(`ago(${age} ms)`)
    const label = ago(now - age, now), units = ["now", "m", "h", "d", "mo", "y"], unit = (s: string) => units.indexOf(s === "now" ? "now" : s.replace(/^\d+/, ""))
    check(/^(now|[1-9]\d*(m|h|d|mo|y))$/.test(label), `ago gave ${show(label)}`)
    check(unit(ago(now - age - r.int(0, 86_400_000 * 40), now)) >= unit(label), "an older time got a smaller unit")
    const n = r.pick([0, 1, 999, 1000, 1049, 1050, 9949, 9950, 9999, 10_000, 99_999, 999_499, 999_500, 999_999, 1_000_000, 2_500_000, 123_456_789, r.int(0, 3_000_000)])
    log(`compact(${n})`)
    const short = compact(n), m = /^(\d+(?:\.\d)?)([kM]?)$/.exec(short)
    check(!!m && short.length <= 6, `compact gave ${show(short)}`)
    const figure = Number(m[1]), scale = m[2] === "M" ? 1_000_000 : m[2] === "k" ? 1000 : 1
    check(Math.abs(figure * scale - n) <= scale / 2 && (m[2] === "" ? figure < 1000 : figure >= 1 && figure < 1000) && (m[2] !== "k" || figure < 10 === m[1]!.includes(".")), `compact(${n}) gave ${show(short)}`)
    check(compact(undefined) === "", "compact of nothing is not empty")
  })

  test("compact rounds across a unit boundary", () => {
    expect([9999, 999_999].map(compact)).toEqual(["10k", "1.0M"])   // gives ["10.0k", "1000k"]
  })

  test("chordLabel accepts a missing chord, as its signature says", () => {
    const label = (chord: string | undefined) => { try { return chordLabel(chord) } catch (e) { return `threw ${(e as Error).name}` } }
    expect([label(undefined), label("")]).toEqual(["", ""])   // both throw: TypeError, undefined is not an object (evaluating 'p[0].toUpperCase')
  })

  // Property: the window helpers stay inside their limits. clamp returns a value within the limits; windowStart
  // keeps the selected row inside the window whenever it is a row of the list; fit puts an overlay inside any
  // terminal of at least 22 by 8; mix gives a colour between the two it mixes; themeByName always gives a theme;
  // chordLabel keeps the parts of a chord; fuzzy finds every word of a query, in any case, and a text finds itself.
  property("helpers: window, colour and search helpers stay inside their limits", 8, (r, log) => {
    const lo = r.int(-50, 50), hi = lo + r.int(0, 100), x = r.pick([r.int(-200, 200), 1e9, -1e9, 0.5])
    check(clamp(x, lo, hi) >= lo && clamp(x, lo, hi) <= hi && (x < lo || x > hi || clamp(x, lo, hi) === x), `clamp(${x}, ${lo}, ${hi}) gave ${clamp(x, lo, hi)}`)
    const total = r.int(0, 300), count = r.int(1, 40), index = r.int(0, Math.max(0, total - 1)), start = windowStart(index, count, total)
    log(`windowStart(${index}, ${count}, ${total})`)
    check(Number.isInteger(start) && start >= 0 && start <= Math.max(0, total - count) && (total === 0 || (index >= start && index < start + count)), `windowStart gave ${start}`)
    const W = r.int(22, 400), H = r.int(8, 120), wantW = r.pick([0, 20, 60, 100, 500, r.int(0, 500)]), wantH = r.pick([0, 6, 20, 200, r.int(0, 200)]), f = fit(W, H, wantW, wantH)
    log(`fit(${W}, ${H}, ${wantW}, ${wantH})`)
    check([f.w, f.h, f.x, f.y].every(Number.isInteger) && f.w >= 20 && f.h >= 6 && f.x >= 0 && f.y >= 1 && f.x + f.w <= W && f.y + f.h <= H && f.inner === f.w - 4 && f.h <= Math.max(6, wantH), `fit gave ${show(f)}`)
    // as wide as asked, or the whole width when under six columns would be left at each side
    check(f.w === W ? f.x === 0 : f.w === Math.max(20, wantW) && (wantW < 20 || (f.x >= 6 && W - f.x - f.w >= 6)), `fit gave ${show(f)}: neither the width asked for with room at its sides nor the full width`)
    const a = r.pick(THEMES), b = r.pick(THEMES), part = r.pick([0, 1, 0.5, r.real()]), mixed = mix(a.bg, b.text, part), channel = (c: string, i: number) => parseInt(c.slice(1 + i * 2, 3 + i * 2), 16)
    log(`mix(${a.bg}, ${b.text}, ${part})`)
    check(/^#[0-9a-f]{6}$/.test(mixed) && [0, 1, 2].every(i => channel(mixed, i) >= Math.min(channel(a.bg, i), channel(b.text, i)) && channel(mixed, i) <= Math.max(channel(a.bg, i), channel(b.text, i))), `mix gave ${mixed}`)
    check(mix(a.bg, b.text, 0) === a.bg.toLowerCase() && mix(a.bg, b.text, 1) === b.text.toLowerCase(), "mixing all of one colour does not give that colour")
    const name = r.pick([a.name, text(r), "", "ROGUESCIENTIST"])
    check(THEMES.includes(themeByName(name)) && (THEMES.some(t => t.name === name) ? themeByName(name).name === name : themeByName(name) === THEMES[0]), `themeByName(${show(name)}) gave ${themeByName(name).name}`)
    for (const t of THEMES) for (const [k, v] of Object.entries(t)) if (k !== "name" && k !== "label" && k !== "dark") check(/^#[0-9A-Fa-f]{6}$/.test(String(v)), `theme ${t.name} has ${k} = ${show(v)}`)
    const chord = chordWith(r, r.pick(KEY_NAMES)).toLowerCase()
    check(chordLabel(chord).toLowerCase() === chord && chordLabel(chord).split("+").every(p => p[0] === p[0]!.toUpperCase()), `chordLabel(${show(chord)}) gave ${show(chordLabel(chord))}`)
    const hay = text(r, { long: true }), words = hay.toLowerCase().trim().split(/\s+/).filter(Boolean)
    log(`fuzzy over ${show(hay)}`)
    check(fuzzy("", hay) && fuzzy(hay, hay) && fuzzy(r.shuffle(words).slice(0, 3).join("  ").toUpperCase(), hay) && !fuzzy("zzz-not-there", hay), "fuzzy missed its own words or found a word that is not there")
    check(defaultName(hay).length > 0 && !defaultName(hay).includes("/") && defaultName(`/a/${"b"}/`) === "b" && defaultName("/") === "home", `defaultName(${show(hay)}) gave ${show(defaultName(hay))}`)
  })

  // Property: for an Edit or Write of ordinary text, the diff Rogue Scientist builds counts one line per old and new line,
  // and diffStat reports those counts. Tool names always map to a known kind and a one-string title.
  property("helpers: tool titles, kinds, edit diffs and their line counts agree", 8, (r, log) => {
    // gate: lines that do not start with "++" or "--"; see "BUG: diffStat counts changed lines that start with ++ or --"
    const line = () => r.pick([text(r), "  indented", "", "x = x + 1", "- item", "+ item", "@@ not a header"]).replace(/[\n\r]/g, " ").replace(/^(\+\+|--)/, "x")
    const before = Array.from({ length: r.int(1, 6) }, line).join("\n"), after = Array.from({ length: r.int(0, 6) }, line).join("\n")
    log(`Edit ${show(before)} to ${show(after)}`)
    const diff = claudeEditDiff("Edit", { file_path: "/work/app/src/a.ts", old_string: before, new_string: after }, "/work/app")
    const added = after ? after.split("\n").length : 0, removed = before ? before.split("\n").length : 0
    check(!!diff && diff.startsWith("--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1,") && diff.includes(`@@ -1,${removed} +1,${added} @@`), `the diff is ${show(diff, 400)}`)
    check(diffStat(diff) === (added || removed ? `+${added} \u2212${removed}` : ""), `diffStat gave ${show(diffStat(diff))} for ${added} added and ${removed} removed lines`)
    const written = claudeEditDiff("Write", { file_path: "/work/app/new.txt", content: after }, "/work/app")
    check(diffStat(written) === `+${after.replace(/\n$/, "").split("\n").length} \u2212${0}`, `diffStat of a written file gave ${show(diffStat(written))}`) // a final newline ends the last line, it does not begin another
    check(diffStat(undefined) === "" && diffStat("") === "" && claudeEditDiff("Read", { file_path: "x" }, "/w") === undefined && claudeEditDiff("Edit", undefined, "/w") === undefined, "no diff should mean no figures")
    const name = r.pick(["Bash", "Read", "Edit", "MultiEdit", "Write", "NotebookEdit", "Grep", "Glob", "WebFetch", "WebSearch", "Task", "Agent", "TodoWrite", "mcp__db__query", text(r), "", "toString"])
    // the input is whatever a model sent: each value is text or any other JSON, and so is the input as a whole
    const any = () => r.pick<unknown>([text(r), text(r), r.int(-5, 5), null, undefined, true, [text(r), 5], { toString: 5 }, { nested: [text(r)] }])
    const input = r.chance(0.2) ? r.pick<unknown>([undefined, null, 5, text(r), [any()]]) : { command: any(), file_path: r.pick<unknown>(["/work/app/x.ts", "/elsewhere/y", any()]), notebook_path: any(), pattern: any(), path: r.chance(0.5) ? "/work/app/src" : any(), url: any(), query: any(), description: any(), prompt: any(), old_string: any(), new_string: any(), content: any(), edits: r.pick<unknown>([any(), [any(), { old_string: any(), new_string: any() }]]) }
    log(`claudeToolTitle(${show(name)}, ${show(input)})`)
    const drawn = claudeEditDiff(name, input, "/work/app")
    check(TOOL_KINDS.includes(claudeToolKind(name)) && typeof claudeToolTitle(name, input, "/work/app") === "string" && (drawn === undefined || typeof drawn === "string"), `kind ${claudeToolKind(name)}, title ${show(claudeToolTitle(name, input, "/work/app"))}, diff ${show(drawn)}`)
  })

  test("diffStat counts changed lines that start with ++ or --", () => {
    const diff = claudeEditDiff("Edit", { file_path: "/w/a.c", old_string: "--i;", new_string: "++i;\n++j;" }, "/w")
    expect(diffStat(diff)).toBe("+2 \u22121")   // gives "": "+++i;" and "---i;" are taken for file headers
  })

  test("tool titles and edit diffs take any JSON input without throwing", () => {
    const problems: string[] = []
    const attempt = (label: string, fn: () => unknown) => { try { fn() } catch (e) { problems.push(`${label} threw ${(e as Error).message}`) } }
    attempt("Edit with a numeric new_string", () => claudeEditDiff("Edit", { file_path: "a", old_string: "x", new_string: 5 }, "/w"))
    attempt("MultiEdit with a null edit", () => claudeEditDiff("MultiEdit", { file_path: "a", edits: [null] }, "/w"))
    attempt("MultiEdit with numeric strings", () => claudeEditDiff("MultiEdit", { file_path: "a", edits: [{ old_string: 1, new_string: 2 }] }, "/w"))
    attempt("Bash with a mapping as the command", () => claudeToolTitle("Bash", { command: { toString: 5 } }, "/w"))
    expect(problems).toEqual([])
  })

  // Property: a list selection moved by a key stays inside the list: up, down, page up, page down, Ctrl+P and Ctrl+N
  // move it by one row or one page and are consumed, any other key is left alone. The position marker of a long list
  // stays on its track, at the top for the first row and at the bottom for the last; a list that fits has none.
  property("helpers: list keys and the list position marker stay inside the list", 25, (r, log) => {
    const length = r.int(0, 60), index = r.int(0, Math.max(0, length - 1)), page = r.pick([8, 1, 25]), moves: number[] = []
    let prevented = 0
    const key = (name: string, mods: { ctrl?: boolean; meta?: boolean } = {}) => ({ name, ctrl: !!mods.ctrl, meta: !!mods.meta, option: false, shift: false, preventDefault() { prevented++ } }) as unknown as KeyEvent
    const [label, event, step] = r.pick<[string, KeyEvent, number]>([["up", key("up"), -1], ["down", key("down"), 1], ["pageup", key("pageup"), -page], ["pagedown", key("pagedown"), page],
      ["ctrl+p", key("p", { ctrl: true }), -1], ["ctrl+n", key("n", { ctrl: true }), 1], ["x", key("x"), 0], ["meta+up", key("up", { meta: true }), 0], ["return", key("return"), 0]])
    log(`listKeys(${label}, row ${index} of ${length}, page ${page})`)
    const handled = listKeys(event, index, length, i => { moves.push(i) }, page)
    if (step) check(handled && prevented === 1 && moves.length === 1 && moves[0] === Math.max(0, Math.min(length - 1, index + step)), `the key moved the selection to ${show(moves)} (consumed: ${handled})`)
    else check(!handled && !prevented && !moves.length, "a key that does not move the selection was consumed")
    const total = r.int(0, 400), shown = r.int(1, 50), track = r.int(0, 50), start = r.pick([0, total - shown, r.int(-5, total + 5)])
    log(`scrollThumb(row ${start}, ${shown} of ${total} shown, track of ${track})`)
    const thumb = scrollThumb({ start, shown, total }, track)
    if (total <= shown || track < 3) check(thumb === undefined, `a list that fits, or a track too short for one, got the marker ${show(thumb)}`)
    else check(!!thumb && Number.isInteger(thumb.top) && Number.isInteger(thumb.size) && thumb.size >= 1 && thumb.size < track && thumb.top >= 0 && thumb.top + thumb.size <= track
      && (start > 0 || thumb.top === 0) && (start < total - shown || thumb.top + thumb.size === track), `the marker is ${show(thumb)}`)
    check(scrollThumb(undefined, track) === undefined, "no list position gave a marker")
  })

  // Property: wrap gives at most maxLines lines, none wider than the width, and loses no text unless it ends with a
  // "…" line. unmark keeps plain lines as they are, removes emphasis, link and heading marks, and keeps fenced code
  // as written. previewLines gives at most maxLines lines within the width and never ends with an empty one.
  // All for widths of at least 2 and at least one line.
  property("helpers: preview text is wrapped within its width and its number of lines", 25, (r, log) => {
    const width = r.pick([2, 3, 8, 20, 45, r.int(2, 120)]), maxLines = r.pick([1, 2, 5, 8, r.int(1, 40)])
    const word = () => r.pick([...WORDS, "日本語", "\u{1F680}", "e\u0301", "x".repeat(r.int(1, 70)), "a\tb", "(parenthesis)", "half-width"])
    // gate: words one space apart
    const para = () => Array.from({ length: r.int(1, 14) }, word).join(" ")
    let value = r.pick(["", "\n\n\n"]) + para()
    for (let i = 0, n = r.int(0, 5); i < n; i++) value += r.pick(["\n", "\n\n", "\n\n\n\n\n"]) + para()
    log(`wrap(${show(value, 400)}, ${width}, ${maxLines})`)
    const full = wrap(value, width, 1_000_000), cut = wrap(value, width, maxLines)
    check(full.every(l => Bun.stringWidth(l) <= width), () => `a wrapped line is wider than ${width}: ${show(full.find(l => Bun.stringWidth(l) > width))}`)
    check(full.join("").replace(/\s/g, "") === value.replace(/\s/g, ""), "wrapping lost or changed text")
    checkSame(cut, full.length <= maxLines ? full : [...full.slice(0, maxLines - 1), "…"], "the wrapped text cut to its number of lines")

    const plain = Array.from({ length: r.int(1, 5) }, () => Array.from({ length: r.int(1, 8) }, () => r.pick(WORDS)).join(" "))
    const code = Array.from({ length: r.int(0, 4) }, () => `  ${text(r)}`.replace(/[\n\r]/g, " ").replace(/`{3,}|~{3,}/g, "x"))
    const fence = r.pick(["```", "~~~", "````", "```ts"]), doc = [...plain, fence, ...code, fence.replace(/[a-z]+$/, ""), ...plain].join("\n")
    log(`unmark(${show(doc, 400)})`)
    checkSame(unmark(doc), [...plain.map(t => ({ text: t, code: false })), ...code.map(t => ({ text: t, code: true })), ...plain.map(t => ({ text: t, code: false }))], "plain lines and fenced code without the fence")
    const phrase = `${r.pick(WORDS)} ${r.pick(WORDS)}`
    const marked: Array<[string, string]> = [[`**${phrase}**`, phrase], [`*${phrase}*`, phrase], [`_${phrase}_`, phrase], [`~~${phrase}~~`, phrase], [`\`${phrase}\``, phrase],
      [`[${phrase}](https://example.com/x)`, phrase], [`## ${phrase}`, phrase], [`* ${phrase}`, `- ${phrase}`], [`__init__ and ${phrase}`, `__init__ and ${phrase}`]]
    for (const [source, said] of marked) checkSame(unmark(source), [{ text: said, code: false }], `what ${show(source)} says`)

    const md = r.shuffle([doc, value, `# ${para()}`, `- ${para()}`, "", "", `**${para()}** and \`${r.pick(WORDS)}\``, "```", `\t${para()}`]).join("\n")
    log(`previewLines(${show(md, 400)}, ${width}, ${maxLines})`)
    const lines = previewLines(md, width, maxLines)
    check(lines.length <= maxLines && lines.every(l => typeof l.text === "string" && typeof l.code === "boolean"), `the preview has ${lines.length} lines for at most ${maxLines}`)
    check(lines.every(l => Bun.stringWidth(l.text) <= width), () => `a preview line is wider than ${width}: ${show(lines.find(l => Bun.stringWidth(l.text) > width))}`)
    check(!lines.length || !!lines[lines.length - 1]!.text.trim(), "the preview ends with an empty line")
  })

  test("wrap returns for any width", () => {
    // With a negative width the rest of a line, even an empty one, always counts as too wide, so the loop never ends
    // and memory grows until the process dies. The width measure is counted here so that this test fails instead
    // (wrap looks Bun.stringWidth up on every call, which is what lets the counter stop it).
    const real = Bun.stringWidth
    let calls = 0, gaveUp = false
    ;(Bun as any).stringWidth = (...args: unknown[]) => { if (++calls > 100_000) { gaveUp = true; throw new Error("still measuring after 100,000 calls") } return (real as (...a: unknown[]) => number)(...args) }
    try { try { wrap("a b", -1, 5) } catch { /* the guard above, or nothing */ } } finally { (Bun as any).stringWidth = real }
    expect(gaveUp).toBe(false)
  })

  test("wrap marks what it leaves out", () => {
    // empty lines count towards the limit before they are dropped, so text after a run of them is cut without the "…"
    expect([wrap("line1\n\n\n\n\n\n\nline2", 40, 5), wrap("\n\n\n\n\n\nhello", 40, 3)])
      .toEqual([["line1", "", "line2"], ["hello"]])   // gives [["line1", ""], []]: the second prompt has no preview at all
  })

  // Property: an approval answer sent to Codex grants only what was chosen: only "accept" and "acceptForSession"
  // approve, only the second for the whole session, and any other answer grants nothing. A time that Antigravity
  // wrote as seconds, milliseconds, microseconds or text is one instant, and anything else gives a plain number.
  property("helpers: approval replies grant only what was chosen, and foreign times agree", 25, (r, log) => {
    const t = 1_600_000_000_000 + r.int(0, 400_000_000_000), micros = String(r.int(0, 999)).padStart(3, "0"), iso = new Date(t).toISOString()
    const written = `${iso.slice(0, 10)} ${iso.slice(11, 23)}${micros}+00:00`
    log(`antigravityTime(${t}, also as ${show(written)})`)
    checkSame([Math.floor(t / 1000), t, t * 1000 + Number(micros), written, String(t)].map(antigravityTime), [Math.floor(t / 1000) * 1000, t, t, t, t], "one instant in the forms Antigravity has used")
    for (const odd of [undefined, null, "", "soon", NaN, 0, true, [], text(r)]) check(Number.isFinite(antigravityTime(odd)), `antigravityTime(${show(odd)}) gave ${antigravityTime(odd)}`)
  })

  // Property: a conversation exported as text starts with its title and holds every prompt and answer in full;
  // only thoughts and tool calls that have something to show can be opened.
  property("helpers: an exported conversation holds every prompt and answer", 8, (r, log) => {
    const items = Array.from({ length: r.int(0, 8) }, (_, i) => randomItem(r, `i${i}`, i, false)), title = text(r) || "Title"
    log(`toMarkdown(${show(title)}, ${show(items.map(i => i.kind))})`)
    const exported = toMarkdown(title, "meta line", items)
    check(exported.startsWith(`# ${title}\n\nmeta line\n`), `the export starts with ${show(exported.slice(0, 80))}`)
    for (const it of items) {
      if (it.kind === "user" || it.kind === "assistant") check(exported.includes(it.text), `the export lacks the text of ${it.kind} ${it.id}`)
      check(expandable(it) === (it.kind === "reasoning" || (it.kind === "tool" && !!(it.output || it.diff || it.input))), `${it.kind} ${it.id} is ${expandable(it) ? "" : "not "}expandable`)
    }
  })

  // Property: the history readers turn a session file of another program into transcript items. For files of the
  // shapes Claude Code and Codex write, with empty and unreadable lines mixed in and ids repeated on purpose,
  // reading never throws, every item is well formed, ids are unique, and prompts, answers, thoughts and tool
  // calls come out in the order of the file.
  property("helpers: history files of the known shapes read into well-formed items in file order", 8, (r, log) => {
    const stamp = () => new Date(1_790_000_000_000 + r.int(0, 1_000_000_000)).toISOString()
    const say = () => r.pick([text(r, { nul: true }), `${text(r)}\n${text(r)}`, "", "  ", "<system-reminder>injected</system-reminder>", "plain words"])
    // lines that are JSON but not a record: numbers, lists, text and null
    const noise = () => r.pick(["", "not json {", "5", "[]", "\"text\"", "true", "null", "{}", "{\"type\":\"summary\",\"summary\":\"x\"}"])
    type Read = [kind: string, text: string]
    const read = (items: Item[]): Read[] => items.map(i => (i.kind === "tool" ? ["tool", ""] : [i.kind, i.text]))
    const verify = (what: string, lines: string[], parse: (file: string) => Item[], want: Read[]) => {
      for (const l of lines) log(`${what} line: ${l.length > 300 ? `${l.slice(0, 300)}...` : l}`)
      const items = parse(lines.join("\n")), problems = itemProblems(items)
      check(!problems.length, () => problems.join("; "))
      check(uniqueIds(items), () => `ids repeat: ${show(items.map(i => i.id), 400)}`)
      checkSame(read(items), want, `what was read from the ${what} file`)
    }

    {
      const lines: string[] = [], want: Read[] = [], seen = new Set<string>(), tools = new Set<string>()
      let made = 0
      for (let i = 0, n = r.int(0, 25); i < n; i++) {
        if (r.chance(0.15)) { lines.push(r.chance(0.3) ? "{\"type\":\"api-request\",\"big\":true}" : noise()); continue }
        // Claude Code writes a record again under the same uuid when a session is continued: it is shown once
        const uuid = r.chance(0.07) ? undefined : seen.size && r.chance(0.1) ? r.pick([...seen]) : `u${made++}`
        const sidechain = r.chance(0.08), counts = !sidechain && !(uuid !== undefined && seen.has(uuid))
        if (counts && uuid !== undefined) seen.add(uuid)
        const base = { uuid, timestamp: r.chance(0.9) ? stamp() : undefined, isSidechain: sidechain || undefined, cwd: "/w" }
        const kind = r.int(0, 5)
        if (kind < 2) {
          const t = say(), meta = r.chance(0.1), summary = r.chance(0.05)
          lines.push(JSON.stringify({ type: "user", ...base, isMeta: meta || undefined, isCompactSummary: summary || undefined, message: { role: "user", content: r.chance(0.5) ? t : [{ type: "text", text: t }] } }))
          if (counts && !meta && !summary && t.trim() && !isInjected(t)) want.push(["user", t])
        } else if (kind < 5) {
          const blocks = Array.from({ length: r.int(0, 4) }, () => {
            const block = r.int(0, 2), t = say()
            if (block === 0) { if (counts && t.trim()) want.push(["assistant", t]); return { type: "text", text: t } }
            if (block === 1) { if (counts && t.trim()) want.push(["reasoning", t]); return { type: "thinking", thinking: t } }
            const id = tools.size && r.chance(0.15) ? r.pick([...tools]) : `toolu_${made++}`
            if (counts && !tools.has(id)) { tools.add(id); want.push(["tool", ""]) }
            return { type: "tool_use", id, name: r.pick(["Bash", "Read", "Edit", "Write", "Grep", "Task", "mcp__db__query"]), input: { command: "ls -la", file_path: "/w/a.ts", old_string: "a", new_string: "b", content: "c", pattern: "p", description: "d", prompt: "p" } }
          })
          lines.push(JSON.stringify({ type: "assistant", ...base, message: { role: "assistant", model: "m", content: blocks } }))
        } else {
          const result = { type: "tool_result", tool_use_id: tools.size && r.chance(0.8) ? r.pick([...tools]) : "toolu_unknown", content: r.chance(0.5) ? say() : [{ type: "text", text: say() }], is_error: r.chance(0.3) }
          lines.push(JSON.stringify({ type: "user", ...base, message: { role: "user", content: [result] } }))
        }
      }
      verify("Claude Code", lines, file => parseClaudeTranscript(file, "/w"), want)
    }

    {
      // Codex has two file styles. The newer one is known by its "item_completed" records; ids there are numbered per turn and come back.
      const modern = r.chance(0.5), lines: string[] = [], want: Read[] = [], ids = ["item-1", "item-2", "item-3", "call-1", "call-2"]
      const id = () => (r.chance(0.2) ? undefined : r.pick(ids))
      const event = (payload: object) => { lines.push(JSON.stringify({ timestamp: r.chance(0.9) ? stamp() : undefined, type: "event_msg", payload })) }
      const response = (payload: object) => { lines.push(JSON.stringify({ timestamp: stamp(), type: "response_item", payload })) }
      const done = (item: object) => event({ type: "item_completed", completed_at_ms: r.chance(0.5) ? 1_790_000_000_000 + r.int(0, 1_000_000) : undefined, item })
      if (modern) { done({ type: "AgentMessage", id: "item-0", content: ["ready"] }); want.push(["assistant", "ready"]) }
      for (let i = 0, n = r.int(0, 25); i < n; i++) {
        const t = say()
        if (r.chance(0.12)) { lines.push(noise()); continue }
        if (r.chance(0.08)) { event({ type: "turn_aborted" }); want.push(["notice", "Turn interrupted"]); continue }
        if (modern) switch (r.int(0, 7)) {
          case 0: done({ type: "UserMessage", id: id(), content: [{ type: "text", text: t }] }); if (t.trim()) want.push(["user", t]); break
          case 1: done({ type: "AgentMessage", id: id(), content: r.chance(0.5) ? [{ type: "text", text: t }] : [t] }); if (t.trim()) want.push(["assistant", t]); break
          case 2: done({ type: "Reasoning", id: id(), summary_text: [t] }); if (t.trim()) want.push(["reasoning", t]); break
          case 3: done({ type: "CommandExecution", id: id(), command: r.chance(0.5) ? ["bash", "-lc", "ls -la"] : "git status", status: r.pick(["completed", "failed", "declined"]), exit_code: r.pick([0, 1, undefined]), aggregated_output: t }); want.push(["tool", ""]); break
          case 4: done({ type: "McpToolCall", id: id(), server: "db", tool: "query", arguments: { q: t }, status: r.pick(["completed", "failed"]), result: r.chance(0.7) ? { content: [{ type: "text", text: t }], isError: r.chance(0.2) } : undefined }); want.push(["tool", ""]); break
          case 5: { const search = r.chance(0.8); done({ type: "Extension", kind: search ? "web.search" : "other", id: id(), query: t, results: [{ domain: "example.com", snippet: t }] }); if (search) want.push(["tool", ""]); break }
          case 6: response({ type: "custom_tool_call", name: "apply_patch", call_id: id(), input: "*** Begin Patch\n*** End Patch" }); want.push(["tool", ""]); break
          default: response({ type: "message", role: "assistant", content: [{ type: "output_text", text: t }] })   // the newer style reads messages from its item records only
        } else switch (r.int(0, 5)) {
          case 0: event({ type: "user_message", message: t }); if (t.trim()) want.push(["user", t]); break
          case 1: response({ type: "message", role: "assistant", id: id(), content: [{ type: "output_text", text: t }] }); if (t.trim()) want.push(["assistant", t]); break
          case 2: response({ type: "message", role: "user", content: [{ type: "input_text", text: t }] }); want.push(["user as a response item", t]); break
          case 3: response({ type: "function_call", name: "shell", call_id: id(), arguments: JSON.stringify({ command: ["bash", "-lc", "ls"] }) }); want.push(["tool", ""]); break
          case 4: response({ type: r.pick(["local_shell_call", "custom_tool_call"]), name: r.pick(["apply_patch", "tool"]), call_id: id(), input: "*** Begin Patch" }); want.push(["tool", ""]); break
          default: response({ type: "function_call_output", call_id: r.pick(ids), output: r.chance(0.5) ? JSON.stringify({ output: t, metadata: { exit_code: r.int(0, 1) } }) : t })
        }
      }
      // older files hold each prompt twice, as an event and as a response item: the response items count only when there are no events
      const events = lines.some(l => l.includes("\"type\":\"user_message\""))
      const expected = want.flatMap(([kind, t]): Read[] => (kind !== "user as a response item" ? [[kind, t]] : !events && t.trim() && !isInjected(t) ? [["user", t]] : []))
      verify(modern ? "newer Codex" : "older Codex", lines, parseCodexRollout, expected)
    }
  })

  test("a history record of an unexpected shape does not stop the whole conversation from being read", () => {
    const problems: string[] = []
    const attempt = (label: string, fn: () => Item[]) => {
      try { if (!fn().some(i => i.kind === "assistant" && i.text === "hello")) problems.push(`${label}: the answer after it was not read`) }
      catch (e) { problems.push(`${label}: reading threw ${(e as Error).message.split("\n")[0]}`) }
    }
    // unreadable lines are skipped already; these lines are readable JSON, only not what the reader expects
    const answer = JSON.stringify({ type: "assistant", uuid: "good", message: { content: [{ type: "text", text: "hello" }] } })
    const claude = (content: unknown[]) => parseClaudeTranscript(`${JSON.stringify({ type: "assistant", uuid: "odd", message: { content } })}\n${answer}`, "/w")
    attempt("Claude Code, an empty content block", () => claude([null]))
    attempt("Claude Code, a text block whose text is a number", () => claude([{ type: "text", text: 5 }]))
    attempt("Claude Code, a tool call without a name", () => claude([{ type: "tool_use", id: "t1" }]))
    const done = (item: object) => JSON.stringify({ type: "event_msg", payload: { type: "item_completed", item } })
    const codex = (line: string) => parseCodexRollout(`${line}\n${done({ type: "AgentMessage", id: "good", content: ["hello"] })}`)
    attempt("Codex, a line that holds null", () => codex("null"))
    attempt("Codex, a web search whose results are not a list", () => codex(done({ type: "Extension", kind: "web.search", query: "q", results: "none" })))
    attempt("Codex, a command list that holds a number", () => codex(done({ type: "CommandExecution", id: "c", command: ["sh", "-c", 5] })))
    expect(problems).toEqual([])
  })

  // Property: messages between agents written as <roguescientist-message> blocks are read back in order, with their
  // recipient, their type ("message" when none is given) and their trimmed body; text without such blocks holds no
  // message. A blocker is read from its block, and is absent without one. The ready-made workflow patterns validate.
  property("helpers: agent messages, blockers and ready-made workflows read back as written", 4, (r, log) => {
    const safe = () => text(r, { nul: true }).replace(/<\/?roguescientist-[a-z]*>?/g, "")
    const blocks = Array.from({ length: r.int(0, 4) }, () => ({ to: r.pick(["reviewer", "impl", "a b", "é"]), type: r.chance(0.5) ? r.pick(["review", "question"]) : undefined, body: safe() }))
    const reply = `${safe()}${blocks.map(b => `<roguescientist-message to="${b.to}"${b.type ? ` type="${b.type}"` : ""}>${b.body}</roguescientist-message>${safe()}`).join("")}`
    log(`parseMessages(${show(reply, 400)})`)
    checkSame(parseMessages(reply), blocks.filter(b => b.body.trim()).map(b => ({ to: b.to, type: b.type ?? "message", body: b.body.trim() })), "the messages read back")
    check(parseMessages(safe()).length === 0 && parseBlocker(safe()) === undefined, "plain text was read as a message or a blocker")
    const why = safe()
    check(parseBlocker(`before <roguescientist-blocker>${why}</roguescientist-blocker> after`) === why.trim(), `the blocker came back as ${show(parseBlocker(`<roguescientist-blocker>${why}</roguescientist-blocker>`))}`)
    const roles = r.shuffle(SAFE_NAMES).slice(0, r.int(2, 4)), pattern = r.pick(["sequential", "parallel", "review", "independent"] as const)
    log(`patternWorkflow(${pattern}, ${show(roles)})`)
    const { config, issues } = validateConfig({ agents: Object.fromEntries(roles.map(name => [name, { runtime: "sim" }])), workflows: { made: patternWorkflow(pattern, roles) } })
    check(!issues.length && !!config.workflows.made && !configProblems(config).length, () => `the ${pattern} pattern does not validate: ${show(issues, 400)} ${configProblems(config).join("; ")}`)
    const runtime = r.pick(["claude-code", "claudecode", "openai-codex", "simulated", "sim", "codex", "acp:pi", "my-ep", "constructor", "toString", "__proto__", text(r)])
    check(providerForRuntime(runtime) === ({ "claude-code": "claude", claudecode: "claude", "openai-codex": "codex", simulated: "sim" } as Record<string, string>)[runtime] || providerForRuntime(runtime) === runtime, `providerForRuntime(${show(runtime)}) gave ${show(providerForRuntime(runtime))}`)
  })

  // Property: paths under the home directory are shown with "~" and expand back to themselves; other paths are left
  // alone. The home directory is whatever the process reports; nothing inside it is read.
  property("helpers: tildify and expandHome are inverse under the home directory", 2, (r, log) => {
    const home = homedir(), rest = Array.from({ length: r.int(1, 4) }, () => r.pick([...WORDS, "日本語", "a b", ".config"])).join("/")
    log(`tildify(home/${rest})`)
    check(tildify(home) === "~" && expandHome("~") === home, "the home directory itself is not ~")
    check(tildify(join(home, rest)) === `~/${rest}` && expandHome(`~/${rest}`) === join(home, rest), `tildify gave ${show(tildify(join(home, rest)))}`)
    for (const other of [`/somewhere/else/${rest}`, `${home}-other/${rest}`, rest, "", "~user/x"]) check(tildify(other) === other && expandHome(other) === other, `a path outside the home directory was changed: ${show(other)}`)
  })

  // Property: inside() confines a path to the working directory. Whatever mix of folders, "..", absolute paths and
  // symbolic links is given, it either refuses or returns a path at which a write really lands inside the working
  // directory. Paths that only use real folders are accepted and returned resolved.
  property("helpers: inside() only returns paths that land in the working directory", 2, (r, log, seed) => {
    const base = join(ROOT, `inside-${seed}`), work = join(base, "work"), outside = join(base, "outside")
    mkdirSync(join(work, "dir", "deep"), { recursive: true }); mkdirSync(outside, { recursive: true })
    writeFileSync(join(work, "dir", "file.txt"), "inside"); writeFileSync(join(outside, "secret.txt"), "outside")
    // the last three links point at things that do not exist (yet): a file outside, a folder outside and a file inside
    for (const [name, target] of [["link-in", join(work, "dir")], ["link-out", outside], ["file-out", join(outside, "secret.txt")], ["link-up", ".."], ["new-out", join(outside, "not-there.txt")], ["new-dir-out", "../outside/no-folder"], ["new-in", "dir/not-there.txt"]] as const) if (!existsSync(join(work, name))) symlinkSync(target, join(work, name))
    for (let i = 0; i < 40; i++) {
      const parts = Array.from({ length: r.int(1, 5) }, () => r.pick(["dir", "deep", "file.txt", "link-in", "link-out", "file-out", "link-up", "new-out", "new-dir-out", "new-in", "missing", "new.txt", "..", ".", "a b", "日本"]))
      const path = r.pick<unknown>([parts.join("/"), parts.join("/"), parts.join("/"), join(work, ...parts), join(outside, ...parts), `/${parts.join("/")}`, "", null, 5, {}])
      log(`inside(work, ${show(path)})`)
      let result: string | undefined
      try { result = inside(work, path) } catch (e) { check(e instanceof Error && !!e.message, "inside threw something that is not an error"); continue }
      check(typeof path === "string" && !!path, `inside accepted ${show(path)}`)
      const lands = landing(result)
      check(lands === work || lands.startsWith(`${work}/`), `inside returned ${show(result)}, where a write lands in ${show(lands)}`)
    }
    for (const plain of ["dir/new.txt", "dir/deep/../file.txt", "missing/deeper/new.txt", "./dir", "link-in/new.txt"]) check(inside(work, plain) === join(work, plain.replace("link-in", "dir")), `inside(${show(plain)}) gave ${show(inside(work, plain))}`)
  })

  test("inside() refuses a link to a file that does not exist yet outside the working directory", () => {
    const base = join(ROOT, "bug-inside"), work = join(base, "work"), outside = join(base, "outside")
    mkdirSync(work, { recursive: true }); mkdirSync(outside, { recursive: true })
    symlinkSync(join(outside, "not-there-yet.txt"), join(work, "notes.txt"))   // a dangling link, as a cloned repository can contain
    let result: string | undefined
    try { result = inside(work, "notes.txt") } catch { /* refusing is the right answer */ }
    // write_file would follow the link and create outside/not-there-yet.txt
    if (result !== undefined) expect(landing(result).startsWith(`${work}/`)).toBe(true)
  })
})
