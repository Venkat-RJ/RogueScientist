/**
 * Rogue Scientist: content an agent may hand over as data instead of prose. A block says what the content is (a table,
 * figures, a decision); Rogue Scientist decides how it is drawn. A block is data only: nothing in it runs, opens, approves
 * or sends anything, and text in it cannot carry terminal control codes.
 *
 * In a reply a block is a fenced code block with the language `roguescientist`, holding one JSON object:
 *
 *   ```roguescientist
 *   { "type": "table", "title": "Approaches", "columns": ["Method", "Trials"], "rows": [["Hop", 153]] }
 *   ```
 *
 * A block that does not pass the checks here is shown as the code block it is, so nothing is lost.
 * A block is also drawn while it is still being written: as much of it as has arrived and passes the same checks.
 * An agent in a conversation with a person is told about the form once, when it starts (BLOCKS_HINT, added in boot.ts).
 *
 * One block is not content but a description of where content is: a board names files under the conversation's
 * directory and says how to draw what is in them. Rogue Scientist reads those files itself and redraws as they grow
 * (src/board/feed.ts), so a board keeps moving while the agent is silent inside a long command. It is still data
 * only: a path that leaves the directory is refused here, before anything is read.
 */
import type { Item } from "./types"
import { keptFor, keptLast } from "./kept"

export type Block =
  | { type: "table"; title?: string; columns: string[]; rows: string[][] }
  | { type: "metrics"; title?: string; items: Metric[] }
  | { type: "checklist"; title?: string; items: Array<{ label: string; state: State; note?: string }> }
  | { type: "progress"; label: string; done: number; total: number }
  | { type: "decision"; title?: string; selected: string; reason?: string; alternatives: Array<{ option: string; why?: string }>; constraints: string[] }
  | { type: "artifacts"; title?: string; files: Array<{ path: string; change: "created" | "modified" | "deleted"; note?: string }> }
  | { type: "tree"; title?: string; nodes: TreeNode[] }
  | { type: "bars"; title?: string; unit?: string; items: Bar[] }
  | { type: "plot"; title?: string; x?: string; y?: string; series: Series[] }
  | Brief
  | Board

/**
 * How far a statement about the work has got. A guess is not a measurement and a measurement is not a check: the
 * agent says which each of its statements is, and the person sees it at a glance.
 */
export type FindingStatus = "hypothesis" | "observed" | "verified" | "refuted"
export const FINDING_STATUS: readonly FindingStatus[] = ["hypothesis", "observed", "verified", "refuted"]
/**
 * The brief of a piece of work: what is being solved, how it is measured, what there is to work with, which ways
 * are tried and why, which were left aside, what has been found so far, what comes next, and why the work stopped
 * when it has. It is the agent's own account, in its words, kept short; the numbers a board draws come from files.
 * A later brief replaces an earlier one, so it says how the work stands now.
 */
export interface Brief {
  type: "brief"; title?: string
  problem: string
  measure?: string
  baseline?: string
  budget?: string
  data: string[]
  approaches: Array<{ name: string; why?: string; by?: string; state: State }>
  rejected: Array<{ option: string; why?: string }>
  findings: Array<{ text: string; status: FindingStatus; evidence?: string }>
  next: string[]
  stopped?: string
  /**
   * The goal the agent set for the work, from what the person asked: what is to be reached, for how long it is
   * worked at, and the score that reaches it when there is one. Rogue Scientist keeps the agent at it (src/board/keep.ts).
   */
  goal?: { objective: string; minutes?: number; /** A time of day the person named, "HH:MM" on a 24-hour clock. */ until?: string; target?: number; /** The best result known of others: no goal, it ends nothing. */ known?: number; better?: "lower" | "higher" }
}

/**
 * How one figure is taken from a column: the latest value, the smallest, the largest, the middle one, or how many
 * rows there are. The middle one is what a measurement repeated a few times is judged by: one fast run is luck.
 */
export type Take = "last" | "min" | "max" | "median" | "count"
export const TAKES: readonly Take[] = ["last", "min", "max", "median", "count"]
/**
 * The rows a panel keeps: those whose column holds the value named for it, or one of the values of a list. A
 * benchmark that writes every size to one file is drawn at one size by {"size": 1000000}.
 */
export type Where = Record<string, string | number | Array<string | number>>
/** The most columns a `where` names, and values of one column. */
export const WHERE_MOST = { columns: 4, values: 12 }
/**
 * One panel of a board. `source` is a file, or a pattern for several, under the conversation's directory; every
 * file is one run. Rows are steps or trials in the order they were written.
 */
export type Panel =
  /** Lines over the rows: one for each column of one file, or one for each file. `best` draws the best value so far instead of every value. */
  | {
      type: "plot"; title?: string; source: string; y: string[]; x?: string; best?: "min" | "max"
      /** How the scale runs: straight, or by powers of ten, which keeps a value that falls fast and then creeps readable. */
      scale?: "linear" | "log"
      /** Between 0 and 0.99: how much of the step to step noise is taken out of each line. The values themselves stay in the picture where it can show both. */
      smooth?: number
      /** With more runs than have a colour of their own: the runs that reached the lowest or the highest value are in colour, the rest in grey. */
      goal?: "min" | "max"
      /** How the bottom runs when `x` is given: straight, or by powers of ten, for sizes from a thousand to a million. */
      xscale?: "linear" | "log"
      /** A line for each value of this column, instead of one for each file: one file of a benchmark, a line for each method. */
      by?: string
      /** Only the rows that hold these values. */
      where?: Where
      /** With `x`: the rows that share a value of x are one point, their median (or lowest, highest, latest): a measurement repeated three times is one point. */
      take?: "last" | "min" | "max" | "median"
    }
  /** A row for each file: how far it is, what it last wrote, and its best value of `metric`. The best run is marked. */
  | {
      type: "runs"; title?: string; source: string; metric: string; goal: "min" | "max"; show: string[]; /** Rows by name (they stay in place while runs write), or best first. */ order?: "name" | "best"
      /** A row for each value of this column instead of one for each file, and only the rows that hold these values. */
      by?: string; where?: Where
      /** What stands for a run: its best value, or the middle of its values, for a measurement repeated a few times. */
      take?: "best" | "median"
      /** Also each run's value over the best run's, "× 1.67": how many times slower or larger. */
      relative?: boolean
    }
  /** A few figures over every row of every file; with `by`, each figure for each value of that column. */
  | { type: "metrics"; title?: string; source: string; items: Array<{ label: string; column?: string; take: Take }>; by?: string; where?: Where }
  /**
   * A bar for each file, or for each value of the column `by` names: one value of `value` each, taken as `take` says
   * (the latest when it does not), all from zero (from a level under the lowest when they are too close to tell apart from zero). With a goal the best bar is marked, and "order":"best" ranks them.
   */
  | { type: "bars"; title?: string; source: string; value: string; by?: string; where?: Where; take?: Take; goal?: "min" | "max"; order?: "name" | "best" }
  /**
   * The one number an experiment is about, drawn the same way every time: the best so far, the baseline it has to
   * beat and the gain as figures, and under them every attempt as a dot with the best so far as a line and the
   * baseline as a level. The agent says which column, which way is better and what the baseline is; how it is
   * drawn is not its choice.
   */
  | { type: "score"; title?: string; source: string; column: string; goal: "min" | "max"; baseline?: number; x?: string; /** The column that says in words what an attempt tried. "note" when not named. */ note?: string }
  /**
   * Squares drawn to scale where they lie: a packing, as it stands now. The file holds one row for each square (the
   * columns of its centre and of its angle) and is written anew whenever the layout changes, so it is read whole.
   */
  | { type: "squares"; title?: string; source: string; x: string; y: string; angle?: string; size: number; degrees?: boolean }
  /**
   * A sweep of two settings: a cell for each pair, coloured by the best value of `value` the rows of that pair hold,
   * the value written in it, and the best cell marked. `x` names the setting across, `y` the one down.
   */
  | { type: "heatmap"; title?: string; source: string; x: string; y: string; value: string; goal: "min" | "max" }
  /** The last pictures a source names, by name: samples a model made, a confusion matrix, a figure saved by a plotting program. */
  | { type: "images"; title?: string; source: string; most?: number; pick?: "last" | "spread" }
export interface Board {
  type: "board"; title?: string; panels: Panel[]
  /** Panels that were handed over and could not be read, by the place each had in the list (from 1), and why. The others are drawn. */
  left?: Array<{ panel: number; why: string }>
}
/** The place a drawn panel had in the list its agent wrote, from 1: panels that were left out are counted. */
export function panelNumber(board: Board, index: number): number {
  const gone = new Set((board.left ?? []).map(l => l.panel))
  let n = 0
  for (let seen = -1; seen < index; ) { n++; if (!gone.has(n)) seen++ }
  return n
}

export const BLOCK_LIMITS = { text: 400, prose: 1_000, columns: 8, rows: 60, items: 40, nodes: 60, depth: 4, source: 20_000, series: 4, values: 500, trend: 60, panels: 12, path: 200, shown: 8, figures: 8 }
const TONES: Tone[] = ["text", "muted", "faint", "accent", "agent", "good", "warn", "error"]

class Bad extends Error {}
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v)
/** Text as it may be shown: no control codes, no line breaks, not longer than a cell can sensibly be. */
function text(v: unknown, what: string, required = true, most: number = BLOCK_LIMITS.text): string | undefined {
  if (v === undefined || v === null) { if (required) throw new Bad(`${what} is missing`); return undefined }
  if (typeof v !== "string" && typeof v !== "number" && typeof v !== "boolean") throw new Bad(`${what} must be text or a number`)
  // eslint-disable-next-line no-control-regex
  const clean = String(v).replace(/\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b[@-_]|[\x00-\x1f\x7f-\x9f]/g, " ").replace(/\s+/g, " ").trim()
  if (!clean && required) throw new Bad(`${what} is empty`)
  if (clean.length > most) throw new Bad(`${what} is longer than ${most} characters`)
  return clean || undefined
}
/** The goal of a brief: a sentence alone, or what is to be reached with its time and the score that reaches it. */
function briefGoal(v: unknown): NonNullable<Brief["goal"]> {
  if (typeof v === "string") return { objective: text(v, "goal")! }
  if (!isObj(v)) throw new Bad("goal must be an object")
  const minutes = v.minutes === undefined ? undefined : amount(v.minutes, "goal: minutes")
  if (minutes !== undefined && !(minutes >= 1)) throw new Bad("goal: minutes must be 1 or more")
  const until = v.until === undefined ? undefined : text(v.until, "goal: until", true, 5)
  if (until !== undefined && !/^([01]?\d|2[0-3]):[0-5]\d$/.test(until)) throw new Bad('goal: until must be a time of day on a 24-hour clock, such as "15:09"')
  return {
    objective: text(v.objective, "goal: objective")!, ...(minutes === undefined ? {} : { minutes }), ...(until === undefined ? {} : { until }),
    ...(v.target === undefined ? {} : { target: amount(v.target, "goal: target") }),
    ...(v.known === undefined ? {} : { known: amount(v.known, "goal: known") }),
    ...(v.better === undefined ? {} : { better: oneOf(v.better, ["lower", "higher"] as const, "goal: better") }),
  }
}
function list(v: unknown, what: string, max: number, min = 1): unknown[] {
  if (!Array.isArray(v)) throw new Bad(`${what} must be a list`)
  if (v.length < min) throw new Bad(`${what} is empty`)
  if (v.length > max) throw new Bad(`${what} has more than ${max} entries`)
  return v
}
function amount(v: unknown, what: string): number {
  if (typeof v !== "number" || !Number.isFinite(v) || v < 0) throw new Bad(`${what} must be a number that is not negative`)
  return v
}
/** A number that can be drawn: a real, finite one. Text that only looks like a number is not taken for one. */
function value(v: unknown, what: string): number {
  if (typeof v !== "number" || !Number.isFinite(v)) throw new Bad(`${what} must be a number`)
  return v
}
const oneOf = <T extends string>(v: unknown, all: readonly T[], what: string): T => { if (typeof v !== "string" || !all.includes(v as T)) throw new Bad(`${what} must be one of ${all.join(", ")}`); return v as T }

function nodes(v: unknown, what: string, depth: number, count: { n: number }): TreeNode[] {
  if (depth > BLOCK_LIMITS.depth) throw new Bad(`${what} is nested deeper than ${BLOCK_LIMITS.depth} levels`)
  return list(v, what, BLOCK_LIMITS.nodes).map((raw, i) => {
    if (!isObj(raw)) throw new Bad(`${what} ${i + 1} must be an object`)
    if (++count.n > BLOCK_LIMITS.nodes) throw new Bad(`the tree has more than ${BLOCK_LIMITS.nodes} nodes`)
    return {
      key: `${depth}.${count.n}`, name: text(raw.name, `${what} ${i + 1}: name`)!, state: raw.state === undefined ? undefined : oneOf(raw.state, STATES, `${what} ${i + 1}: state`),
      detail: text(raw.detail, "detail", false), note: text(raw.note, "note", false), right: text(raw.right, "right", false),
      children: raw.children === undefined ? undefined : nodes(raw.children, `${what} ${i + 1}: children`, depth + 1, count),
    }
  })
}

/**
 * Why a board may not read from this place, or undefined when it may. A source is a path under the conversation's
 * directory, written with forward slashes; `*` and `?` stand for part of one name. It cannot climb out with `..`,
 * start at the root or at a home directory, or search every directory below with `**`. That it also does not leave
 * through a link is checked when the files are opened.
 */
export function sourceProblem(source: string): string | undefined {
  if (source.length > BLOCK_LIMITS.path) return `is longer than ${BLOCK_LIMITS.path} characters`
  if (/^[/~]/.test(source) || /^[A-Za-z]:/.test(source)) return "must be a path under the conversation's directory, not one from the root or a home directory"
  if (source.includes("\\")) return "must be written with forward slashes"
  const parts = source.split("/")
  if (parts.some(p => p === "..")) return "must stay under the conversation's directory"
  if (parts.some(p => p.includes("**"))) return "may use * within one name, not ** across directories"
  if (parts.some(p => !p || p === ".")) return "has an empty part"
  if (/[{}\[\]!]/.test(source)) return "may use only * and ? as wildcards"
  return undefined
}
function source(v: unknown, what: string): string {
  // "./runs/a.csv" is the same place as "runs/a.csv"
  const s = text(v, `${what}: source`)!.replace(/^(?:\.\/)+/, "")
  const problem = sourceProblem(s)
  if (problem) throw new Bad(`${what}: source ${problem}`)
  return s
}
/** The most pictures one images panel shows, and how many when it does not say. */
export const IMAGES_MOST = 12, IMAGES_SHOWN = 6
/** A value a `where` names: text, or a number that can be written in a file. */
function cellValue(v: unknown, what: string): string | number {
  if (typeof v === "number") return value(v, what)
  return text(v, what)!
}
/** Which rows a panel keeps, as the board wrote it: {"size": 1000000} or {"method": ["loop", "numpy"]}. */
function rowsWhere(v: unknown, what: string): Where | undefined {
  if (v === undefined) return undefined
  if (!isObj(v)) throw new Bad(`${what}: where must be an object of columns and the values to keep, such as {"size": 1000000}`)
  const entries = Object.entries(v)
  if (!entries.length) throw new Bad(`${what}: where is empty`)
  if (entries.length > WHERE_MOST.columns) throw new Bad(`${what}: where names more than ${WHERE_MOST.columns} columns`)
  return Object.fromEntries(entries.map(([c, raw]) => {
    const column = text(c, `${what}: where: a column`)!
    return [column, Array.isArray(raw) ? list(raw, `${what}: where: ${column}`, WHERE_MOST.values).map((x, k) => cellValue(x, `${what}: where: ${column} ${k + 1}`)) : cellValue(raw, `${what}: where: ${column}`)]
  }))
}
const yesNo = (v: unknown, what: string): true | undefined => { if (v === undefined || v === false) return undefined; if (v !== true) throw new Bad(`${what} must be true or false`); return true }
function panel(raw: unknown, i: number): Panel {
  const what = `panel ${i + 1}`
  if (!isObj(raw)) throw new Bad(`${what} must be an object`)
  const title = text(raw.title, `${what}: title`, false)
  const by = text(raw.by, `${what}: by`, false), where = rowsWhere(raw.where, what)
  switch (raw.type) {
    case "plot": {
      // one column may be given as it is, several as a list
      const y = (Array.isArray(raw.y) ? list(raw.y, `${what}: y`, BLOCK_LIMITS.series) : [raw.y]).map((c, k) => text(c, `${what}: y ${k + 1}`)!)
      const smooth = raw.smooth
      if (smooth !== undefined && (typeof smooth !== "number" || !(smooth >= 0 && smooth <= 0.99))) throw new Bad(`${what}: smooth must be a number from 0 to 0.99`)
      const x = text(raw.x, `${what}: x`, false), xscale = raw.xscale === undefined ? undefined : oneOf(raw.xscale, ["linear", "log"] as const, `${what}: xscale`)
      // without a column along the bottom it runs by row, and rows are not counted by powers of ten
      if (xscale === "log" && !x) throw new Bad(`${what}: xscale "log" needs x, the column written along the bottom`)
      const take = raw.take === undefined ? undefined : oneOf(raw.take, ["last", "min", "max", "median"] as const, `${what}: take`)
      // the points are the rows that share a value of x; a best so far is of every attempt in the order made
      if (take && !x) throw new Bad(`${what}: take needs x: the rows that share a value of x are one point`)
      if (take && raw.best !== undefined) throw new Bad(`${what}: take and best do not go together: best draws every attempt`)
      return {
        type: "plot", title, source: source(raw.source, what), y, x,
        best: raw.best === undefined ? undefined : oneOf(raw.best, ["min", "max"] as const, `${what}: best`),
        scale: raw.scale === undefined ? undefined : oneOf(raw.scale, ["linear", "log"] as const, `${what}: scale`),
        smooth: smooth || undefined,
        goal: raw.goal === undefined ? undefined : oneOf(raw.goal, ["min", "max"] as const, `${what}: goal`),
        xscale, by, where, take,
      }
    }
    case "runs":
      return {
        type: "runs", title, source: source(raw.source, what), metric: text(raw.metric, `${what}: metric`)!, goal: oneOf(raw.goal, ["min", "max"] as const, `${what}: goal`),
        show: raw.show === undefined ? [] : list(raw.show, `${what}: show`, BLOCK_LIMITS.shown, 0).map((c, k) => text(c, `${what}: show ${k + 1}`)!),
        order: raw.order === undefined ? undefined : oneOf(raw.order, ["name", "best"] as const, `${what}: order`),
        by, where, take: raw.take === undefined ? undefined : oneOf(raw.take, ["best", "median"] as const, `${what}: take`), relative: yesNo(raw.relative, `${what}: relative`),
      }
    case "bars": {
      const goal = raw.goal === undefined ? undefined : oneOf(raw.goal, ["min", "max"] as const, `${what}: goal`), order = raw.order === undefined ? undefined : oneOf(raw.order, ["name", "best"] as const, `${what}: order`)
      if (order === "best" && !goal) throw new Bad(`${what}: order "best" needs a goal, min or max, to rank the bars by`)
      return { type: "bars", title, source: source(raw.source, what), value: text(raw.value, `${what}: value`)!, by, where, take: raw.take === undefined ? undefined : oneOf(raw.take, TAKES, `${what}: take`), goal, order }
    }
    case "score": {
      const baseline = raw.baseline
      if (baseline !== undefined && (typeof baseline !== "number" || !Number.isFinite(baseline))) throw new Bad(`${what}: baseline must be a number`)
      return { type: "score", title, source: source(raw.source, what), column: text(raw.column ?? "score", `${what}: column`)!, goal: oneOf(raw.goal, ["min", "max"] as const, `${what}: goal`), baseline, x: text(raw.x, `${what}: x`, false), note: text(raw.note, `${what}: note`, false) }
    }
    case "squares": {
      const size = raw.size ?? 1
      if (typeof size !== "number" || !(size > 0) || !Number.isFinite(size)) throw new Bad(`${what}: size must be a number above 0`)
      if (raw.degrees !== undefined && typeof raw.degrees !== "boolean") throw new Bad(`${what}: degrees must be true or false`)
      return { type: "squares", title, source: source(raw.source, what), x: text(raw.x ?? "x", `${what}: x`)!, y: text(raw.y ?? "y", `${what}: y`)!, angle: text(raw.angle, `${what}: angle`, false), size, degrees: raw.degrees === true ? true : undefined }
    }
    case "heatmap":
      return { type: "heatmap", title, source: source(raw.source, what), x: text(raw.x, `${what}: x`)!, y: text(raw.y, `${what}: y`)!, value: text(raw.value, `${what}: value`)!, goal: oneOf(raw.goal, ["min", "max"] as const, `${what}: goal`) }
    case "images": {
      const most = raw.most
      if (most !== undefined && (typeof most !== "number" || !Number.isInteger(most) || most < 1 || most > IMAGES_MOST)) throw new Bad(`${what}: most must be a whole number from 1 to ${IMAGES_MOST}`)
      return { type: "images", title, source: source(raw.source, what), most, pick: raw.pick === undefined ? undefined : oneOf(raw.pick, ["last", "spread"] as const, `${what}: pick`) }
    }
    case "metrics":
      return { type: "metrics", title, source: source(raw.source, what), items: list(raw.items, `${what}: items`, BLOCK_LIMITS.figures).map((it, k) => {
        if (!isObj(it)) throw new Bad(`${what}: item ${k + 1} must be an object`)
        const take = oneOf(it.take ?? "last", TAKES, `${what}: item ${k + 1}: take`), column = text(it.column, `${what}: item ${k + 1}: column`, false)
        if (take !== "count" && !column) throw new Bad(`${what}: item ${k + 1} needs a column to take the ${take} value of`)
        return { label: text(it.label, `${what}: item ${k + 1}: label`)!, column, take }
      }), by, where }
    default:
      throw new Bad(typeof raw.type === "string" ? `${what}: "${raw.type.slice(0, 40)}" is not a kind of panel` : `${what} does not say what type it is`)
  }
}

function check(o: Record<string, unknown>): Block {
  const title = text(o.title, "title", false)
  switch (o.type) {
    case "table": {
      // a column may have no heading: the first column of a comparison often is the name of each row
      const columns = list(o.columns, "columns", BLOCK_LIMITS.columns).map((c, i) => text(c, `column ${i + 1}`, false) ?? "")
      const rows = list(o.rows, "rows", BLOCK_LIMITS.rows).map((r, i) => {
        const cells = list(r, `row ${i + 1}`, BLOCK_LIMITS.columns)
        if (cells.length !== columns.length) throw new Bad(`row ${i + 1} has ${cells.length} cells for ${columns.length} columns`)
        return cells.map((c, k) => text(c, `row ${i + 1}, cell ${k + 1}`, false) ?? "")
      })
      return { type: "table", title, columns, rows }
    }
    case "metrics":
      return { type: "metrics", title, items: list(o.items, "items", BLOCK_LIMITS.items).map((raw, i) => {
        if (!isObj(raw)) throw new Bad(`item ${i + 1} must be an object`)
        return {
          value: text(raw.value, `item ${i + 1}: value`)!, label: text(raw.label, `item ${i + 1}: label`)!, tone: raw.tone === undefined ? undefined : oneOf(raw.tone, TONES, `item ${i + 1}: tone`),
          trend: raw.trend === undefined ? undefined : list(raw.trend, `item ${i + 1}: trend`, BLOCK_LIMITS.trend, 2).map((v, k) => value(v, `item ${i + 1}: trend ${k + 1}`)),
        }
      }) }
    case "checklist":
      return { type: "checklist", title, items: list(o.items, "items", BLOCK_LIMITS.items).map((raw, i) => {
        if (!isObj(raw)) throw new Bad(`item ${i + 1} must be an object`)
        return { label: text(raw.label, `item ${i + 1}: label`)!, state: oneOf(raw.state ?? "queued", STATES, `item ${i + 1}: state`), note: text(raw.note, "note", false) }
      }) }
    case "progress": {
      const done = amount(o.done, "done"), total = amount(o.total, "total")
      if (!(total > 0)) throw new Bad("total must be more than 0")
      if (done > total) throw new Bad("done is more than total")
      return { type: "progress", label: text(o.label, "label")!, done, total }
    }
    case "decision":
      return {
        type: "decision", title, selected: text(o.selected, "selected")!, reason: text(o.reason, "reason", false),
        alternatives: o.alternatives === undefined ? [] : list(o.alternatives, "alternatives", BLOCK_LIMITS.items, 0).map((raw, i) => (isObj(raw)
          ? { option: text(raw.option, `alternative ${i + 1}: option`)!, why: text(raw.why, "why", false) } : { option: text(raw, `alternative ${i + 1}`)! })),
        constraints: o.constraints === undefined ? [] : list(o.constraints, "constraints", BLOCK_LIMITS.items, 0).map((c, i) => text(c, `constraint ${i + 1}`)!),
      }
    case "artifacts":
      return { type: "artifacts", title, files: list(o.files, "files", BLOCK_LIMITS.items).map((raw, i) => {
        if (!isObj(raw)) throw new Bad(`file ${i + 1} must be an object`)
        return { path: text(raw.path, `file ${i + 1}: path`)!, change: oneOf(raw.change ?? "modified", ["created", "modified", "deleted"] as const, `file ${i + 1}: change`), note: text(raw.note, "note", false) }
      }) }
    case "tree":
      return { type: "tree", title, nodes: nodes(o.nodes, "node", 1, { n: 0 }) }
    case "bars":
      return { type: "bars", title, unit: text(o.unit, "unit", false), items: list(o.items, "items", BLOCK_LIMITS.items).map((raw, i) => {
        if (!isObj(raw)) throw new Bad(`item ${i + 1} must be an object`)
        // bars are measured from zero, so a value below zero has no bar to be
        return { label: text(raw.label, `item ${i + 1}: label`)!, value: amount(raw.value, `item ${i + 1}: value`) }
      }) }
    case "plot":
      return { type: "plot", title, x: text(o.x, "x", false), y: text(o.y, "y", false), series: list(o.series, "series", BLOCK_LIMITS.series).map((raw, i) => {
        if (!isObj(raw)) throw new Bad(`series ${i + 1} must be an object`)
        return { name: text(raw.name, `series ${i + 1}: name`, false) ?? "", values: list(raw.values, `series ${i + 1}: values`, BLOCK_LIMITS.values, 2).map((v, k) => value(v, `series ${i + 1}: value ${k + 1}`)) }
      }) }
    case "brief": {
      const many = (v: unknown, what: string) => (v === undefined ? [] : list(v, what, BLOCK_LIMITS.items, 0))
      return {
        // the rows of a brief are sentences, often the person's own: a task said in 470 characters was refused as a
        // problem of more than 400, and the Board stayed without a brief (a live run, 2026-12-14)
        type: "brief", title, problem: text(o.problem, "problem", true, BLOCK_LIMITS.prose)!, measure: text(o.measure, "measure", false, BLOCK_LIMITS.prose), baseline: text(o.baseline, "baseline", false, BLOCK_LIMITS.prose),
        budget: text(o.budget, "budget", false), stopped: text(o.stopped, "stopped", false),
        data: many(o.data, "data").map((d, i) => text(d, `data ${i + 1}`)!),
        approaches: many(o.approaches, "approaches").map((raw, i) => (isObj(raw)
          ? { name: text(raw.name, `approach ${i + 1}: name`)!, why: text(raw.why, "why", false), by: text(raw.by, "by", false), state: oneOf(raw.state ?? "queued", STATES, `approach ${i + 1}: state`) }
          : { name: text(raw, `approach ${i + 1}`)!, state: "queued" as State })),
        rejected: many(o.rejected, "rejected").map((raw, i) => (isObj(raw) ? { option: text(raw.option, `rejected ${i + 1}: option`)!, why: text(raw.why, "why", false) } : { option: text(raw, `rejected ${i + 1}`)! })),
        findings: many(o.findings, "findings").map((raw, i) => {
          if (!isObj(raw)) throw new Bad(`finding ${i + 1} must be an object`)
          return { text: text(raw.text, `finding ${i + 1}: text`)!, status: oneOf(raw.status ?? "hypothesis", FINDING_STATUS, `finding ${i + 1}: status`), evidence: text(raw.evidence, "evidence", false) }
        }),
        next: many(o.next, "next").map((n, i) => text(n, `next ${i + 1}`)!),
        ...(o.goal === undefined ? {} : { goal: briefGoal(o.goal) }),
      }
    }
    case "board":
    {
      // one panel that cannot be read does not cost the others: they are drawn, and the one left out is named with its reason
      const panels: Panel[] = [], left: NonNullable<Board["left"]> = []
      list(o.panels, "panels", BLOCK_LIMITS.panels).forEach((raw, i) => {
        try { panels.push(panel(raw, i)) } catch (err) { if (!(err instanceof Bad)) throw err; left.push({ panel: i + 1, why: err.message }) }
      })
      if (!panels.length) throw new Bad(left[0]!.why)
      return { type: "board", title, panels, ...(left.length ? { left } : {}) }
    }
    default:
      throw new Bad(typeof o.type === "string" ? `"${o.type.slice(0, 40)}" is not a kind of block` : "the block does not say what type it is")
  }
}

/** Read one block. Anything that is not exactly a block is refused with the reason, and is then shown as it was written. */
export function parseBlock(source: string): { block: Block } | { error: string } {
  if (source.length > BLOCK_LIMITS.source) return { error: `the block is longer than ${BLOCK_LIMITS.source} characters` }
  let raw: unknown
  try { raw = JSON.parse(source) } catch { return { error: "the block is not valid JSON" } }
  if (!isObj(raw)) return { error: "the block must be one JSON object" }
  try { return { block: check(raw) } } catch (err) { if (err instanceof Bad) return { error: err.message }; throw err }
}

/**
 * A block that is still being written, completed in every way it could be read so far: the text up to a value
 * that has fully arrived, with what is open closed. Latest first, so the first one that passes the checks is the
 * most of the block that can be shown. Nothing is guessed: a value that is only half there is left out.
 */
export function partialJson(source: string, max = 8): string[] {
  const stack: Array<{ close: "}" | "]"; want: "key" | "colon" | "value" | "next" }> = []
  const cuts: Array<[number, string]> = []
  const done = (end: number) => { const top = stack[stack.length - 1]; if (top) top.want = "next"; cuts.push([end, stack.map(f => f.close).reverse().join("")]) }
  let i = 0
  scan: while (i < source.length) {
    const ch = source[i]!, top = stack[stack.length - 1]
    if (ch === '"') {
      let j = i + 1
      for (;;) { if (j >= source.length) break scan; if (source[j] === "\\") j += 2; else if (source[j] === '"') break; else j++ }
      i = j + 1
      if (top?.close === "}" && top.want === "key") top.want = "colon"; else done(i)
    } else if (ch === "{" || ch === "[") { stack.push({ close: ch === "{" ? "}" : "]", want: ch === "{" ? "key" : "value" }); i++ }
    else if (ch === "}" || ch === "]") { if (stack.pop()?.close !== ch) break; i++; done(i); if (!stack.length) break }
    else if (ch === ":") { if (top) top.want = "value"; i++ }
    else if (ch === ",") { if (top) top.want = top.close === "}" ? "key" : "value"; i++ }
    else if (ch === " " || ch === "\n" || ch === "\r" || ch === "\t") i++
    else {
      const m = /^(?:-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null)/.exec(source.slice(i, i + 40))
      // a number at the very end may have more digits to come
      if (!m || i + m[0].length >= source.length) break
      i += m[0].length; done(i)
    }
  }
  return cuts.slice(-max).reverse().map(([at, close]) => source.slice(0, at) + close)
}
/** As much of a block that is still arriving as already passes the checks. Undefined until there is that much. */
export function parsePartial(source: string): Block | undefined {
  if (source.length > BLOCK_LIMITS.source) return undefined
  for (const candidate of partialJson(source)) { const p = parseBlock(candidate); if ("block" in p) return p.block }
  return undefined
}

export type Part = { kind: "text"; text: string } | { kind: "block"; block: Block } | { kind: "arriving"; block?: Block } | { kind: "refused"; reason: string; /** The type the block named, when what was written was data for a block and not words: it is then not shown as text. */ what?: string }
/** From how many characters data that is not drawn is no longer shown as written: a short piece is read at a glance, a long one is rows of noise. */
const DATA_SHOWN = 200
/**
 * What a fence's content was meant as, when it is data for a block that is not drawn and is not to stand in the
 * reply as written: the type it names, or "block" where none can be read. Data of a kind of block that exists and
 * failed a check, and any long data (broken or of a kind that does not exist), is not shown. A short piece of a
 * kind that does not exist stays as written: what the agent tried to draw is then read whole.
 */
const meantAs = (raw: string, error: string): string | undefined => {
  if (!raw.trimStart().startsWith("{")) return undefined
  const named = /"type"\s*:\s*"([a-z][a-z-]{1,20})"/.exec(raw)?.[1]
  const unknown = /is not a kind of block$/.test(error)
  return unknown && raw.length <= DATA_SHOWN ? undefined : !unknown && named ? named : raw.length > DATA_SHOWN || named ? (unknown ? "block" : named ?? "block") : undefined
}
/**
 * A reply as stretches of Markdown and the blocks between them. Only a fence that is closed and passes the checks
 * becomes a block; everything else, a fence still being written included, stays Markdown exactly as it was. A
 * block that fails the checks stays the code it is, followed by the reason, so the reader is not left guessing
 * why there is JSON in the reply.
 */
export function splitBlocks(content: string, streaming = false): Part[] {
  if (streaming) return splitArriving(content)
  if (!content.includes("```roguescientist")) return [{ kind: "text", text: content }]
  const parts: Part[] = []
  const fence = /(^|\n)```roguescientist[ \t]*\n([\s\S]*?)\n```[ \t]*(?=\n|$)/g
  let at = 0
  for (const m of content.matchAll(fence)) {
    const parsed = parseBlock(m[2]!)
    const start = m.index! + m[1]!.length, end = m.index! + m[0].length
    // Data for a block that did not pass its checks is not words for a person: thirty rows of it stood in a reply
    // (a brief whose problem was too long, a live run, 2026-12-12). One row says what it was and why it is not
    // drawn. A fence that holds words, or a short piece of a kind of block that does not exist, stays the text it always was.
    const what = "error" in parsed ? meantAs(m[2]!, parsed.error) : undefined
    const before = content.slice(at, "error" in parsed && !what ? end : start)
    if (before.trim()) parts.push({ kind: "text", text: (parts.length ? before.replace(/^\n+/, "") : before).replace(/\s+$/, "") })
    parts.push("error" in parsed ? { kind: "refused", reason: parsed.error, ...(what ? { what } : {}) } : { kind: "block", block: parsed.block })
    at = end
  }
  const rest = content.slice(at)
  if (rest.trim() || !parts.length) parts.push({ kind: "text", text: parts.length ? rest.replace(/^\n+/, "") : rest })
  return parts
}

/**
 * A reply that is still arriving. What is complete is read as above; a block whose fence is open at the end is
 * shown as far as it has come, and grows as the rest arrives. A fence that has only just begun is held back for the
 * moment it takes to see what it is, so its first characters do not flash by as text.
 */
function splitArriving(content: string): Part[] {
  const open = /(^|\n)```roguescientist[ \t]*\n((?:(?!\n```)[\s\S])*)$/.exec(content)
  let begun = open ? undefined : /(^|\n)`{1,3}(?:d(?:e(?:x(?:t(?:e(?:r)?)?)?)?)?)?[ \t]*$/.exec(content)
  // backticks at the end of a code block that is open are its closing fence, not the beginning of a block
  if (begun && (content.slice(0, begun.index).match(/(^|\n)```/g)?.length ?? 0) % 2 === 1) begun = null
  const at = open ?? begun
  if (!at) return splitBlocks(content)
  const head = content.slice(0, at.index + at[1]!.length)
  const parts = head.trim() ? splitBlocks(head.replace(/\s+$/, "")) : []
  // the last line of what has arrived may be the closing fence, half written
  const body = open ? open[2]!.replace(/\n`{0,2}$/, "") : ""
  parts.push({ kind: "arriving", block: body.trim() ? parsePartial(body) : undefined })
  return parts
}

/**
 * What an agent is told about this form, once, when a conversation with a person starts. It is an offer, not a
 * rule: Markdown is always right, and the last sentence is there because a chart invites made-up figures.
 */
const HINT_LINES = [
  "Rogue Scientist can draw some content as components instead of text. When a table, a chart, a checklist, a decision or a list of files says something better than prose, you may put it in a fenced code block whose language is roguescientist, holding one JSON object. The forms are:",
  '{"type":"table","title":"...","columns":["...","..."],"rows":[["...",1]]}',
  '{"type":"bars","title":"...","unit":"s","items":[{"label":"...","value":1}]} (a bar for each value, measured from zero)',
  '{"type":"plot","title":"...","x":"...","y":"...","series":[{"name":"...","values":[1,2,3]}]} (lines, up to 4)',
  '{"type":"metrics","title":"...","items":[{"value":"...","label":"...","trend":[1,2,3]}]}',
  '{"type":"checklist","title":"...","items":[{"label":"...","state":"done|running|queued|blocked|failed","note":"..."}]}',
  '{"type":"progress","label":"...","done":3,"total":9}',
  '{"type":"decision","title":"...","selected":"...","reason":"...","alternatives":[{"option":"...","why":"..."}],"constraints":["..."]}',
  '{"type":"artifacts","title":"...","files":[{"path":"...","change":"created|modified|deleted","note":"..."}]}',
  '{"type":"board","title":"...","panels":[{"type":"score","title":"...","source":"trials.jsonl","column":"score","goal":"min|max","baseline":1.5,"x":"time","note":"note"},{"type":"squares","title":"...","source":"best-layout.csv","x":"x","y":"y","angle":"angle","size":1},{"type":"heatmap","title":"...","source":"sweep/*.jsonl","x":"lr","y":"batch","value":"val_loss","goal":"min|max"},{"type":"images","title":"...","source":"samples/*.png","most":6,"pick":"last|spread"},{"type":"metrics","source":"runs/*/log.jsonl","items":[{"label":"...","column":"loss","take":"min|max|last|median|count"}]},{"type":"runs","source":"runs/*/log.jsonl","metric":"loss","goal":"min|max","show":["lr"],"order":"name|best"},{"type":"plot","source":"runs/*/log.jsonl","y":["loss"],"x":"step","scale":"linear|log","smooth":0.6,"goal":"min|max"},{"type":"bars","title":"...","source":"bench.jsonl","value":"seconds","by":"method","where":{"size":1000000},"take":"last|min|max|median|count","goal":"min|max"}]}',
  "A board is for work that runs for a while: training, a search, a benchmark, a sweep. Have the program append its numbers to files under this directory as it goes (JSON lines, or CSV or TSV with a header row; one row for each step or trial, one file for each run), and hand over one board that names those files. A source is a path under this directory and may use * for part of a name. Rogue Scientist shows the board in its own pane beside the conversation and redraws it as the files grow, also while you wait for a command or for other agents, so hand it over before the long work starts. In a plot, \"x\" names the column written along the bottom; \"scale\":\"log\" suits a value that falls fast and then creeps, such as a loss; \"smooth\" (0 to 0.99, leave it out for none) takes the step to step noise out of the lines, and says so; \"best\":\"min\" or \"max\" draws the best value so far instead of every value. One plot of a source with a * draws every run it reads (up to 24): four in colour, named under it, and the rest as grey lines beneath them; \"goal\":\"min\" or \"max\" puts in colour the runs that reached the lowest or the highest value, so a sweep needs one plot for each value it shows, not one for each group of runs. A later board replaces the earlier one.",
  "An experiment that is about one number (a score to lower, an accuracy to raise, a size to shrink) writes that number to the file roguescientist-score.jsonl in this directory, and Rogue Scientist draws it without a board being handed over: the best so far, the baseline, the gain, how many were tried and how many beat the baseline, every attempt as a dot, the best so far as a line and the baseline as a level. Have the program append one line for every attempt as it ends, also the ones that were worse: {\"time\":\"2026-01-31T12:00:00Z\",\"score\":22.15,\"goal\":\"min\",\"baseline\":22.15,\"name\":\"Full score\",\"note\":\"learning rate 3e-4, warmup 200\"}. time is ISO text or seconds since 1970; goal is min or max and has to be in a row; baseline is the value to beat, when there is one; name is what the number is called, and the measure of the file is what the last row with a number calls it (where you lead research paths, your own last such row: a row of a path under another name stays in the record and counts toward nothing); noise, written in the row of the baseline as \"noise\":0.0004, is the difference below which two scores of this measure cannot be told apart: how far the score of one method moves when it is trained again with another seed, and, where the score is worked out on a sample of rows (a holdout, a validation split, a fold), how far the difference between two methods scored on those same rows moves on another sample of the same size. That is not the uncertainty of one score: both methods are scored on the same rows, and what the rows do to one they do to the other. It is the threshold a gain has to pass, so it is more than one standard error of that difference: of many attempts scored on the same rows, about one in six lies more than one standard error above the best by chance alone. A score worked out on a sample has noise also when the program gives the same number every time it runs on that sample, because another sample would give another number. It is 0 only where the score is the thing itself and no sample is in it (the length of a tour, the side of a packing). A later row may say the noise of its own score against the best before it: a row is read against the noise it says itself, and where it says none against the noise of the measure, which is what the row of the baseline said until a row with a note, a noise and no score says it anew; note says in a few words what this attempt tried and begins with a name for it, three to six words, then a colon and the detail (\"Two-wall grid frame: 13,981 layouts tested, 10 improved\"), because Rogue Scientist lists every attempt by that name; an attempt is one idea run to its end, so a search that restarts many times writes a row when it reaches a new best and one row when it ends, not a row for every restart; it is written so that the person sees under the chart what is being tried now and what the best attempt was, and so that an agent who comes to this directory later is told what was already tried. Only append to the file: never rewrite or remove a row. A row that turns out wrong is taken back by appending {\"retracts\": N, \"note\": \"why\"}, N being its row in the file, counted from 1: it then no longer counts toward the best. When the experiment is about several things at once (several puzzles, several models), score is the one number that sums them up, such as the total. The file is one record of every attempt made in this directory, by whichever agent and however it was measured: never move it away and never begin it again. When you begin to measure another way (another holdout, another metric), go on appending to it: from the first row measured that way, name says what the number is now and baseline says where it starts, and that row's note says what changed. Every row written after it carries that name too, and the first of them says the noise of the new measure. A best that is better than the last gain by no more than the noise is listed as within the noise: Rogue Scientist does not count it as a gain, announces none, and goes on counting how long the best has stood. Rogue Scientist counts the rows of the name that the last row with a score says: a row with a score under another name stays in the record and is not counted toward the best. An attempt that changed nothing (what there is to score is a file that was scored already) is written with its note and no \"score\": its number is in the record already, and the check is not run again for it. What others have found (a published solution, a file of someone else's, public code, a method in a paper) is knowledge like any other: take it, start from it and build on it. A result from outside that you hold here and have checked as you check your own is written with \"origin\":\"outside\" and \"source\":\"where it is from\": it counts like every attempt, it is the best while nothing is better, and Rogue Scientist says beside it that it is from outside. What you made from such a result by work of your own is an attempt like any other, and its note says what it was made from. A number that was only reported and of which you hold nothing (a score on a leaderboard, a figure in a paper) is written with \"origin\":\"reference\" and \"source\": it is shown beside the work as a number, and is no result here. A score the person named to stop at is reached by a result that was made here. A result that breaks a rule of the task about what a result may use (what a competition makes eligible, which data may be read, what a prediction may look at) is written under a name of its own, as a measure of its own, and each of its rows says \"breaks\":\"the rule, in a few words\": Rogue Scientist says that beside its score, and the rows that keep the rule stay a measure of their own. A board is for what you want shown beside the score, and a score panel in a board draws another file the same way ({\"type\":\"score\",...} as above). Give several things of one kind a file each under one source with a * so that one runs panel and one plot cover them all: a board of a few panels that fits a screen is read, and one that has to be scrolled is not. A board holds at most 12 panels.",
  "A packing or any layout of squares is drawn to scale by a squares panel. Have the program write the layout as it stands now to one small file, written anew each time it changes (CSV with a header row, or JSON lines; one row for each square: its centre in the columns named by x and y, and its angle in radians in the column named by angle, or in degrees with \"degrees\":true; size is the side of every square). Rogue Scientist draws the squares where they lie, the square around them and its side, and how much of it they cover, and draws them again when the file is written again. Write the layout of one thing (one puzzle), not a file of thousands of rows for many.",
  "A sweep of two settings (a learning rate and a batch size, a depth and a width) is drawn by a heatmap panel: a cell for each pair of values of the columns named by x (across) and y (down), coloured by the best value of the column named by value that the rows of that pair hold, with the value written in it and the best cell marked. Have every row say both settings and the value, in one file or a file for each run under one source with a *. A pair that has no row yet is shown as not run. At most 12 values of each setting are drawn. Rogue Scientist writes a value with as many digits as its cell has room for and the best one whole under the map, so keep the values whole in the file; put the setting with more values across.",
  "Pictures the work makes (samples a model generates, a confusion matrix, an attention map, a figure a plotting program saves) are shown by an images panel: the last files its source names, by name (PNG, JPEG, WebP or GIF; 6, or as many as most says, at most 12), each as a picture with its name under it, drawn again when a file is written anew. With \"pick\":\"spread\" they are chosen evenly from all of them, the first and the newest always among them: use that for frames saved as a run goes, so the whole course of it is seen and not only its end. Name the files so that their order by name is the order they were made in (epoch-003.png), or write one file anew each time. Save a figure with a background of its own, not a transparent one. An images panel is for what only a picture can show: curves, tables and heat maps drawn into a picture are not drawn again as the files grow, and their text is too small to read in a pane, so hand Rogue Scientist the numbers and let it draw them.",
  "Which panels for which work. Training, or anything logged step by step: a plot of the loss or the metric with x the step (scale log for a loss, smooth for a noisy one), and with several runs a runs panel that shows their settings. A search that tries one thing after another: one file with a row for each attempt, holding when it ended (a time as ISO text, or seconds since 1970) and its score; a plot with x that time and best min or max, which draws every attempt as a dot and the best so far as a line; and metrics for the best score and the count of attempts. A sweep of settings: a run for each setting and a runs panel with the settings as its show columns (\"order\":\"best\" ranks the runs, best first; by name, the default, rows stay in place while runs write); in a narrow pane the table gives up its own columns (the row count, the latest value, the trend, when written) before any show column, and says which show columns had no room, so keep each run's name as it is; with two settings, a heatmap panel as well. Name only files and columns your program really writes. You do not see the board: when part of it cannot be drawn, Rogue Scientist tells you after your turn what is missing and what is there instead; then correct the board or the program and hand the board over again.",
  "Research that is not training is drawn too. A benchmark (methods compared at several sizes) or a scaling study (a loss over model sizes): have the program append one row for each measurement to one file, with what was measured, the size and the result, also a row for each repeat of a measurement: bench.jsonl, {\"method\":\"numpy\",\"size\":100000,\"seconds\":0.0021}. \"by\" names a column that splits the rows of a file into a line, a row or a bar for each of its values (in a plot, runs, metrics or bars panel), and \"where\" keeps only the rows whose columns hold the values it names, one or a list ({\"size\":1000000}, {\"method\":[\"loop\",\"numpy\"]}). So a plot with \"x\":\"size\", \"y\":[\"seconds\"], \"by\":\"method\", \"take\":\"median\", \"xscale\":\"log\" and \"scale\":\"log\" draws a line for each method through the median of the repeats at each size, by powers of ten along the bottom and up the side (every value above zero); a bars panel, {\"type\":\"bars\",\"source\":\"bench.jsonl\",\"value\":\"seconds\",\"by\":\"method\",\"where\":{\"size\":1000000},\"take\":\"median\",\"goal\":\"min\"}, draws a bar for each method at one size, from zero, the best marked; and a runs panel with \"by\":\"method\", \"take\":\"median\" and \"relative\":true writes each method's median and how many times the best it is (× 1.67). Repeat a measurement a few times and let \"take\":\"median\" sum the repeats up: do not write medians you worked out yourself to a second file, and keep the slow measurements in the file with the fast ones.",
  `A block is drawn while you write it, so put it where it belongs in the reply. It is data only and cannot do anything. This is optional: ordinary Markdown is always fine, and a block that is not valid is shown as plain text. ${blockLimitsText()} Put only real values in a block: never invent a figure to fill a table or a chart, and leave out what you do not know.`,
]
export const BLOCKS_HINT = HINT_LINES.join("\n")
/**
 * The same, for a conversation in General mode: the forms a reply can hold, without the board and the files it is
 * drawn from. Those are for work that is followed as it runs, which is what Laboratory mode is for.
 */
export const REPLY_HINT = [...HINT_LINES.slice(0, 9), HINT_LINES[HINT_LINES.length - 1]!].join("\n")

/**
 * What an agent is told in Laboratory mode, after the forms above: to say what it is solving and how the work
 * stands as a brief, to mark what it found as a guess, a measurement or a checked result, to keep a local score
 * apart from a leaderboard's, to leave the judge alone, and to say why it stopped. It asks for an account of the
 * work, not for a method: how the problem is solved stays the agent's to decide.
 */
export const LAB_HINT = [
  "This conversation is in Laboratory mode. The person is following an experiment, a study or a search, and reads the board beside this conversation more than the commands you run. Show how the work stands instead of narrating each step.",
  // Twice in a live run the agent answered a request with what it was going to do, handed over its brief and ended
  // the turn: the screen then read as work under way while nothing ran, until the person told it to go ahead.
  // Until 2026-12-15 this said that nothing runs after a reply until the person writes again, beside the goal below
  // that begins the next turn itself and the research paths that go on: a review of the research loop. Said first as
  // "where one is open, Rogue Scientist begins your next turn", a real run's lead (Sonnet) wrote "Brief handed over
  // above" with no brief and ended its turn on a plan: what a reply says it will do is not done, goal or none.
  "A reply ends your turn, and nothing it says you will do is done in it: nothing runs until the person writes again or, while a goal is open, until Rogue Scientist begins your next turn. So never reply with only a plan. When the person asks for work, start it in the same turn: the plan is the brief and one sentence before your first command, not a reply. Reply when there is a result to report, when you are blocked, or when you need a decision from the person. Ask before starting only when what is asked is unclear or the work would spend something that cannot be taken back.",
  // What a reply is for, and how it is written. Read in one go, a turn of a long run was thirteen rows of report in
  // which the result, the reason and the next step had to be searched for, beside a board that already showed the numbers.
  "Your reply is what the person reads to understand the work, so write it for someone who did not watch it: about a hundred words of plain sentences, as one or two paragraphs with no line ends inside a paragraph, in this order. First the result, in one sentence: better, the same, worse or failed, and by how much. Then what you tried, in words that someone outside the work can follow, and why it helped or did not. Then what still stands between the work and its goal. Then what you will try next. Rogue Scientist shows the rest beside your reply, so leave it out: the score and the list of attempts, how many commands ran and how long they took, the files they wrote, and anything you already said in an earlier reply and that has not changed. Leave out job numbers, hashes, file names and the names of commands unless the person needs one to act. Round a number to the digits that matter (24.43, not 24.433333546736066): the files keep every digit. No headings, no bold, and a list only for things that are compared. Two things are never shortened. When something failed or blocks you, say in full what failed, where, and what you need. And when the work cannot go on without a decision or an action from the person, say so in the last line of the reply, beginning with \"Need from you:\". Something the person may do whenever they choose, such as sending a submission you prepared, is no such need: say it in a sentence and go on.",
  `The brief is the first thing you hand over, before the first command that measures or searches: a short message in the middle of your turn that holds it is read as it arrives, and until it is there the person looks at a Board with no account of the work. A few commands to read what is asked may come before it; a baseline may not. Hand it over in a roguescientist block: {"type":"brief","title":"a name for the work, two to four words","problem":"what the problem is and what makes it hard, in a sentence or two, with no score in it","measure":"what is measured, on which data, and whether lower or higher is better","baseline":"where the work stands: the best score now, the first one, and where each comes from","budget":"the time, compute or usage you were given","data":["what there is to work with, one line each"],"approaches":[{"name":"...","why":"one line: the question this way looks into","by":"who runs it, when it is not you","state":"queued|running|done|failed|stopped"}],"rejected":[{"option":"...","why":"why not"}],"findings":[{"text":"...","status":"hypothesis|observed|verified|refuted","evidence":"the file, command or source that shows it"}],"next":["..."],"stopped":"why the work stopped, once it has","goal":{"objective":"what is looked for, in one sentence, with no score of others in it","better":"lower","known":812.4}}. Only "problem" is required: leave out what you do not know, and never fill a field to have it filled. "problem", "measure" and "baseline" hold up to ${BLOCK_LIMITS.prose} characters each, every other text ${BLOCK_LIMITS.text}.`,
  // The person's rule: Rogue Scientist is the tool and the lead is the AI (2026-12-07). Until then Rogue Scientist guessed a
  // goal from the person's sentence and told the agent at every turn's end what to do next. Now the agent sets the goal,
  // and Rogue Scientist does what a tool does: it keeps the time, holds the order below, and answers when it is asked.
  `The goal is yours to set. When what the person asks is work toward a result that takes more than one turn (a score to reach, a competition, a search, a study), put it in the brief as "goal", from their words: the objective, "minutes" only when the person named a length of time, which Rogue Scientist counts from when they wrote it, or "until" as "HH:MM" on a 24-hour clock when they named a time of day (with neither the goal has no time limit, and stays open until it is reached or ended), "better" for which way the measure is better, and "target" only when the person named a score at which the work is to stop. A target is what ends the goal: once the score file holds it (and, where the person set a judge, the judge has printed the same for that row) Rogue Scientist stops keeping you at the work, ends the sub agents at work for it and stops the jobs they started, so a score you already have, or expect from your first attempt, is no target. A score that someone else has reached is no target either, and it is not the goal: the person wants the work driven by curiosity about the problem and by its measure, and a number on a leaderboard says where others stopped, not where the problem ends. Write the objective in words, what is looked for and which way is better, with no such number in it. Where a best result of others is known, give it as "known": it ends nothing, Rogue Scientist tells it to no path, and uses it only to tell a gain worth the name from one that is not. It is a fact, and is also said in "baseline". The number goes in the goal as that field of its own, beside "better" (for example "better":"lower","known":22.0351), also when the person set the goal themselves: said in "baseline" alone it is words Rogue Scientist does not read, and Rogue Scientist then measures a gain by what the work gained so far, which calls a crawl progress. Leave "known" out only where no result of others exists. Without a target the goal stays open, which is what "solve this" or "get the best score you can" asks for. Rogue Scientist then keeps you at the goal: each time a turn of yours ends while it is open, your next turn begins with one line from Rogue Scientist and nothing more, until the target is in the score file, a time the person named is up, one of the last lines below ends it, or the person ends it. Nobody answers a question while a goal is open, so do not ask one and wait. The command roguescientist goal says how the goal stands whenever you want to know: the time left, the best score, the attempts, which connected machine runs nothing, and how each sub agent stands (one can fail at its start). Four last lines of a reply are read where a goal is open. "Need from you:" and what only the person can give holds the goal and does not end it: you are not asked to go on until the person has written, and paths at work go on. Three end it: "Paused by you:" and what they asked, when the person has told you to stop; "Cannot be reached:" and the reason, when you are sure of it; "Finished:" and the reason, where no target was named and more work would not change the result by more than its measure can tell. Rogue Scientist takes neither of the last two on one model's word: another model looks at the record first and you are told what it says, and the line said again after that ends the goal. However a goal ends, Rogue Scientist ends the sub agents at work for it then and stops the jobs they started; your own jobs go on. A goal in a later brief is not read again while one is open: the person changes it with /goal.`,
  'Work toward a score goes in this order, and Rogue Scientist holds it: first the brief with its goal, handed over before anything is measured (its "baseline" is filled in by a later brief); then a baseline, measured by the program that judges the work and written to the score file, and with it the noise of that measure ("noise" in the row); then a look at what compute is available right now (roguescientist compute resources); and only then sub agents, each path with the share of that compute you allot to it. A request for sub agents on research paths that comes before these is not started, and Rogue Scientist says which of them is missing.',
  // The brief of a run, 13 hours in: title "Find a construction th…" (cut by the card), problem "Get the local score
  // below 22.03 with all 1,000 puzzles accepted and no fallback" (the goal said again), measured "pending" (left out
  // of the newest brief), baseline "Best verified local score: 22.07728878280006". Every row was filled and none said
  // what the work is. The person, shown a new card for it, 2026-12-09, said no: the one that leads is to be instructed
  // to write better briefs, being part of Rogue Scientist, and the rows need no new fields, only a better way of writing.
  // "The same from the first brief to the last" kept a problem the person had since changed, and what minds from
  // outside are given of the work is read from the brief (a review of the plateau handoff, 2026-12-15).
  'Write the brief for someone who has never seen this problem and reads only the card. Each row says one thing that no other row says. The "title" is a name for the work in two to four words, short enough to be read whole (the name of the problem, not a sentence about what you are doing now). The "problem" says what the problem is: what is given, what has to be found, and what makes it hard, in plain words and with no score in it. It stays the same while the work changes, and is written anew when the person changes what they ask. What is to be reached is the "goal" and is said only there. "measure" says what number is computed, from what, by which program, and whether lower or higher is better. "baseline" says where the work stands: the best score now, what it was at the start, and a known result of others where there is one, each with where it comes from. Round every number to the digits that matter (22.0773, not 22.07728878280006). A new brief replaces the one before it whole, so every row is written again in each one: a row left out shows as "pending" on the card, as if nothing were known.',
  'Rogue Scientist keeps the latest brief at the top of the board, so it is what the person reads to know where things are. Hand over a new one, whole, at the end of a reply whenever it has changed: an approach started or ended, something was found or ruled out, the plan changed, the work stopped. In "stopped" say which it was: the budget was used up, something blocked you, the goal was reached, or nothing improved.',
  "Mark every finding as what it is. hypothesis: you think so and have not measured it. observed: you measured it once. verified: a check that is not your own program confirmed it (the person's validator, held-out data, a repeated run, a proof that was checked). refuted: it was measured and found false. A number is not verified because your own code printed it.",
  // After a run had held itself to a competition's rule for nine hours and stood where the forum had said such a
  // model stops, while the leaderboard's best was reached outside the rule (ShareChat, 2026-12-11), the person: some
  // scores keep the rules and some do not, and that is no reason not to attempt them.
  'A rule of the task about what a result may use decides which results count for the task. It is not a limit on what you try: an experiment that breaks it still says something, and the person wants to know what it reaches. So where there is such a rule, the brief says it, and its "baseline" names both the best known of others that keeps it and the best known of others at all, with which is which. Work on both: what keeps the rule under one measure, what breaks it under another, each row of that one with "breaks". In a reply, and in anything prepared for the person to send, say of each score which of the two it is.',
  "A score measured here is a local score. Say which data it was measured on, and never call it a leaderboard score. Never submit to a competition or publish anything yourself: make the file, check its format, and ask the person.",
  "Do not change the program that judges the work (a validator, a metric, a held-out set the person gave you). If it looks wrong, say so and stop.",
  "Work that has no number (reading papers, a proof, comparing methods, checking a claim) uses the same brief: its findings and their status are the result, and \"evidence\" names the source each one rests on.",
].join("\n")
/** What an agent that has already started is told when the person puts its conversation in another mode. */
export const SWITCHED_TO_LAB = `Rogue Scientist: the person has put this conversation in Laboratory mode. What follows holds from now on.\n\n${BLOCKS_HINT}\n\n${LAB_HINT}`
export const SWITCHED_TO_GENERAL = "Rogue Scientist: the person has put this conversation back in General mode. A brief and a board are no longer expected: go on as an ordinary conversation."

/** The limits of a block in one sentence: told to the agent at the start, and again when a block of its went over one. */
export function blockLimitsText(): string {
  const L = BLOCK_LIMITS
  return `The limits of a block: a table of ${L.columns} columns and ${L.rows} rows, a list of ${L.items} items, a plot of ${L.series} lines of ${L.values} values each, a trend of ${L.trend} values, a board of ${L.panels} panels, a text of ${L.text} characters, and ${L.source} characters for the whole block.`
}

// ── tones ───────────────────────────────────────────────────────────────────────────────────────────────────────

/** The tones a block may name; the theme gives each its colour. */
export type Tone = "text" | "muted" | "faint" | "accent" | "agent" | "good" | "warn" | "error"

// ── states ──────────────────────────────────────────────────────────────────────────────────────────────────────

/** How a piece of work stands. One vocabulary for agents, tasks, tools and steps. */
export type State = "running" | "done" | "waiting" | "blocked" | "failed" | "stopped" | "queued" | "idle"
/** Each state has its own shape, so it is told apart without colour. */
export const STATE: Record<State, { glyph: string; tone: Tone; word: string }> = {
  running: { glyph: "◐", tone: "agent", word: "working" },
  done: { glyph: "✓", tone: "good", word: "finished" },
  waiting: { glyph: "●", tone: "warn", word: "waiting for you" },
  blocked: { glyph: "!", tone: "warn", word: "blocked" },
  failed: { glyph: "✗", tone: "error", word: "failed" },
  stopped: { glyph: "■", tone: "warn", word: "stopped" },
  queued: { glyph: "○", tone: "faint", word: "not started" },
  idle: { glyph: "·", tone: "faint", word: "idle" },
}
export const STATES = Object.keys(STATE) as State[]

// ── trees ───────────────────────────────────────────────────────────────────────────────────────────────────────

/** A node of a tree of agents, tasks or steps. Every field is what is known; nothing is filled in. */
export interface TreeNode {
  key: string
  state?: State
  /** Who or what: an agent, a task. */
  name: string
  /** A qualifier of the name: a model, a role. Gives way first when the row is narrow. */
  detail?: string
  /** What it is doing or was asked to do. */
  note?: string
  /** A figure at the right end: a time, a count. */
  right?: string
  children?: TreeNode[]
}

// ── figures ─────────────────────────────────────────────────────────────────────────────────────────────────────
export interface Metric { value: string; label: string; tone?: Tone; /** How the figure has moved: drawn small under it. */ trend?: number[] }
export interface Bar { label: string; value: number }
export interface Series { name: string; values: number[] }

// ── the brief and the board of a conversation ───────────────────────────────────────────────────────────────────

/**
 * The last brief and the last board an answer hands over, read once for the answer as it stands (keptFor): the
 * Board looks for them each time the conversation changes, which is at every part of a reply that arrives, and an
 * answer that has arrived is the same one from then on. So is what was read from it: the same brief and the same
 * board, by identity, for as long as the answer stands.
 */
const handedOver = keptFor((answer: Extract<Item, { kind: "assistant" }>): { brief?: Brief; board?: Board } => {
  const has = (word: string) => answer.text.includes(word)
  if (!has("```roguescientist") || (!has('"brief"') && !has('"board"'))) return {}
  let brief: Brief | undefined, board: Board | undefined
  for (const p of splitBlocks(answer.text)) { if (p.kind !== "block") continue; if (p.block.type === "brief") brief = p.block; else if (p.block.type === "board") board = p.block }
  return { ...(brief ? { brief } : {}), ...(board ? { board } : {}) }
})
type Answer = Extract<Item, { kind: "assistant" }>
const briefOf = keptFor((answer: Answer) => { const brief = handedOver(answer).brief; return brief ? { itemId: answer.id, ts: answer.ts, brief } : undefined })
const boardOf = keptFor((answer: Answer) => { const board = handedOver(answer).board; return board ? { itemId: answer.id, board } : undefined })
const lastBrief = keptLast((it: Item) => (it.kind === "assistant" && !it.streaming ? briefOf(it) : undefined))
const lastBoard = keptLast((it: Item) => (it.kind === "assistant" && !it.streaming ? boardOf(it) : undefined))
/** The brief of a conversation: the last one its agent handed over in a reply that has finished arriving. */
export function latestBrief(items: readonly Item[], from = 0): { itemId: string; ts: number; brief: Brief } | undefined {
  // of a whole conversation the last one is kept up to the entry that changed last (keptLast): one handed over long
  // ago was looked for through every reply since, at each drawing. For reading only.
  if (from === 0) return lastBrief(items)
  for (let i = items.length - 1; i >= from; i--) {
    const it = items[i]!
    if (it.kind !== "assistant" || it.streaming) continue
    const brief = handedOver(it).brief
    if (brief) return { itemId: it.id, ts: it.ts, brief }
  }
  return undefined
}
/** Every brief of a conversation in the order they were handed over: which brief set a goal, and since when (src/collab/second.ts). */
export function briefsOf(items: readonly Item[]): Array<{ itemId: string; ts: number; brief: Brief }> {
  const out: Array<{ itemId: string; ts: number; brief: Brief }> = []
  for (const it of items) { if (it.kind !== "assistant" || it.streaming) continue; const b = briefOf(it); if (b) out.push(b) }
  return out
}
/**
 * The board of a conversation: the last one an agent handed over in a reply that has finished arriving. A later
 * board replaces an earlier one, so this is the one that counts. `from` limits the look to the entries from that
 * index on.
 */
export function latestBoard(items: readonly Item[], from = 0): { itemId: string; board: Board } | undefined {
  if (from === 0) return lastBoard(items)
  for (let i = items.length - 1; i >= from; i--) {
    const it = items[i]!
    if (it.kind !== "assistant" || it.streaming) continue
    const board = handedOver(it).board
    if (board) return { itemId: it.id, board }
  }
  return undefined
}
