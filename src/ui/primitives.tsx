import { useEffect, useMemo, useRef, useState } from "react"
import type { ReactNode } from "react"
import { SyntaxStyle, TextAttributes } from "@opentui/core"
import type { KeyEvent, InputRenderable } from "@opentui/core"
import { useRenderer } from "@opentui/react"
import cells from "../../assets/roguescientist.cells.json"
import { plain, useActive, useTheme } from "./context"
import type { Theme } from "./theme"
import { wrapSpans } from "./request-text"

export const clamp = (x: number, min: number, max: number) => Math.max(min, Math.min(x, max))
export const BOLD = TextAttributes.BOLD
export const DIM = TextAttributes.DIM
export const ITALIC = TextAttributes.ITALIC
export const UNDERLINE = TextAttributes.UNDERLINE

/** Truncate to a display width, with an ellipsis. */
export function crop(value: string, width: number): string {
  if (width <= 0) return ""
  if (Bun.stringWidth(value) <= width) return value
  let out = ""
  for (const ch of value) { if (Bun.stringWidth(out + ch) > width - 1) break; out += ch }
  return out + "…"
}
/** Keep the end of a path-like string visible. */
export function cropStart(value: string, width: number): string {
  if (width <= 0) return ""
  if (Bun.stringWidth(value) <= width) return value
  // built from the end by character and measured in columns: a slice counts neither wide characters nor emoji halves
  const chars = [...value]
  let out = ""
  for (let i = chars.length - 1; i >= 0; i--) { if (Bun.stringWidth(chars[i]! + out) > width - 1) break; out = chars[i]! + out }
  return "…" + out
}
/**
 * A row of hints for the room there is: as many whole parts as fit, the first ones first. Cutting such a row
 * at the edge leaves half a key name; leaving a part out leaves a row that is still true.
 */
export function fitParts(parts: Array<string | false | undefined>, width: number, sep = " · "): string {
  const all = parts.filter((p): p is string => !!p)
  for (let n = all.length; n > 0; n--) { const text = all.slice(0, n).join(sep); if (Bun.stringWidth(text) <= width) return text }
  return all.length ? crop(all[0]!, width) : ""
}
export const pad = (value: string, width: number) => { const c = crop(value, width); return c + " ".repeat(Math.max(0, width - Bun.stringWidth(c))) }
export const fuzzy = (query: string, text: string) => { const hay = text.toLowerCase(); return query.toLowerCase().trim().split(/\s+/).every(w => hay.includes(w)) }

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
/**
 * When something was said, as short as tells it: the time for today, the day for this year, the month for before that.
 * Nothing for a time that was never recorded; a time is not made up.
 */
export function clock(ts: number, now = Date.now()): string {
  if (!(ts > 1e12)) return ""
  const d = new Date(ts), n = new Date(now)
  if (d.toDateString() === n.toDateString()) return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`
  return d.getFullYear() === n.getFullYear() ? `${d.getDate()} ${MONTHS[d.getMonth()]}` : `${MONTHS[d.getMonth()]} ${d.getFullYear()}`
}
export function ago(ts: number, now = Date.now()): string {
  // a time that was never recorded (a history file whose dates cannot be read) is not an age of decades: nothing is said
  if (!(ts > 0)) return ""
  const s = Math.max(0, Math.floor((now - ts) / 1000))
  if (s < 60) return "now"
  if (s < 3600) return `${Math.floor(s / 60)}m`
  if (s < 86400) return `${Math.floor(s / 3600)}h`
  if (s < 86400 * 30) return `${Math.floor(s / 86400)}d`
  if (s < 86400 * 365) return `${Math.floor(s / (86400 * 30))}mo`
  return `${Math.floor(s / (86400 * 365))}y`
}
/**
 * A subagent's tokens, as it counts them. One that says what it wrote and what its context holds (Codex) is said the
 * way its lead's own line is ("3.7k out · 51k in context"); one that gives a single count (Claude Code) says that.
 */
export function subagentTokens(a: { tokens?: number; out?: number; context?: number }): string {
  const parts = [a.out !== undefined ? `${compact(a.out)} out` : "", a.context !== undefined ? `${compact(a.context)} in context` : ""].filter(Boolean)
  return parts.length ? parts.join(" · ") : a.tokens !== undefined ? `${compact(a.tokens)} tokens` : ""
}
export function compact(n: number | undefined): string {
  if (n === undefined) return ""
  if (n < 1000) return String(n)
  // the unit follows the rounded figure: 9,999 is "10k" and 999,999 is "1.0M", not "10.0k" and "1000k"
  if (n < 9950) return (n / 1000).toFixed(1) + "k"
  if (n < 999_500) return Math.round(n / 1000) + "k"
  return (n / 1_000_000).toFixed(1) + "M"
}

type Tone = keyof Pick<Theme, "text" | "muted" | "faint" | "accent" | "agent" | "good" | "warn" | "error">
export function T({ children, tone = "text", bold, italic, wrap = "none", width, bg }: { children: ReactNode; tone?: Tone; bold?: boolean; italic?: boolean; wrap?: "none" | "word" | "char"; width?: number; bg?: string }) {
  const c = useTheme()
  return <text fg={c[tone]} bg={bg} attributes={(bold ? BOLD : 0) | (italic ? ITALIC : 0)} wrapMode={wrap} width={width} flexShrink={0} selectable={wrap !== "none"}>{children}</text>
}

export function Button({ label, onPress, active, tone = "muted", hint, disabled }: { label: string; onPress: () => void; active?: boolean; tone?: Tone; hint?: string; disabled?: boolean }) {
  const c = useTheme()
  const [hover, setHover] = useState(false)
  const lit = hover && !disabled
  return <box flexShrink={0} height={1} paddingX={1} flexDirection="row" backgroundColor={active ? c.accent : lit ? c.raised : "transparent"}
    onMouseOver={() => setHover(true)} onMouseOut={() => setHover(false)}
    onMouseDown={e => { if (e.button === 0) { e.stopPropagation(); e.preventDefault(); if (!disabled) onPress() } }}>
    {hint ? <text selectable={false} fg={active ? c.bg : disabled ? c.faint : c.accent} attributes={BOLD}>{hint + " "}</text> : null}
    <text selectable={false} fg={active ? c.bg : disabled ? c.faint : lit ? c.text : c[tone]} attributes={active ? BOLD : 0} wrapMode="none">{label}</text>
  </box>
}

export function Rule({ color }: { color?: string }) {
  const c = useTheme()
  return <box height={1} flexShrink={0} border={["top"]} borderColor={color ?? c.border} />
}

/** Single-line search field used by every picker. */
export function SearchField({ value, onChange, placeholder, icon = "⌕", onSubmit }: { value: string; onChange: (v: string) => void; placeholder: string; icon?: string; onSubmit?: (v: string) => void }) {
  const c = useTheme()
  const active = useActive()
  return <box height={1} flexShrink={0} flexDirection="row" gap={1} paddingX={1}>
    <text fg={c.accent} selectable={false}>{icon}</text>
    <input focused={active} flexGrow={1} minWidth={1} value={value} onInput={onChange} onSubmit={onSubmit as any} placeholder={placeholder}
      placeholderColor={c.faint} textColor={c.text} focusedTextColor={c.text} cursorColor={c.accent}
      backgroundColor="transparent" focusedBackgroundColor="transparent" />
  </box>
}

export function listKeys(e: KeyEvent, index: number, length: number, set: (i: number) => void, page = 8, ends = false): boolean {
  const move = (d: number) => { e.preventDefault(); set(clamp(index + d, 0, Math.max(0, length - 1))); return true }
  if (plain(e, "up") || (e.ctrl && e.name === "p")) return move(-1)
  if (plain(e, "down") || (e.ctrl && e.name === "n")) return move(1)
  if (plain(e, "pageup")) return move(-page)
  if (plain(e, "pagedown")) return move(page)
  // Home and End go to the first and last row where the list has no text field: in one they move through what is typed
  if (ends && plain(e, "home")) return move(-length)
  if (ends && plain(e, "end")) return move(length)
  return false
}
/** First visible row so that `index` stays roughly centred in a window of `count`. */
export const windowStart = (index: number, count: number, total: number) => clamp(index - Math.floor(count / 2), 0, Math.max(0, total - count))

const SPIN = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"]
/** Braille spinner on a shared 10 fps tick. Costs nothing when not mounted. */
export function Spinner({ tone = "agent" }: { tone?: Tone }) {
  const c = useTheme()
  const [frame, setFrame] = useState(0)
  useEffect(() => { const t = setInterval(() => setFrame(f => (f + 1) % SPIN.length), 90); return () => clearInterval(t) }, [])
  return <text fg={c[tone]} selectable={false} flexShrink={0}>{SPIN[frame]}</text>
}

export type MascotSize = "medium" | "small"
const MASCOT = cells as Record<MascotSize, (string | null)[][]>
export const mascotRows = (size: MascotSize) => MASCOT[size].length
export const mascotCols = (size: MascotSize) => MASCOT[size][0]!.length

/** Runs of cells of one colour, so a row is a few spans and not one for each cell. */
function runs<T>(cells: T[]): Array<{ value: T; n: number }> {
  const out: Array<{ value: T; n: number }> = []
  for (const value of cells) { const last = out[out.length - 1]; if (last && last.value === value) last.n++; else out.push({ value, n: 1 }) }
  return out
}

/**
 * The Rogue Scientist character in square pixels: two text cells of one colour for each, drawn as spaces on a coloured
 * background. A background fills its cell in every terminal. Block glyphs do not: Apple Terminal takes them from
 * the font and draws them short of the cell, and a picture made of half blocks comes out in uneven stripes.
 */
export function Mascot({ size }: { size: MascotSize }) {
  const { bg } = useTheme()
  const rows = useMemo(() => MASCOT[size].map(row => runs(row)), [size])
  return <box flexShrink={0} width={mascotCols(size)} height={rows.length}>
    {rows.map((row, y) => <text key={y} wrapMode="none" selectable={false}>{row.map((cell, x) => <span key={x} bg={cell.value ?? bg}>{" ".repeat(cell.n)}</span>)}</text>)}
  </box>
}

// The first word of the name in solid letters five rows tall (SCIENTIST is the line under it), drawn as coloured backgrounds for the same reason as the character.
const NAME = [
  "██████    █████    ██████  ██   ██  ███████",
  "██   ██  ██   ██  ██       ██   ██  ██     ",
  "██████   ██   ██  ██  ███  ██   ██  █████  ",
  "██  ██   ██   ██  ██   ██  ██   ██  ██     ",
  "██   ██   █████    ██████   █████   ███████",
]
export const NAME_COLS = NAME[0]!.length, NAME_ROWS = NAME.length
export function BlockName({ color }: { color: string }) {
  const { bg } = useTheme()
  const rows = useMemo(() => NAME.map(line => runs([...line].map(ch => ch === "█"))), [])
  return <box flexShrink={0} width={NAME_COLS} height={NAME_ROWS}>
    {rows.map((row, y) => <text key={y} wrapMode="none" selectable={false}>{row.map((part, x) => <span key={x} bg={part.value ? color : bg}>{" ".repeat(part.n)}</span>)}</text>)}
  </box>
}

const styleCache = new WeakMap<object, Map<string, SyntaxStyle>>()
/** One SyntaxStyle per renderer and theme; they are native objects and must not be created per render. */
export function useSyntax(): SyntaxStyle {
  const renderer = useRenderer()
  const c = useTheme()
  return useMemo(() => {
    let byTheme = styleCache.get(renderer)
    if (!byTheme) styleCache.set(renderer, (byTheme = new Map()))
    let style = byTheme.get(c.name)
    if (!style) {
      style = SyntaxStyle.fromStyles({
        default: { fg: c.text },
        // a heading is styled by its level; the bare name is what the header row of a table uses
        "markup.heading": { fg: c.accent, bold: true },
        "markup.heading.1": { fg: c.accent, bold: true }, "markup.heading.2": { fg: c.accent, bold: true }, "markup.heading.3": { fg: c.text, bold: true },
        "markup.heading.4": { fg: c.text, bold: true }, "markup.heading.5": { fg: c.text, bold: true }, "markup.heading.6": { fg: c.text, bold: true },
        "markup.strong": { fg: c.text, bold: true },
        "markup.italic": { fg: c.text, italic: true },
        "markup.strikethrough": { fg: c.muted, strikethrough: true },
        "markup.raw": { fg: c.agent },
        "markup.link": { fg: c.agent },
        "markup.link.url": { fg: c.muted, underline: true },
        "markup.list": { fg: c.accent },
        "markup.quote": { fg: c.muted, italic: true },
        conceal: { fg: c.faint },
        keyword: { fg: c.accent }, string: { fg: c.good }, comment: { fg: c.faint, italic: true }, number: { fg: c.warn }, boolean: { fg: c.warn },
        function: { fg: c.agent }, type: { fg: c.warn }, constant: { fg: c.warn }, variable: { fg: c.text }, property: { fg: c.text },
        operator: { fg: c.muted }, punctuation: { fg: c.muted }, constructor: { fg: c.agent },
      } as any, renderer.nativeScene)
      byTheme.set(c.name, style)
    }
    return style
  }, [renderer, c])
}

export function Markdown({ content, streaming, width }: { content: string; streaming?: boolean; /** The columns it is drawn in, where that is known: its paragraphs are then broken at spaces, and a number or a file's name is not cut in two. */ width?: number }) {
  const c = useTheme()
  const syntax = useSyntax()
  // Each paragraph is handed to the library already broken into rows: left to break them itself it breaks after any
  // full stop, comma, slash or hyphen, so "25.616429442261904" ended one row with "25." (OpenCode, on the same
  // library, has the same cut). A paragraph in a list or a quote has fewer columns: as many fewer as its line of the
  // source has before it. One that cannot be found in the source is left to the library.
  const source = useRef(content)
  source.current = content
  const prewrap = useMemo(() => (width === undefined ? undefined : (spans: Array<{ text: string }>, block: { source: string; tableCell: boolean }) => {
    if (block.tableCell) return spans
    const at = source.current.indexOf(block.source.slice(0, 48))
    if (at < 0) return spans
    const before = at - (source.current.lastIndexOf("\n", at - 1) + 1)
    return wrapSpans(spans, Math.max(12, width - Math.min(before, 16)))
  }), [width])
  return <markdown content={content} fg={c.text} syntaxStyle={syntax} conceal streaming={!!streaming} width="100%" flexShrink={0} inlineHook={prewrap as any}
    // a table as wide as its content, a space inside each border, and words wrapped when it must narrow: two columns
    // stretched across the pane put each value half a screen from its name (Experiment 014)
    tableOptions={useMemo(() => ({ borderColor: c.border, widthMode: "content", columnFitter: "balanced", cellPaddingX: 1, wrapMode: "word" }) as any, [c.border])} />
}

/** One-line text prompt used for rename and similar. */
export function LineInput({ initial = "", placeholder, onSubmit }: { initial?: string; placeholder?: string; onSubmit: (v: string) => void }) {
  const c = useTheme()
  const active = useActive()
  const ref = useRef<InputRenderable>(null)
  const [value, setValue] = useState(initial)
  // as wide as the row: an input only as wide as its text scrolls the start of a prefilled value out of view
  return <input ref={ref} focused={active} flexGrow={1} minWidth={1} value={value} onInput={setValue} onSubmit={(() => onSubmit(value)) as any} placeholder={placeholder}
    placeholderColor={c.faint} textColor={c.text} focusedTextColor={c.text} cursorColor={c.accent} backgroundColor="transparent" focusedBackgroundColor="transparent" />
}
