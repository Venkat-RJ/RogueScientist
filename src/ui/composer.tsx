import { useContext, useEffect, useRef, useState } from "react"
import type { TextareaRenderable } from "@opentui/core"
import { chordLabel, keyboard, PaneFramedContext, useActive, useApp, useKeys, useTheme } from "./context"
import { BOLD, crop, ITALIC } from "./primitives"

export interface ComposerProps {
  placeholder: string
  /** Shown bottom-left, e.g. "Claude Code · default". Clicking opens the picker. */
  targetLabel: string
  targetTone?: "agent" | "error" | "muted"
  onTarget?: () => void
  onSubmit: (text: string) => void
  hint?: string
  width: number
  draft?: string
  onDraft?: (text: string) => void
  disabled?: boolean
  /** Said when Enter is pressed while disabled: what is missing and what to do about it. Enter never just does nothing. */
  whyDisabled?: string
  /** One line only, without the agent and key hints: for a short pane that is not being typed in, where rows are better spent on the conversation. */
  dense?: boolean
  /** Clicked while something else in the pane holds the keyboard. */
  onFocus?: () => void
  /** Where a draft that is put in opens. One written for the person to read first (a handoff summary) opens at its first line. */
  draftAt?: "start" | "end"
  /** PgUp and PgDn move through a message longer than the box. For a pane where those keys have no conversation to scroll. */
  pageKeys?: boolean
  /** Rows of the message shown at once, when the pane has more to give than the usual few. */
  maxRows?: number
  /** A row of air above and below, where the box is what the screen is for. */
  roomy?: boolean
  /** No bar at its left and the ground of the pane: for a box that stands in a frame of its own. */
  bare?: boolean
  /**
   * A message that was typed here and did not reach the agent, handed back each time `n` changes. It goes in
   * front of what is being written, which stays: neither the one nor the other is lost.
   */
  handBack?: { n: number; text: string }
  /** A row under the question while nothing is written: a task of the kind the box takes. The row stays while writing, so the box keeps its height. */
  example?: string
  /** The colour of the question, where it is the one thing the screen asks. */
  placeholderTone?: "faint" | "muted" | "text"
  /** The keys said at the right of the row under the message, in place of sending and a new line. */
  hints?: string[]
}

/** Rows of a message shown at once. A longer one scrolls inside the box, and the footer says which of its rows are shown. */
export const MAX_ROWS = 8

/**
 * What the footer says of a message with more rows than the box shows: which rows these are, in the longest form
 * that fits the room. Where PgUp and PgDn read through it, the keys are kept longer than the words around them.
 */
export function draftPlace(from: number, total: number, room: number, paging: boolean, shown = MAX_ROWS): string {
  const span = rowsShown(from, total, shown)
  const forms = paging
    ? [`lines ${span} · PgUp PgDn to read · ⏎ send`, `lines ${span} · PgUp PgDn · ⏎ send`, `lines ${span} · PgUp PgDn`, draftPaging(from, total, shown), span]
    : [`lines ${span} · ⏎ send`, `lines ${span}`, span]
  return forms.find(f => f.length <= room) ?? ""
}
const rowsShown = (from: number, total: number, shown: number) => `${from + 1} to ${Math.min(total, from + shown)} of ${total}`
/** The shortest way of saying which rows are shown that still names the keys that read on. */
export const draftPaging = (from: number, total: number, shown = MAX_ROWS) => `${rowsShown(from, total, shown)} · PgUp PgDn`

/**
 * The row under the message: who it goes to at the left, the keys at the right. In a narrow pane the name stays
 * and the keys give way, the least needed first: the key for a new line, then the key that changes the agent,
 * then the key that sends. A name wider than the row is cut with its mark.
 *
 * `place` says which rows of a long message are shown; while it has something to say it stands where the keys
 * were. `place.keyed` is its shortest form that still names the keys that read on. Those keys are the one thing
 * the name is cut for (with its mark, and never to fewer than eight columns): the rest of a message that is
 * about to be sent cannot be read without them, and the pane's title says the agent a second time.
 */
export function composerFoot(room: number, o: { label: string; chord?: string; hints: string[]; place?: { at: (room: number) => string; keyed?: string } }): { label: string; chord: string; hint: string; place: boolean } {
  const cols = Bun.stringWidth, GAP = 2, NAME = 8
  const name = cols(o.label)
  if (name > room) return { label: crop(o.label, room), chord: "", hint: "", place: false }
  const keyed = o.place?.keyed
  if (keyed && cols(keyed) > room - name - GAP && room - GAP - cols(keyed) >= NAME) return { label: crop(o.label, room - GAP - cols(keyed)), chord: "", hint: keyed, place: true }
  const where = o.place?.at(room - name - GAP) ?? ""
  if (where) return { label: o.label, chord: "", hint: where, place: true }
  const chord = o.place ? "" : o.chord ?? ""
  const fits = (hint: string, key: string) => name + (key ? GAP + cols(key) : 0) + (hint ? GAP + cols(hint) : 0) <= room
  if (!o.hints.length) return { label: o.label, chord: fits("", chord) ? chord : "", hint: "", place: false }
  for (let n = o.hints.length; n > 0; n--) {
    const hint = o.hints.slice(0, n).join(" · ")
    if (fits(hint, chord)) return { label: o.label, chord, hint, place: false }
    if (n === 1 && fits(hint, "")) return { label: o.label, chord: "", hint, place: false }
  }
  return { label: o.label, chord: "", hint: "", place: false }
}

/** The newline chord as a text area key binding. Enter with no modifier is never one: it sends, and nothing else could. */
export function newlineBinding(chord: string | undefined): { name: string; ctrl: boolean; shift: boolean; meta: boolean } | undefined {
  const parts = (chord ?? "").toLowerCase().split("+").map(s => s.trim()).filter(Boolean)
  const name = parts.pop()
  if (!name) return undefined
  const key = { name: name === "enter" ? "return" : name, ctrl: parts.includes("ctrl"), shift: parts.includes("shift"), meta: parts.includes("alt") || parts.includes("meta") || parts.includes("option") }
  return key.name === "return" && !key.ctrl && !key.shift && !key.meta ? undefined : key
}

/** How an Up or Down key in the message box is spent. Kept apart from the widget so it can be tested. */
export interface PromptHistory { list: string[]; index: number; stash: string }
export function historyStep(h: PromptHistory, key: "up" | "down", text: string, cursorMoved: boolean, load: () => string[]): string | undefined {
  // a recalled prompt that was edited is a draft of its own: the arrows no longer replace it
  if (h.index >= 0 && text !== h.list[h.index]) h.index = -1
  if (cursorMoved) return undefined // inside the text the arrows move the cursor, over wrapped rows as well
  if (key === "up") {
    if (h.index < 0) { h.list = load(); h.stash = text }
    if (h.index + 1 >= h.list.length) return undefined
    return h.list[++h.index]!
  }
  if (h.index < 0) return undefined
  h.index--
  return h.index < 0 ? h.stash : h.list[h.index]!
}

/**
 * Multiline prompt box. Enter sends; the newline chord (Ctrl+J by default, and
 * Shift+Enter where the terminal can report it) inserts a line break. Up and Down
 * move through the text first, and walk prompt history from its first and last row.
 */
export function Composer(p: ComposerProps) {
  const c = useTheme()
  const framed = useContext(PaneFramedContext)
  const app = useApp()
  const active = useActive()
  const ref = useRef<TextareaRenderable>(null)
  const [lines, setLines] = useState(1)
  const [empty, setEmpty] = useState(!p.draft)
  // set while the message has more rows than the box shows: the first row shown and how many there are
  const [place, setPlace] = useState<{ from: number; total: number } | undefined>()
  const history = useRef<PromptHistory>({ list: [], index: -1, stash: "" })
  const compact = p.width < 44 || !!p.dense
  const maxRows = Math.max(1, p.maxRows ?? MAX_ROWS)
  const air = p.roomy && !compact ? 1 : 0

  // a restored or handed-off draft: wrapped line counts exist only after the first layout, so measure again then
  useEffect(() => {
    if (!p.draft || !ref.current || ref.current.plainText) return
    ref.current.setText(p.draft)
    if (p.draftAt === "start") ref.current.gotoBufferHome(); else ref.current.gotoBufferEnd()
    measure()
    const timers = [setTimeout(measure, 30), setTimeout(measure, 150)]
    return () => timers.forEach(clearTimeout)
  }, [])
  const measure = () => {
    const t = ref.current
    if (!t) return
    // the widget knows its wrapped rows once it has a width; until then estimate from the text, in terminal columns
    let rows = 0
    try { if (t.width > 0) rows = t.editorView.getTotalVirtualLineCount() } catch { /* not laid out yet */ }
    if (!rows) { const cols = Math.max(8, p.width - 4); rows = t.plainText.split("\n").reduce((n, line) => n + Math.max(1, Math.ceil(Bun.stringWidth(line) / cols)), 0) }
    setLines(Math.max(1, Math.min(maxRows, rows)))
    setEmpty(!t.plainText)
    let from = 0
    try { from = Math.max(0, Math.min(t.scrollY, rows - maxRows)) } catch { /* not laid out yet */ }
    setPlace(prev => (rows <= maxRows ? undefined : prev && prev.from === from && prev.total === rows ? prev : { from, total: rows }))
  }
  // a pane that changed size wraps the message differently and may show more or fewer of its rows
  useEffect(() => { measure(); const again = setTimeout(measure, 60); return () => clearTimeout(again) }, [maxRows, p.width])
  /** Show the rows before or after the ones shown, keeping one of them in sight; the cursor comes along. */
  const page = (by: -1 | 1) => {
    const t = ref.current
    if (!t) return
    try {
      const view = t.editorView.getViewport()
      const to = Math.max(0, Math.min(view.offsetY + by * (view.height - 1), t.editorView.getTotalVirtualLineCount() - view.height))
      t.editorView.setViewport(view.offsetX, to, view.width, view.height, true)
      t.requestRender()
    } catch { /* not laid out yet */ }
    measure()
  }
  const setText = (text: string) => { const t = ref.current; if (!t) return; t.setText(text); t.gotoBufferEnd(); measure(); p.onDraft?.(text) }
  useEffect(() => {
    const t = ref.current
    if (!p.handBack || !t) return
    const writing = t.plainText
    history.current = { list: [], index: -1, stash: "" } // it is a draft of its own now, not a step through earlier prompts
    setText(writing.trim() ? `${p.handBack.text}\n\n${writing}` : p.handBack.text)
    const again = [setTimeout(measure, 30), setTimeout(measure, 150)]
    return () => again.forEach(clearTimeout)
  }, [p.handBack?.n])
  const submit = () => {
    const text = ref.current?.plainText ?? ""
    if (p.disabled) { if (p.whyDisabled) app.toast(p.whyDisabled, "error"); return }
    if (!text.trim()) return
    history.current = { list: [], index: -1, stash: "" }
    ref.current?.clear()
    setLines(1); setEmpty(true)
    p.onDraft?.("")
    p.onSubmit(text)
  }

  useKeys(e => {
    const t = ref.current
    if (!e.ctrl && !e.meta && !e.option) keyboard.typedAt = Date.now() // text, or a key that edits or sends it
    if (!t || e.ctrl || e.meta || e.option || e.shift) return
    if (p.pageKeys && place && (e.name === "pageup" || e.name === "pagedown")) { e.preventDefault(); page(e.name === "pageup" ? -1 : 1); return }
    if (e.name !== "up" && e.name !== "down") return
    // the move is made here, the way the text area would make it, so that it is known whether there was room to move
    const before = t.cursorOffset
    if (e.name === "up") t.moveCursorUp(); else t.moveCursorDown()
    const recalled = historyStep(history.current, e.name, t.plainText, t.cursorOffset !== before, () => app.lab.store.prompts(100))
    e.preventDefault()
    if (recalled !== undefined) setText(recalled)
    else measure() // the rows shown may have moved with the cursor
  })

  const nlKey = newlineBinding(app.keys.newline) ?? newlineBinding("ctrl+j")!
  const newline = newlineBinding(app.keys.newline) ? app.keys.newline! : "ctrl+j"
  // Which rows of a long message these are takes the place of the key hints: it is what cannot be seen any other way.
  // The key for the agent picker gives way to it too; that key is also in the list of keys.
  const foot = composerFoot(p.width - 3, {
    label: p.targetLabel, chord: p.onTarget ? chordLabel(app.keys.models) : "", hints: p.hints ?? (p.hint ? [p.hint] : ["⏎ send", `${chordLabel(newline)} newline`]),
    place: place ? { at: room => draftPlace(place.from, place.total, room, !!p.pageKeys, lines), keyed: p.pageKeys ? draftPaging(place.from, place.total, lines) : undefined } : undefined,
  })
  // In a frame the bar at the left of the field stood right beside the frame's edge and read as a second edge. There
  // a line parts the field from the conversation, lighter while the field has the keyboard, and the
  // field has the ground of the pane.
  const ground = framed || p.bare ? c.bg : c.panel
  // an edge is asked for by any of its properties: in a frame none of them is given
  const bar = framed || p.bare ? {} : { border: ["left"] as any, borderColor: active ? c.accent : c.border,
    customBorderChars: { topLeft: "", topRight: "", bottomLeft: "", bottomRight: "", horizontal: "", vertical: active ? "▌" : "▏", topT: "", bottomT: "", leftT: "", rightT: "", cross: "" } as any }
  const field = <box flexShrink={0} backgroundColor={ground} {...bar}
    paddingLeft={framed ? 2 : 1} paddingRight={1} paddingTop={air} paddingBottom={air} height={lines + (compact ? 0 : 2) + air * 2 + (p.example && !compact ? 1 : 0)} onMouseDown={e => { if (e.button === 0) p.onFocus?.() }}
    onMouseScroll={() => { setTimeout(measure, 0); setTimeout(measure, 60) }}>
    <textarea ref={ref} focused={active} height={lines} flexShrink={0} minWidth={1} placeholder={p.placeholder}
      placeholderColor={c[p.placeholderTone ?? "faint"]} backgroundColor={ground} focusedBackgroundColor={ground} textColor={c.text} focusedTextColor={c.text}
      cursorColor={c.accent} wrapMode="word"
      keyBindings={[
        { name: "return", action: "submit" }, { name: "kpenter", action: "submit" },
        { name: "return", shift: true, action: "newline" }, { name: "return", meta: true, action: "newline" },
        { name: "linefeed", action: "newline" }, { ...nlKey, action: "newline" },
      ] as any}
      onContentChange={() => { measure(); setTimeout(measure, 0); setTimeout(measure, 60); p.onDraft?.(ref.current?.plainText ?? "") }}
      onCursorChange={() => { if (place) measure() }} onSubmit={submit} />
    {p.example && !compact ? <text height={1} flexShrink={0} fg={c.faint} attributes={ITALIC} selectable={false} wrapMode="none">{empty ? crop(p.example, Math.max(1, p.width - 4)) : ""}</text> : null}
    {compact ? null : <box height={1} flexShrink={0} />}
    {compact ? null : <box height={1} flexShrink={0} flexDirection="row" justifyContent="space-between">
      <box flexDirection="row" onMouseDown={e => { if (e.button === 0 && p.onTarget) { e.stopPropagation(); e.preventDefault(); p.onTarget() } }}>
        <text fg={c[p.targetTone ?? "agent"]} attributes={BOLD} selectable={false} wrapMode="none">{foot.label}</text>
        {foot.chord ? <text fg={c.faint} selectable={false} wrapMode="none">{"  " + foot.chord}</text> : null}
      </box>
      {foot.hint ? <text fg={foot.place ? c.muted : c.faint} selectable={false} wrapMode="none">{foot.hint}</text> : null}
    </box>}
  </box>
  return framed ? <box flexShrink={0}><text wrapMode="none" selectable={false} height={1} flexShrink={0} fg={active ? c.muted : c.border}>{"─".repeat(Math.max(1, p.width))}</text>{field}</box> : field
}
