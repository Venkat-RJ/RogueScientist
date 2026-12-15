/**
 * Rogue Scientist UI: the shared components. Each one says one kind of thing (how work stands, who is working for whom,
 * what was decided, what came out) and says it the same way wherever it appears. They take data and a width,
 * use the theme's roles for colour, and leave layout to the functions in layout.ts.
 *
 * Bars and filled areas are drawn as coloured backgrounds, never as block characters: a cell's background fills
 * the cell in every terminal, and block glyphs do not.
 */
import { createContext, useContext, useState, type ReactNode } from "react"
import { useTheme } from "../context"
import { BOLD, ITALIC, Markdown, Spinner } from "../primitives"
import type { Theme } from "../../config/theme"
import type { Block, Brief, FindingStatus } from "../../core/blocks"
import { STATE, splitBlocks, type Bar, type Metric, type Series, type State, type Tone, type TreeNode } from "../../core/blocks"
import type { FileChange } from "../../core/stretch"
import { panelLine } from "./board"
import { sectionBottom, sectionTop } from "./section"
import { TREND_CELLS, barRows, figure, fit, fold, metricRows, padTo, plotRows, progressCells, scaleEnds, sparkline, tableLines, treeColumns, treeRows, wrapText, type FoldAt } from "./layout"

const BAR = { topLeft: "", topRight: "", bottomLeft: "", bottomRight: "", horizontal: "", vertical: "▌", topT: "", bottomT: "", leftT: "", rightT: "", cross: "" } as any
const w = (s: string) => Bun.stringWidth(s)
const tone = (c: Theme, t: Tone) => c[t]

// ── status ──────────────────────────────────────────────────────────────────────────────────────────────────────

/** The mark of a state, two cells wide. Work that is going on right now moves; a record of it does not. */
export function Mark({ state, live }: { state: State; live?: boolean }) {
  const c = useTheme()
  const s = STATE[state]
  return <box width={2} flexShrink={0}>{state === "running" && live ? <Spinner tone="agent" /> : <text fg={tone(c, s.tone)} selectable={false}>{s.glyph}</text>}</box>
}
/** A state in words, with its mark: "✓ finished". */
export function Status({ state, label, live }: { state: State; label?: string; live?: boolean }) {
  const c = useTheme()
  return <box flexDirection="row" flexShrink={0} height={1}><Mark state={state} live={live} /><text fg={tone(c, STATE[state].tone)} wrapMode="none" selectable={false}>{label ?? STATE[state].word}</text></box>
}

// ── containers ──────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Cards drawn as frames with rounded corners, their heading in the top edge (kit/section.ts): the Board says so
 * where it has the room. A framed card has an edge at both sides where a card has a bar at one, so it is drawn one
 * column wider than the `width` it is given, and what is inside it keeps `cardInner(width)`: the pane that asks for
 * frames gives its cards one column less. Framed cards stand edge to edge with no row kept clear between them,
 * which is the row their bottom edge takes.
 */
export const FramedCards = createContext(false)
/**
 * Where a card that is a frame can be closed: the headings of the cards that are closed, and how one is closed. The
 * Board sets it. A closed card is not drawn, and a card that can be closed has the mark for it at the right end of
 * its upper edge, as a pane has.
 */
export const CardClose = createContext<{ closed: Set<string>; close: (title: string) => void } | undefined>(undefined)

/** The width left inside a card of this width. */
export const cardInner = (width: number) => Math.max(8, width - 3)

/**
 * What the heading row of a card shows at a width. The title always stays; the figure at the right stays while
 * the title has room beside it; the note takes what is left, and goes whole rather than as a stump.
 */
export function cardHead(width: number, { glyph, title, note, right, noteWhole }: { glyph?: string; title: string; note?: string; right?: string; /** The note is shown whole or not at all: the card says it elsewhere when it does not fit. */ noteWhole?: boolean }): { head: string; note: string; right: string } {
  const inner = cardInner(width)
  const head = (glyph ? glyph + " " : "") + title
  const rightText = right && w(right) + 2 + Math.min(w(head), 16) <= inner ? right : ""
  const room = inner - (rightText ? w(rightText) + 2 : 0)
  const shownHead = fit(head, room)
  const left = room - w(shownHead) - 2
  return { head: shownHead, note: note && left >= (noteWhole ? w(note) : Math.min(w(note), 16)) ? fit(note, left) : "", right: rightText }
}

/**
 * A card: something Rogue Scientist is showing as one thing, set off from the prose around it. A bar in the colour of what
 * it is about, a heading that says what it is, and whatever belongs to it. Cards are the same wherever they appear.
 */
export function Card({ id, kind = "agent", glyph, mark, title, note, right, noteWhole, width, selected, onPress, tight, children }: {
  id?: string; kind?: Tone; glyph?: string; title: string; note?: string; right?: string; noteWhole?: boolean; width: number; selected?: boolean; onPress?: () => void
  /** The colour of the icon where the card is a frame: each kind of card has its own. Without it the icon has the colour of what the card is about. */
  mark?: Tone
  /** Directly under another card of one row, with no row kept clear between them. */
  tight?: boolean; children?: ReactNode
}) {
  const c = useTheme()
  const framed = useContext(FramedCards), closing = useContext(CardClose)
  if (framed && closing?.closed.has(title)) return null
  if (framed) {
    const W = width + 1, head = (glyph ? glyph + " " : "") + title
    // the mark that closes the card takes four columns of the edge: "─ × ─╮"
    const marked = !!closing && W >= 24
    const top = sectionTop(head + (note ? "  " + note : ""), right, marked ? W - 4 : W)
    // the heading in the colour of what the card is about, what is noted beside it quieter
    const lead = glyph && top.title.startsWith(glyph + " ") ? glyph + " " : ""
    const named = top.title.slice(lead.length, head.length), noted = top.title.slice(head.length)
    // the chosen card has the lighter edge, and no colour
    const edge = selected ? c.muted : c.border
    return <box id={id} width={W} flexShrink={0}
      {...(onPress ? { onMouseDown: (e: any) => { if (e.button === 0) { e.stopPropagation(); onPress() } } } : {})}>
      <box height={1} flexShrink={0} flexDirection="row">
        <text wrapMode="none" selectable={false} height={1} flexShrink={0}>
          <span fg={edge}>{top.open}</span>{lead ? <span fg={tone(c, mark ?? (kind === "muted" ? "agent" : kind))}>{lead}</span> : null}<span fg={kind === "good" ? c.good : c.accent} attributes={BOLD}>{named}</span><span fg={c.muted}>{noted}</span><span fg={edge}>{top.rule}</span><span fg={c.faint}>{top.right}</span><span fg={edge}>{marked ? (top.right ? " ─" : "─") : top.close}</span>
        </text>
        {marked ? <box width={3} height={1} flexShrink={0} onMouseDown={(e: any) => { if (e.button === 0) { e.stopPropagation(); closing!.close(title) } }}><text wrapMode="none" selectable={false} fg={c.muted}>{" × "}</text></box> : null}
        {marked ? <text wrapMode="none" selectable={false} flexShrink={0} fg={edge}>─╮</text> : null}
      </box>
      <box flexShrink={0} border={["left", "right"]} borderColor={edge} paddingLeft={1} paddingRight={1}>{children}</box>
      <text wrapMode="none" selectable={false} height={1} flexShrink={0} fg={edge}>{sectionBottom(W)}</text>
    </box>
  }
  const { head: shownHead, note: shownNote, right: rightText } = cardHead(width, { glyph, title, note, right, noteWhole })
  return <box id={id} flexShrink={0} marginTop={tight ? 0 : 1} backgroundColor={c.panel} border={["left"]} borderColor={tone(c, kind)} paddingLeft={1} paddingRight={1} customBorderChars={BAR}
    {...(onPress ? { onMouseDown: (e: any) => { if (e.button === 0) { e.stopPropagation(); onPress() } } } : {})}>
    <box flexDirection="row" height={1} flexShrink={0} backgroundColor={selected ? c.raised : undefined}>
      <text wrapMode="none" selectable={false} flexGrow={1} flexShrink={1}><span fg={tone(c, kind)} attributes={BOLD}>{shownHead}</span>{shownNote ? <span fg={c.muted}>{"  " + shownNote}</span> : null}</text>
      {rightText ? <text wrapMode="none" selectable={false} flexShrink={0} fg={c.faint}>{" " + rightText}</text> : null}
    </box>
    {children}
  </box>
}

/** The line under folded content that says how much more there is, and the one under opened content that says how to close it. */
export function FoldCue({ hidden, open, width, selected, what = "lines", closed }: { hidden: number; open: boolean; width: number; selected?: boolean; what?: string; /** What the closed cue says, when it is not a count of lines. */ closed?: string }) {
  const c = useTheme()
  const text = open ? "▾ click or Enter to fold" : closed ?? `▸ ${hidden} more ${what} · click or Enter to read all`
  return <text fg={selected ? c.text : c.faint} bg={selected ? c.raised : undefined} wrapMode="none" selectable={false}>{fit(text, Math.max(8, width))}</text>
}

/** Text that is shown in part until it is opened. The rows are laid out here, so what is cut is cut at a row. */
export function FoldedText({ text, width, open, at, selected, color, italic }: { text: string; width: number; open: boolean; at: FoldAt; selected?: boolean; color?: string; italic?: boolean }) {
  const c = useTheme()
  const all = wrapText(text, width), f = fold(all, open, at)
  return <box flexShrink={0}>
    {f.rows.map((row, i) => <text key={i} fg={color ?? c.text} attributes={italic ? ITALIC : 0} wrapMode="none">{row || " "}</text>)}
    {f.folds ? <FoldCue hidden={f.hidden} open={open} width={width} selected={selected} /> : null}
  </box>
}

// ── trees ───────────────────────────────────────────────────────────────────────────────────────────────────────

/** A tree of agents, tasks or steps: who works for whom, how each stands, and one figure for each. */
export function Tree({ nodes, width, live }: { nodes: TreeNode[]; width: number; live?: boolean }) {
  const c = useTheme()
  const rows = treeRows(nodes, width), { head } = treeColumns(rows)
  const rightW = Math.max(0, ...rows.map(r => w(r.right)))
  return <box flexShrink={0}>
    {rows.map(r => {
      const used = w(r.guide) + 2 + w(r.name) + (r.detail ? 3 + w(r.detail) : 0)
      const noteRoom = Math.max(0, width - head - 2 - (rightW ? rightW + 2 : 0))
      return <box key={r.key} flexDirection="row" height={1} flexShrink={0}>
        {r.guide ? <text fg={c.faint} wrapMode="none" selectable={false} flexShrink={0}>{r.guide}</text> : null}
        {r.state ? <Mark state={r.state} live={live} /> : <box width={2} flexShrink={0}><text fg={c.accent} selectable={false}>◆</text></box>}
        <text wrapMode="none" flexShrink={0}>
          <span fg={c.text} attributes={r.depth === 0 ? BOLD : 0}>{r.name}</span>
          {r.detail ? <span fg={c.faint}>{" · " + r.detail}</span> : null}
          {r.note ? <span fg={c.muted}>{" ".repeat(Math.max(0, head - used) + 2) + padTo(r.note, noteRoom)}</span> : rightW ? <span>{" ".repeat(Math.max(0, head - used) + 2 + noteRoom)}</span> : null}
          {r.right || rightW ? <span fg={c.faint}>{"  " + " ".repeat(Math.max(0, rightW - w(r.right))) + r.right}</span> : null}
        </text>
      </box>
    })}
  </box>
}

// ── tasks ───────────────────────────────────────────────────────────────────────────────────────────────────────

/** Steps and how each stands. A step that is done recedes; the one being worked on stands out. */
export function Checklist({ items, width, live }: { items: Array<{ label: string; state: State; note?: string }>; width: number; live?: boolean }) {
  const c = useTheme()
  return <box flexShrink={0}>
    {items.map((it, i) => {
      const note = it.note && w(it.note) + 12 < width ? it.note : ""
      const fg = it.state === "running" ? c.text : it.state === "failed" ? c.error : it.state === "blocked" || it.state === "waiting" ? c.warn : c.muted
      return <box key={i} flexDirection="row" height={1} flexShrink={0}>
        <Mark state={it.state} live={live} />
        <text wrapMode="none" flexGrow={1} flexShrink={1} fg={fg} attributes={it.state === "running" ? BOLD : 0}>{fit(it.label, Math.max(4, width - 2 - (note ? w(note) + 2 : 0)))}</text>
        {note ? <text wrapMode="none" flexShrink={0} fg={c.faint} selectable={false}>{" " + note}</text> : null}
      </box>
    })}
  </box>
}

/** How far a countable piece of work is: a bar and the count it stands for. The bar is never without its figures. */
export function Progress({ label, done, total, width }: { label: string; done: number; total: number; width: number }) {
  const c = useTheme()
  const count = `${done} / ${total}`
  const cells = Math.max(6, Math.min(28, width - w(count) - 2 - Math.min(w(label), Math.floor(width / 2)) - 2))
  const filled = progressCells(done, total, cells)
  // the label takes what it needs and no more, so the bar sits beside what it measures
  const labelRoom = Math.min(w(label), Math.max(0, width - cells - w(count) - 4))
  return <text wrapMode="none" flexShrink={0} selectable={false}>
    {labelRoom >= 4 ? <span fg={c.text}>{padTo(label, labelRoom) + "  "}</span> : null}
    <span bg={done >= total ? c.good : c.accent}>{" ".repeat(filled)}</span><span bg={c.raised}>{" ".repeat(cells - filled)}</span>
    <span fg={c.muted}>{"  " + count}</span>
  </text>
}

// ── figures and tables ──────────────────────────────────────────────────────────────────────────────────────────

/** A few figures that sum something up, each over what it counts. */
export function Metrics({ items, width }: { items: Metric[]; width: number }) {
  const c = useTheme()
  return <box flexShrink={0}>
    {metricRows(items, width).map((row, r) => <box key={r} flexDirection="row" flexShrink={0} gap={4} marginTop={r ? 1 : 0}>
      {row.map((m, i) => <box key={i} flexShrink={0}>
        <text fg={m.tone ? tone(c, m.tone) : c.text} attributes={BOLD} wrapMode="none">{m.value}</text>
        <text fg={c.faint} wrapMode="none">{m.label}</text>
        {m.trend?.length ? <text fg={m.tone ? tone(c, m.tone) : c.agent} wrapMode="none" selectable={false}>{sparkline(m.trend, TREND_CELLS)}</text> : null}
      </box>)}
    </box>)}
  </box>
}

/** Rows and columns. A column of figures is set to the right; a cell too long for its column continues under itself, so nothing is cut. */
export function Table({ columns, rows, width }: { columns: string[]; rows: string[][]; width: number }) {
  const c = useTheme()
  const t = tableLines(columns, rows, width)
  return <box flexShrink={0}>
    {t.head.map((line, k) => <text key={`h${k}`} fg={c.muted} attributes={BOLD} wrapMode="none">{line}</text>)}
    <text fg={c.border} wrapMode="none" selectable={false}>{t.rule}</text>
    {t.rows.map((lines, i) => <box key={i} flexShrink={0} marginTop={t.tall && i ? 1 : 0}>{lines.map((line, k) => <text key={k} fg={c.text} wrapMode="none">{line}</text>)}</box>)}
  </box>
}

/** A labelled row whose value may run over several lines. */
function Field({ label, children, labelWidth }: { label: string; children: ReactNode; labelWidth: number }) {
  const c = useTheme()
  return <box flexDirection="row" flexShrink={0}>
    <text fg={c.faint} wrapMode="none" selectable={false} width={labelWidth} flexShrink={0}>{label}</text>
    <box flexGrow={1} flexShrink={1} minWidth={0}>{children}</box>
  </box>
}

// ── charts ──────────────────────────────────────────────────────────────────────────────────────────────────────

/** The colour of each line of a chart, in order. Each line is also named, so the colour is never the only way to tell. */
const SERIES: Tone[] = ["agent", "accent", "good", "warn"]

/** Values compared by length: a bar for each, measured from zero, with its figure beside it. */
export function Bars({ items, unit, width }: { items: Bar[]; unit?: string; width: number }) {
  const c = useTheme()
  const b = barRows(items, width, unit)
  return <box flexShrink={0}>
    {b.rows.map((r, i) => <text key={i} wrapMode="none" selectable={false}>
      <span fg={c.text}>{padTo(r.label, b.labelW)}</span>
      {b.barW ? <><span>{"  "}</span><span bg={c.agent}>{" ".repeat(r.cells)}</span><span bg={c.raised}>{" ".repeat(b.barW - r.cells)}</span></> : null}
      <span fg={c.muted}>{"  " + " ".repeat(Math.max(0, b.valueW - w(r.value))) + r.value}</span>
    </text>)}
  </box>
}

/**
 * Lines over a run of values. The top and the bottom of the picture are the largest and the smallest value, and
 * both are written at the left, so the scale is read and not assumed. Under it: how many values, and which line is which.
 */
export function Plot({ series, x, y, width, height = 8, count, maxCols = 72 }: {
  series: Series[]; x?: string; y?: string; width: number; height?: number
  /** How many values the longest line stands for, when the lines handed over are a thinned picture of more. */
  count?: number; maxCols?: number
}) {
  const c = useTheme()
  const probe = plotRows(series, 8, height)
  const [top, bottom] = scaleEnds(probe.hi, probe.lo)
  const gutter = Math.max(w(top), w(bottom)) + 1
  const cols = Math.max(8, Math.min(maxCols, width - gutter - 1))
  const p = plotRows(series, cols, height)
  const named = series.filter(s => s.name)
  const points = count ?? p.points
  const under = [x ?? "", `${points.toLocaleString("en-US")} ${points === 1 ? "value" : "values"}`].filter(Boolean).join(" · ")
  return <box flexShrink={0}>
    {y ? <text fg={c.faint} wrapMode="none" selectable={false}>{fit(y, width)}</text> : null}
    {p.rows.map((row, r) => <text key={r} wrapMode="none" selectable={false}>
      <span fg={c.faint}>{(r === 0 ? top : r === p.rows.length - 1 ? bottom : "").padStart(gutter - 1) + " "}</span>
      <span fg={c.border}>{r === p.rows.length - 1 ? "└" : "│"}</span>
      {row.map((run, k) => <span key={k} fg={run.series < 0 ? c.faint : tone(c, SERIES[run.series % SERIES.length]!)}>{run.text}</span>)}
    </text>)}
    <text fg={c.faint} wrapMode="none" selectable={false}>{" ".repeat(gutter + 1) + fit(under, Math.max(4, width - gutter - 1))}</text>
    {named.length > 1 || (named.length === 1 && series.length === 1 && named[0]!.name) ? <text wrapMode="none" selectable={false}>
      <span>{" ".repeat(gutter + 1)}</span>
      {series.map((s, i) => (s.name ? <span key={i} fg={tone(c, SERIES[i % SERIES.length]!)}>{`● ${s.name}   `}</span> : null))}
    </text> : null}
  </box>
}

/** The shape of a run of values in one row, with the range it covers written beside it. */
export function Sparkline({ values, label, width }: { values: number[]; label?: string; width: number }) {
  const c = useTheme()
  const v = values.filter(Number.isFinite)
  const range = v.length ? `${figure(Math.min(...v))} to ${figure(Math.max(...v))}` : ""
  const cells = Math.max(4, Math.min(40, width - w(range) - (label ? Math.min(w(label), Math.floor(width / 3)) + 2 : 0) - 2))
  const labelW = label ? Math.min(w(label), Math.floor(width / 3)) : 0
  return <text wrapMode="none" selectable={false}>
    {label ? <span fg={c.text}>{padTo(label, labelW) + "  "}</span> : null}
    <span fg={c.agent}>{sparkline(values, cells)}</span>
    {range ? <span fg={c.faint}>{"  " + range}</span> : null}
  </text>
}

// ── decisions ───────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * What was decided and why: the choice, the reason given for it, what else was considered, and what had to hold.
 * Every part is what the one who decided said. A part that was not given is not shown.
 */
export function Decision({ selected, reason, alternatives = [], constraints = [], width }: { selected: string; reason?: string; alternatives?: Array<{ option: string; why?: string }>; constraints?: string[]; width: number }) {
  const c = useTheme()
  const narrow = width < 44, label = narrow ? 0 : 13
  const row = (name: string, body: ReactNode) => (narrow ? <box flexShrink={0}><text fg={c.faint} wrapMode="none" selectable={false}>{name}</text><box paddingLeft={2}>{body}</box></box> : <Field label={name} labelWidth={label}>{body}</Field>)
  return <box flexShrink={0}>
    {row("Chosen", <text fg={c.text} attributes={BOLD} wrapMode="word">{selected}</text>)}
    {reason ? row("Reason", <text fg={c.text} wrapMode="word">{reason}</text>) : null}
    {alternatives.length ? row("Not chosen", <box flexShrink={0}>{alternatives.map((a, i) => <text key={i} wrapMode="word"><span fg={c.muted}>{a.option}</span>{a.why ? <span fg={c.faint}>{" · " + a.why}</span> : null}</text>)}</box>) : null}
    {constraints.length ? row("Had to hold", <box flexShrink={0}>{constraints.map((k, i) => <text key={i} fg={c.muted} wrapMode="word">{k}</text>)}</box>) : null}
  </box>
}

// ── the brief of a piece of work ────────────────────────────────────────────────────────────────────────────────

const FOUND: Record<FindingStatus, { glyph: string; tone: Tone; word: string }> = {
  hypothesis: { glyph: "?", tone: "warn", word: "a guess" },
  observed: { glyph: "•", tone: "agent", word: "seen once" },
  verified: { glyph: "✓", tone: "good", word: "checked" },
  refuted: { glyph: "✗", tone: "error", word: "ruled out" },
}
/**
 * What is being solved and how the work stands, as its agent wrote it: the problem, how it is measured, what there
 * is to work with, each way that is tried with its reason and how it stands, what was left aside and why, what was
 * found (a guess, something seen once, something checked, something ruled out: each marked as what it is, with
 * where the evidence is), what comes next, and why the work stopped. A part that was not given is not shown.
 * `short`: for a place with few rows, the problem, the ways and the findings only.
 */
/** Parts of one text, each in its own colour, as the rows of a width. Broken only at spaces: a number is never cut in two. */
function Wrapped({ parts: given, width }: { parts: Array<{ text: string; fg: string; attributes?: number }>; width: number }) {
  // one paragraph: a line break or a tab inside a part would move every position after it
  const parts = given.map(p => ({ ...p, text: p.text.replace(/\s*\n\s*/g, " ").replace(/\t/g, "  ") }))
  const all = parts.map(p => p.text).join("")
  let at = 0
  const rows = wrapText(all, width).map((line, row) => {
    // a row after the first does not begin with the space that stood between two words or two parts
    const from = at + (row ? line.length - line.trimStart().length : 0), to = (at += line.length)
    let seen = 0
    return parts.flatMap((p, i) => {
      const lo = Math.max(from, seen), hi = Math.min(to, (seen += p.text.length))
      return hi > lo ? [<span key={i} fg={p.fg} attributes={p.attributes ?? 0}>{all.slice(lo, hi)}</span>] : []
    })
  })
  return <box flexShrink={0}>{rows.map((spans, i) => <text key={i} wrapMode="none">{spans}</text>)}</box>
}
export function BriefView({ brief, width, live, short, core, pending, baselineKnown, agent = "the agent" }: { brief: Brief; width: number; live?: boolean; short?: boolean; /** The number to beat as the score file has it, shown while the brief names none. */ baselineKnown?: string; /** What is measured and the number to beat are rows from the start: without a value yet they say "pending". */ pending?: boolean; /** Only what the work is about (the problem, what is measured, the number to beat, the budget, the data): on the Board the attempts are the list beside it and what was found is the agent's own words in the chat, and said a second time here they pushed the score off the screen. */ core?: boolean; /** Who wrote the brief: a finding it calls verified was checked by it, not by Rogue Scientist, and says so. */ agent?: string }) {
  const c = useTheme()
  const narrow = width < 50, label = narrow ? 0 : 11
  const room = Math.max(8, narrow ? width - 2 : width - label), marked = Math.max(8, room - 2)
  const row = (name: string, body: ReactNode) => (narrow ? <box flexShrink={0}><text fg={c.faint} wrapMode="none" selectable={false}>{name}</text><box paddingLeft={2}>{body}</box></box> : <Field label={name} labelWidth={label}>{body}</Field>)
  const said = (text: string, fg: string) => <Wrapped parts={[{ text, fg }]} width={room} />
  const lines = (items: string[], fg: string) => <box flexShrink={0}>{items.map((t, i) => <Wrapped key={i} parts={[{ text: t, fg }]} width={room} />)}</box>
  return <box flexShrink={0}>
    {row("Problem", said(brief.problem, c.text))}
    {brief.measure ? row("Measured", said(brief.measure, c.text)) : pending ? row("Measured", said("pending", c.faint)) : null}
    {brief.baseline ? row("Baseline", said(brief.baseline, c.text)) : baselineKnown ? row("Baseline", said(baselineKnown, c.text)) : pending ? row("Baseline", said("pending", c.faint)) : null}
    {brief.budget && !short ? row("Budget", said(brief.budget, c.muted)) : null}
    {brief.data.length && !short ? row("Data", lines(brief.data, c.muted)) : null}
    {brief.approaches.length && !core ? row("Trying", <box flexShrink={0}>{brief.approaches.map((a, i) => <box key={i} flexDirection="row" flexShrink={0}>
      <Mark state={a.state} live={live} />
      <Wrapped width={marked} parts={[
        { text: a.name, fg: a.state === "done" ? c.muted : c.text, attributes: a.state === "running" ? BOLD : 0 },
        ...(a.by ? [{ text: "  " + a.by, fg: c.agent }] : []),
        ...(a.why && !short ? [{ text: "  " + a.why, fg: c.faint }] : []),
      ]} />
    </box>)}</box>) : null}
    {brief.rejected.length && !short && !core ? row("Left aside", <box flexShrink={0}>{brief.rejected.map((r, i) => <Wrapped key={i} width={room} parts={[{ text: r.option, fg: c.muted }, ...(r.why ? [{ text: "  " + r.why, fg: c.faint }] : [])]} />)}</box>) : null}
    {brief.findings.length && !core ? row("Found", <box flexShrink={0}>{brief.findings.map((f, i) => <box key={i} flexDirection="row" flexShrink={0}>
      <box width={2} flexShrink={0}><text fg={tone(c, FOUND[f.status].tone)} selectable={false}>{FOUND[f.status].glyph}</text></box>
      <Wrapped width={marked} parts={[
        { text: f.text, fg: f.status === "refuted" ? c.muted : c.text },
        // the two words of a status stay on one row
        { text: "  " + (f.status === "verified" ? `${FOUND[f.status].word} by ${agent}` : FOUND[f.status].word).replace(/ /g, "\u00a0"), fg: tone(c, FOUND[f.status].tone) },
        ...(f.evidence && !short ? [{ text: "  " + f.evidence, fg: c.faint }] : []),
      ]} />
    </box>)}</box>) : null}
    {brief.next.length && !short && !core ? row("Next", lines(brief.next, c.muted)) : null}
    {brief.stopped ? row("Stopped", said(brief.stopped, c.warn)) : null}
  </box>
}
/**
 * A brief where it was handed over, in the conversation: nothing. The reply above it has just said the same in
 * sentences, the whole of the latest brief stands at the top of the Board, and what it adds (ways tried, findings)
 * is the list of attempts there. In the chat it was one more row after every answer (the person saw no need for it).
 */
function BriefNote(_: { block: Brief; width: number; tight?: boolean }) {
  return null
}

// ── results ─────────────────────────────────────────────────────────────────────────────────────────────────────

const CHANGE = { created: { glyph: "+", tone: "good" as Tone }, modified: { glyph: "±", tone: "agent" as Tone }, deleted: { glyph: "−", tone: "error" as Tone } }
/** Files that came out of the work: which, what happened to each, and by how much where that is known. */
export function Artifacts({ files, width, max = 8 }: { files: Array<{ path: string; change: FileChange["change"]; added?: number; removed?: number; note?: string }>; width: number; max?: number }) {
  const c = useTheme()
  const shown = files.slice(0, max)
  const stat = (f: (typeof files)[number]) => (f.note ? f.note : [f.added ? `+${f.added}` : "", f.removed ? `−${f.removed}` : ""].filter(Boolean).join(" "))
  const statW = Math.max(0, ...shown.map(f => w(stat(f))))
  const pathW = Math.max(8, Math.min(Math.max(...shown.map(f => w(f.path)), 8), width - 2 - 10 - (statW ? statW + 2 : 0)))
  const keepWord = width >= pathW + 2 + 10 + (statW ? statW + 2 : 0)
  return <box flexShrink={0}>
    {shown.map((f, i) => {
      // the end of a path is the file's name, so that is the end that stays
      const path = w(f.path) <= pathW ? f.path : "…" + [...f.path].slice(-(pathW - 1)).join("")
      return <text key={i} wrapMode="none">
        <span fg={tone(c, CHANGE[f.change].tone)}>{CHANGE[f.change].glyph + " "}</span>
        <span fg={c.text}>{padTo(path, pathW)}</span>
        {keepWord ? <span fg={c.muted}>{"  " + padTo(f.change, 8)}</span> : null}
        {stat(f) ? <span fg={c.faint}>{"  " + stat(f)}</span> : null}
      </text>
    })}
    {files.length > shown.length ? <text fg={c.faint} wrapMode="none" selectable={false}>{`… ${files.length - shown.length} more`}</text> : null}
  </box>
}

// ── content an agent handed over as data ────────────────────────────────────────────────────────────────────────

/** A title as a heading shows it: an agent's long dash is a colon here, as everywhere in Rogue Scientist's own words. */
const shownTitle = (title: string) => title.replace(/\s+[\u2014\u2013]\s+/g, ": ")
/**
 * Something handed over that is shown elsewhere, as one row where it was handed over: its mark, what it is called,
 * how much it holds, and where the whole of it is. A row among the rows of the conversation, with no band behind it:
 * two bands after every answer, and a third for the turn, made the end of each turn the loudest part of it.
 */
function StubRow({ glyph, title, note, right, width, tight, onPress }: { glyph: string; title: string; note: string; right: string; width: number; tight?: boolean; onPress: () => void }) {
  const c = useTheme()
  const room = Math.max(8, width - 1), head = glyph + " "
  const side = w(head + title) + 2 + w(right) <= room ? right : ""
  const left = room - w(head) - (side ? w(side) + 2 : 0)
  const name = fit(title, left), said = note && left - w(name) - 2 >= Math.min(w(note), 12) ? fit(note, left - w(name) - 2) : ""
  return <box flexShrink={0} marginTop={tight ? 0 : 1} height={1} flexDirection="row" onMouseDown={(e: any) => { if (e.button === 0) { e.stopPropagation(); onPress() } }}>
    <text wrapMode="none" selectable={false} flexGrow={1} flexShrink={1}><span fg={c.accent}>{head}</span><span fg={c.text}>{name}</span>{said ? <span fg={c.faint}>{"  " + said}</span> : null}</text>
    {side ? <text wrapMode="none" selectable={false} flexShrink={0} fg={c.faint}>{" " + side}</text> : null}
  </box>
}
/** What stands at the right of a one-row card, when the whole title fits beside it: the title is what the row is for. */
const roomFor = (width: number, head: string, right: string) => (w(head) + 2 + w(right) <= cardInner(width) ? right : undefined)
const LIVE_TITLE = { table: "Table", metrics: "Figures", checklist: "Steps", decision: "Decision", artifacts: "Files", tree: "Structure", board: "Board", brief: "Brief" }
/**
 * A board where it was handed over, in the reply: what it is made of, one line for each panel. The board itself is
 * drawn in a pane of its own, from the files it names, and keeps changing there; a reply is a record and does not.
 */
function BoardNote({ block, width, tight }: { block: Extract<Block, { type: "board" }>; width: number; tight?: boolean }) {
  const c = useTheme()
  const inner = cardInner(width)
  // One row, as for a brief: what each panel is made of is read on the board itself, and a click lists it here.
  const [open, setOpen] = useState(false)
  const n = block.panels.length
  const left = (block.left ?? []).map(l => <text key={`left-${l.panel}`} fg={c.warn} wrapMode="word">{`Left out: ${l.why}`}</text>)
  if (!open) return <box flexShrink={0}>
    <StubRow glyph="▦" title={shownTitle(block.title ?? "Board")} note={`${n} ${n === 1 ? "panel" : "panels"}`} right="in the board pane" width={width} tight={tight} onPress={() => setOpen(true)} />
    {left.length ? <box paddingLeft={2} flexShrink={0}>{left}</box> : null}
  </box>
  return <Card kind="accent" glyph="▦" title={shownTitle(block.title ?? "Board")} right={roomFor(width, "▦ " + shownTitle(block.title ?? "Board"), "click to fold")} width={width} tight={tight} onPress={() => setOpen(false)}>
    {block.panels.map((p, i) => <text key={i} fg={c.muted} wrapMode="none">{fit(panelLine(p), inner)}</text>)}
    {left}
  </Card>
}
/** What stands in for a block of which nothing can be shown yet. */
export function Arriving({ width }: { width: number }) {
  const c = useTheme()
  return <box flexShrink={0} marginTop={1} flexDirection="row" height={1} width={Math.max(8, width)}><box width={2} flexShrink={0}><Spinner tone="agent" /></box><text fg={c.faint} wrapMode="none" selectable={false}>drawing</text></box>
}

/** Under a block that failed its checks and so stayed the code it is: why. */
function Refused({ reason, what }: { reason: string; what?: string }) {
  const c = useTheme()
  // data for a block is not shown as written: the row says what it was meant as, and why it is not drawn
  const an = what && /^[aeiou]/.test(what) ? "An" : "A"
  return <text fg={c.faint} wrapMode="word" selectable={false}>{what ? `◇ ${an} ${what} the agent handed over is not drawn: ${reason}` : `↑ shown as written, not drawn: ${reason}`}</text>
}

/** One block, drawn with the component its type calls for. `live`: it is still arriving, and what is shown is what has arrived. */
export function BlockView({ block, width, live, tight }: { block: Block; width: number; live?: boolean; /** A brief or a board directly under another: the two rows stand together. */ tight?: boolean }) {
  const inner = cardInner(width)
  if (block.type === "bars") return <Card kind="muted" title={block.title ?? "Chart"} right={live ? "still arriving" : undefined} width={width}><Bars items={block.items} unit={block.unit} width={inner} /></Card>
  if (block.type === "plot") return <Card kind="muted" title={block.title ?? "Chart"} right={live ? "still arriving" : undefined} width={width}><Plot series={block.series} x={block.x} y={block.y} width={inner} /></Card>
  if (live) return <BlockView block={{ ...block, title: `${block.type === "progress" ? "Progress" : block.title ?? LIVE_TITLE[block.type]} · still arriving` } as Block} width={width} />
  switch (block.type) {
    case "table": return <Card kind="muted" title={block.title ?? "Table"} width={width}><Table columns={block.columns} rows={block.rows} width={inner} /></Card>
    case "metrics": return <Card kind="muted" title={block.title ?? "Figures"} width={width}><Metrics items={block.items} width={inner} /></Card>
    case "checklist": return <Card kind="muted" title={block.title ?? "Steps"} right={`${block.items.filter(i => i.state === "done").length} of ${block.items.length} done`} width={width}><Checklist items={block.items} width={inner} /></Card>
    case "progress": return <Card kind="muted" title="Progress" width={width}><Progress label={block.label} done={block.done} total={block.total} width={inner} /></Card>
    case "decision": return <Card kind="accent" glyph="◆" title={block.title ?? "Decision"} width={width}><Decision selected={block.selected} reason={block.reason} alternatives={block.alternatives} constraints={block.constraints} width={inner} /></Card>
    case "artifacts": return <Card kind="muted" title={block.title ?? "Files"} width={width}><Artifacts files={block.files} width={inner} /></Card>
    case "tree": return <Card kind="muted" title={block.title ?? "Structure"} width={width}><Tree nodes={block.nodes} width={inner} /></Card>
    case "brief": return <BriefNote block={block} width={width} tight={tight} />
    case "board": return <BoardNote block={block} width={width} tight={tight} />
  }
}

/**
 * An agent's reply: Markdown, with any blocks it handed over as data drawn as components. A block is drawn while
 * it is being written: what has arrived and passed its checks is shown, and it grows as the rest comes in. The
 * moment a block turns out not to be one, it is the text it always was.
 */
export function RichText({ content, streaming, width, oldBoard, oldBrief }: { content: string; streaming?: boolean; width: number; /** The board in this text has been replaced by a later one: the row that points to it is left out. */ oldBoard?: boolean; /** So has its brief. */ oldBrief?: boolean }) {
  if (!content.includes("```roguescientist") && !(streaming && content.endsWith("`"))) return <Markdown content={content} streaming={streaming} width={width} />
  const parts = splitBlocks(content, streaming).filter(p => !(p.kind === "block" && ((oldBoard && p.block.type === "board") || (oldBrief && p.block.type === "brief"))))
  const stub = (k: number) => { const p = parts[k]; return p?.kind === "block" && (p.block.type === "brief" || p.block.type === "board") }
  // a card keeps a row clear above itself; prose that follows one needs the same, or it reads as part of the card
  return <>{parts.map((p, i) => (p.kind === "text" ? <box key={i} flexShrink={0} marginTop={i ? 1 : 0}><Markdown content={p.text} streaming={streaming && i === parts.length - 1} width={width} /></box>
    : p.kind === "block" ? <BlockView key={i} block={p.block} width={width} tight={stub(i) && (i === 0 || stub(i - 1))} />
    : p.kind === "refused" ? <Refused key={i} reason={p.reason} what={p.what} />
    : p.block ? <BlockView key={i} block={p.block} width={width} live /> : <Arriving key={i} width={width} />))}</>
}
