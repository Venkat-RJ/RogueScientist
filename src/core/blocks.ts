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
 * The complete set of examples is available through roguescientist help blocks.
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

/** Full reference for roguescientist help blocks. Only General mode needs inline examples. */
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
  'The Board draws roguescientist-score.jsonl automatically. Use roguescientist score add for each attempt. See roguescientist help score for the options. A correction with --retracts N --note "why" appends {"retracts": N, "note": "why"}.',
  'Use a score panel for another file. A source with a * can match several files, one per run. A board holds at most 12 panels.',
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

/** The lead owns the brief and the goal. Keep optional display formats in help blocks. */
export const LAB_HINT = `## Laboratory
Start the work in this turn. A final reply ends the turn, so a plan alone runs nothing. Ask first if the task is unclear or requires spending.

## Order
1. Read enough to understand the task. Send the brief as a message in this turn before searching or measuring. Include a goal for work that spans turns.
2. For scored work, measure the baseline with the judge and record it with its noise.
3. Check roguescientist compute resources before starting research paths. Each path needs a compute share.

## Board
Write the brief for someone who has never seen this problem and reads only the card. Each row says one thing that no other row says.
Use one JSON object in a fenced block labelled roguescientist. Replace placeholders and omit unknowns.
\`\`\`roguescientist
{"type":"brief","title":"short project name","problem":"given, sought, difficulty","measure":"metric, data, program, direction","baseline":"initial, current and known results with sources","budget":"limits","data":["..."],"approaches":[{"name":"...","why":"question","by":"agent","state":"queued|running|done|failed|stopped"}],"rejected":[{"option":"...","why":"..."}],"findings":[{"text":"...","status":"hypothesis|observed|verified|refuted","evidence":"file, command or source"}],"next":["..."],"stopped":"reason","goal":{"objective":"what to find","better":"lower","known":22.0351}}
\`\`\`
Only "problem" is required. Give the work a two to four word title. Describe the inputs, what to find and why it is hard in plain words without a score. Keep it stable unless the request changes. "problem", "measure" and "baseline" allow ${BLOCK_LIMITS.prose} characters each, other text ${BLOCK_LIMITS.text}.
Replace the whole brief when the work changes. A missing row shows as "pending". Include what changed, why and any reason for stopping. For work without a score, omit "measure" and give findings with evidence.
The Board plots the score file automatically. For optional charts, tables, images and layouts see roguescientist help blocks. Use measured data only, never invent a figure.

## Goal
- State the objective in words. Curiosity drives exploration. A leaderboard score tells you the pace and sets no stopping point.
- Put others' best in goal.known beside "better" ("lower" or "higher"), even for a goal set by the person. Cite its source in "baseline". Use "known" only to measure pace. Leave it out of path assignments.
- Set "target" only when the person named a score at which the work is to stop. Reaching it requires a result made here and confirmation from the configured judge, if any.
- Set "minutes" from the person's requested duration or "until" from their local HH:MM deadline. Otherwise time is unlimited. Later briefs cannot change an open goal. The person can use /goal.
- roguescientist goal shows time, progress, paths and idle compute. While the goal is open Rogue Scientist starts further turns.

## Reports and stopping
Report the result, what explains it, what remains uncertain and what comes next. Give concrete failures and blockers. Keep routine detail on the Board.
Use these last lines only when they apply, with the reason on the same line.
- "Need from you:" holds the goal until the person replies. Active paths continue. Use only for a required action or decision.
- "Paused by you:" ends the goal when the person asks you to stop.
- "Cannot be reached:" means the goal is impossible.
- "Finished:" applies without a target when further work would make no measurable difference.
Another model checks the last two claims. Repeating the claim after receiving its review ends the goal.
When a goal ends, Rogue Scientist stops the sub agents and their jobs. Your own jobs continue.

## Evidence
A hypothesis is untested. An observation is measured. Verification requires an independent check. Refuted means evidence ruled it out. A failed test can leave the question open.
Do not change the program that judges the work, the metric or held-out data. Stop and report a suspected fault.
Name the evaluation data for each local score and never call it a leaderboard score. State any eligibility rule. Keep eligible results and exploratory results that break the rule under separate measures, flag the latter with --breaks and identify both in the brief and any delivery.
Never submit or publish yourself. Prepare and check the file for the person's approval.`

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
