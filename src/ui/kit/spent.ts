/**
 * The Spent pane as rows: what a run has used so far (src/board/spent.ts). Nothing here draws; the pane does.
 *
 * Four figures side by side where the pane has the room, each with a bar that is split by who used it and the
 * parts named under it: the time agents were in turns, the tokens they sent, the time jobs ran, and money. The
 * time the run was worked on is in the edge of the pane. In a narrow pane each figure is one row, and in a pane of
 * two rows all of it is one line. The person asked for it on the main page, counting while the run goes on, and
 * drawn to look as the rest does (2026-12-12): a bar and the colour of each service, as the Compute pane and the
 * sub agents have them.
 *
 * Money is said as two figures with their words: "at list price" is what the tokens would cost through each
 * service's paid API, "paid" is what left an account. What is not known is said in the opened part, never left out.
 */
import type { Spent } from "../../core/types"
import type { SpentNow, SpentPart } from "../../board/spent"
import { fit, padTo, span, wrapText } from "./layout"

export type SpentTone = "bright" | "text" | "muted" | "faint" | "line"
/** A part of a row: words in a tone of the theme, or in the colour of a service. */
export interface SpentCell { t: string; tone?: SpentTone; color?: string }
export interface SpentLine { key: string; parts: SpentCell[] }
export interface SpentView {
  /** What the edge of the pane says: how long the run was worked on, and whether anything works now. */
  head: string
  lines: SpentLine[]
  /** The rows that are always shown; the rest is what a click opens. */
  top: number
}

/** Hours of work, as short as says them: "84.8 h", "457 h", "12 min" under an hour. */
export function hours(ms: number, unit = true): string {
  const h = ms / 3_600_000
  if (h > 0 && h < 1) return unit ? `${Math.max(1, Math.round(ms / 60_000))} min` : h.toFixed(1)
  const n = h >= 100 ? Math.round(h).toLocaleString("en-US") : h.toFixed(1)
  return unit ? `${n} h` : n
}
/** A count of tokens: "673M", "2.1M", "45K". */
export function tokens(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(n >= 1e10 ? 0 : 1)}B`
  if (n >= 1e6) return `${(n / 1e6).toFixed(n >= 1e8 ? 0 : 1)}M`
  if (n >= 1e3) return `${Math.round(n / 1e3)}K`
  return String(Math.round(n))
}
/** Dollars: cents under a thousand, whole above. */
export function dollars(n: number): string {
  return n >= 1000 ? `$${Math.round(n).toLocaleString("en-US")}` : `$${n.toFixed(2)}`
}

/** The first of the parts by size, and the rest as one. */
function leading<T>(rows: T[], n: number, rest: (rows: T[]) => T): T[] {
  return rows.length <= n ? rows : [...rows.slice(0, n - 1), rest(rows.slice(n - 1))]
}
/** A bar of `cells`, split by the size of each part: every part that is there has a cell. */
export function barOf(sizes: number[], cells: number): number[] {
  const all = sizes.reduce((n, v) => n + Math.max(0, v), 0)
  if (!(all > 0) || cells <= 0) return sizes.map(() => 0)
  const out = sizes.map(v => (v > 0 ? Math.max(1, Math.round((v / all) * cells)) : 0))
  // what rounding added or took is put right on the largest part
  for (let over = out.reduce((n, v) => n + v, 0) - cells; over !== 0; ) {
    const i = out.indexOf(Math.max(...out))
    if (over > 0 && out[i]! <= 1) break
    out[i]! += over > 0 ? -1 : 1; over += over > 0 ? -1 : 1
  }
  return out
}

interface Column { figure: string; word: string; bar: SpentCell[]; parts: SpentCell[][] }
const OTHERS = "#7d8590"

function columns(s: SpentNow, widths: number[], colorOf: (name: string) => string): Column[] {
  const swatch = (color: string): SpentCell => ({ t: "█ ", color })
  const split = (rows: Array<{ name: string; size: number; said: string; color: string }>, w: number): Pick<Column, "bar" | "parts"> => {
    const cells = barOf(rows.map(r => r.size), Math.max(4, w - 2))
    return {
      bar: rows.map((r, i) => ({ t: "█".repeat(cells[i]!), color: r.color })),
      parts: rows.map(r => [swatch(r.color), { t: fit(r.name, Math.max(3, w - 3 - r.said.length)) + " ", tone: "muted" as const }, { t: r.said, tone: "text" as const }]),
    }
  }
  const part = (rows: SpentPart[], said: (p: SpentPart) => string) =>
    leading(rows.filter(p => p.ms > 0), 3, rest => ({ name: "others", ms: rest.reduce((n, p) => n + p.ms, 0), n: rest.reduce((n, p) => n + p.n, 0) }))
      .map(p => ({ name: p.name, size: p.ms, said: said(p), color: p.name === "others" ? OTHERS : colorOf(p.name) }))
  const agents = split(part(s.agents.by, p => hours(p.ms, false)), widths[0]!)
  const sent = leading(s.tokens.services.filter(x => x.spent.input > 0), 3, rest => ({ name: "others", spent: rest.reduce<Spent>((a, x) => ({ input: a.input + x.spent.input, cached: a.cached + x.spent.cached, written: a.written + x.spent.written, output: a.output + x.spent.output }), { input: 0, cached: 0, written: 0, output: 0 }) }))
  const tok = split(sent.map(x => ({ name: x.name, size: x.spent.input, said: tokens(x.spent.input), color: x.name === "others" ? OTHERS : colorOf(x.name) })), widths[1]!)
  const jobs = split(part(s.compute.by, p => hours(p.ms, false)), widths[2]!)
  // of the credit a service says is left, what this run has paid: a bar only where both are known
  const left = s.money.credit?.usd, w = widths[3]!
  const cells = left !== undefined && s.money.paid + left > 0 ? barOf([s.money.paid, left], Math.max(4, w - 2)) : undefined
  const note = (t: string): SpentCell[] => [{ t: "  " }, { t, tone: "faint" }]
  const few = (n: number, one: string) => `${n.toLocaleString("en-US")} ${n === 1 ? one : one + "s"}`
  return [
    { figure: hours(s.agents.ms), word: "agents", bar: agents.bar, parts: [...agents.parts, note(few(s.agents.turns, "turn"))] },
    { figure: tokens(s.tokens.sum.input), word: "tokens sent", bar: tok.bar, parts: [...tok.parts, note(`${tokens(s.tokens.sum.output)} back`)] },
    { figure: hours(s.compute.ms), word: "compute", bar: jobs.bar, parts: [...jobs.parts, note(few(s.compute.jobs, "job"))] },
    {
      figure: dollars(s.money.list), word: "at list price",
      bar: cells ? [{ t: "█".repeat(cells[0]!), tone: "bright" }, { t: "░".repeat(cells[1]!), tone: "line" }] : [],
      parts: [
        [...(cells ? [{ t: "█ ", tone: "bright" as const }] : []), { t: "paid ", tone: "muted" }, { t: dollars(s.money.paid), tone: "text" }],
        ...(left !== undefined ? [[{ t: "░ ", tone: "line" as const }, { t: "left ", tone: "muted" as const }, { t: dollars(left), tone: "text" as const }]] : []),
        ...(s.money.unpriced.length ? [[{ t: `${s.money.unpriced.length} with no price`, tone: "faint" as const }]] : []),
      ],
    },
  ]
}

/** What a click opens: every model with its tokens and its price, the jobs by where they ran, and what is not known. */
function detail(s: SpentNow, width: number): SpentLine[] {
  const out: SpentLine[] = [], row = (key: string, t: string, tone: SpentTone = "muted") => out.push({ key, parts: [{ t: fit(t, width), tone }] })
  const fold = (key: string, t: string, tone: SpentTone = "faint") => { for (const [i, line] of wrapText(t, width).entries()) row(`${key}:${i}`, line, tone) }
  row("d:tokens", "By model: sent, from a cache, back, at list price", "text")
  const nameW = Math.min(Math.max(...s.tokens.by.map(r => `${r.name} ${r.model}`.length), 8), Math.max(12, width - 34))
  for (const [i, r] of s.tokens.by.entries()) {
    const cached = r.spent.input > 0 ? `${Math.round((100 * r.spent.cached) / r.spent.input)}%` : ""
    row(`d:m:${i}`, `${padTo(`${r.name} ${r.model}`.trim(), nameW)} ${tokens(r.spent.input).padStart(6)} ${cached.padStart(5)} ${tokens(r.spent.output).padStart(6)} ${(r.usd === undefined ? "no price" : dollars(r.usd)).padStart(9)}`)
  }
  if (s.money.unpriced.length) fold("d:unpriced", `No list price is known for ${s.money.unpriced.length === 1 ? "1 model" : `${s.money.unpriced.length} models`}: their tokens are counted and cost nothing here. prices.json in the home folder takes a price for any model.`)
  if (s.tokens.unknownOut.length) fold("d:out", `What came back is not known for the replies of ${s.tokens.unknownOut.join(" and ")} from before tokens were counted as numbers: their list price is of what was sent.`)
  row("d:jobs", "Jobs by where they ran", "text")
  for (const [i, p] of s.compute.by.entries()) row(`d:j:${i}`, `${padTo(p.name, nameW)} ${p.n.toLocaleString("en-US").padStart(6)} jobs ${hours(p.ms).padStart(9)}`)
  for (const [i, p] of s.money.paidBy.entries()) row(`d:p:${i}`, `Paid: ${dollars(p.usd)} on ${p.name}, as its jobs said.`)
  fold("d:plan", "What the run took of a plan's allowance is not here: no service says it for one conversation.")
  return out
}

/**
 * The rows at this size. `colorOf` is the colour of a service by its name. `open` shows what a click opens under
 * the figures. Nothing is drawn where there is no run to read.
 */
export function spentView(s: SpentNow | undefined, width: number, height: number, o: { colorOf?: (name: string) => string; open?: boolean } = {}): SpentView {
  if (!s) return { head: "", lines: [{ key: "none", parts: [{ t: fit("The time, tokens, compute and money of this run are counted here.", width), tone: "faint" }] }], top: 1 }
  const colorOf = o.colorOf ?? (() => OTHERS), live = s.agents.working + s.compute.running > 0
  const head = `${span(s.worked)} worked · ${live ? "counting" : "nothing at work"}`
  const lines: SpentLine[] = []
  // one line, where the pane has no more
  if (height <= 2 || width < 34) {
    const line = [`${hours(s.agents.ms)} agents`, `${tokens(s.tokens.sum.input)} tokens`, `${hours(s.compute.ms)} compute`, `${dollars(s.money.list)} at list price`, `${dollars(s.money.paid)} paid`].join(" · ")
    return { head, lines: [{ key: "one", parts: [{ t: fit(line, width), tone: "text" }] }], top: 1 }
  }
  // Side by side from three rows on. In a pane of a few rows it is the figures, their words and the largest part of
  // each: the bars and the other parts come with the rows. The pane had a quarter of its column, thirteen rows
  // of which five were empty, and the sub agents beside it were cut (the person, 2026-12-12).
  const share = [15, 15, 20, 17], wide = width >= 64 && height >= 3, few = height < 6
  if (wide) {
    // the four side by side: each column has its share of the width, the last what is left
    const widths = share.map(n => Math.floor((n * width) / 67))
    widths[3] = width - widths[0]! - widths[1]! - widths[2]!
    const cols = columns(s, widths.map(w => w - 1), colorOf)
    const cell = (parts: SpentCell[], w: number): SpentCell[] => {
      const used = parts.reduce((n, p) => n + Bun.stringWidth(p.t), 0)
      return used <= w ? [...parts, { t: " ".repeat(w - used) }] : [{ t: padTo(parts.map(p => p.t).join(""), w), tone: parts[1]?.tone ?? parts[0]?.tone, color: parts[0]?.color }]
    }
    const rows = Math.max(...cols.map(c => c.parts.length))
    lines.push({ key: "figure", parts: cols.flatMap((c, i) => cell([{ t: c.figure, tone: "bright" }], widths[i]!)) })
    lines.push({ key: "word", parts: cols.flatMap((c, i) => cell([{ t: fit(c.word, widths[i]! - 1), tone: "faint" }], widths[i]!)) })
    if (!few) lines.push({ key: "bar", parts: cols.flatMap((c, i) => cell(c.bar, widths[i]!)) })
    for (let r = 0; r < (few ? Math.min(rows, Math.max(1, height - 2)) : rows); r++) lines.push({ key: `part:${r}`, parts: cols.flatMap((c, i) => cell(c.parts[r] ?? [], widths[i]!)) })
  } else {
    // one row for each: its name, its figure, and the parts as far as the row goes
    const said = (rows: SpentPart[]) => rows.filter(p => p.ms > 0).map(p => `${p.name} ${hours(p.ms, false)}`).join(" · ")
    const row = (key: string, name: string, figure: string, rest: string) => lines.push({ key, parts: [{ t: padTo(name, 9), tone: "muted" }, { t: padTo(figure, 9), tone: "bright" }, { t: fit(rest, Math.max(0, width - 18)), tone: "muted" }] })
    row("agents", "Agents", hours(s.agents.ms), said(s.agents.by))
    row("tokens", "Tokens", tokens(s.tokens.sum.input), `sent · ${tokens(s.tokens.sum.output)} came back · ${s.tokens.services.filter(x => x.spent.input > 0).map(x => `${x.name} ${tokens(x.spent.input)}`).join(" · ")}`)
    row("compute", "Compute", hours(s.compute.ms), said(s.compute.by))
    row("money", "Money", dollars(s.money.list), `at list price · ${dollars(s.money.paid)} paid${s.money.credit ? ` · ${dollars(s.money.credit.usd)} left` : ""}`)
  }
  const top = lines.length
  if (o.open) lines.push({ key: "gap", parts: [{ t: "" }] }, ...detail(s, width))
  return { head, lines, top }
}
