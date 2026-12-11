import { useEffect, useMemo, useRef, useState } from "react"
import { readFileSync, statSync } from "node:fs"
import { EmbeddedTerminalRenderable } from "@opentui/core"
import type { ScrollBoxRenderable } from "@opentui/core"
import { extend, useRenderer } from "@opentui/react"
import type { Source } from "../core/types"
import { capture } from "../providers/emitter"
import { copyTerminalText, openSignInUrl } from "./terminal-links"
import { ColabSetup } from "./colab-setup"
import { nudgeShell, openShell, resizeShell, writeShell } from "./terminals"
import { chordLabel, matches, plain, useActive, useApp, useKeys, useTheme, useTopic } from "./context"
import { BOLD, crop, cropStart, fitParts, pad, useSyntax } from "./primitives"
import { splitGitDiff, type DiffFile } from "./diff-text"
import { previewLines, unmark } from "./preview-text"
import { presentable } from "../collab/helpers"
import type { StepState } from "../collab/runner"
import { wrapLine } from "./request-text"
import { span } from "./status-text"
import { tildify } from "../store/paths"

extend({ "dx-terminal": EmbeddedTerminalRenderable })
declare module "@opentui/react" { interface OpenTUIComponents { "dx-terminal": typeof EmbeddedTerminalRenderable } }

const SOURCE_TONE: Record<Source, "accent" | "agent" | "good" | "muted" | "warn" | "faint"> = { user: "accent", agent: "agent", tool: "good", roguescientist: "muted", collab: "warn", "native-history": "faint" }
const SOURCES: Array<Source | "all"> = ["all", "user", "agent", "tool", "roguescientist", "collab"]
const clock = (ts: number) => new Date(ts).toTimeString().slice(0, 8)

/**
 * The columns of the activity log for the room there is. Nothing is cut at the pane's edge: a narrow pane gives up
 * the seconds, then part of the event's name (never so much that two kinds of event read the same), then the time,
 * then the event's name, and the summary keeps the room to say something. Where it came from stays to the last:
 * it is what tells a claim from an observation.
 */
/** A row's source as the column has room for it: the tool's own name is never cut, and is its mark ◆ where it does not fit. */
export const logSource = (source: string, width: number) => source === "roguescientist" && width < source.length + 1 ? "◆" : source

export function logColumns(room: number): { time: 0 | 6 | 9; source: number; event: number; summary: number } {
  const SAY = 14 // columns a summary needs to say anything
  // where there is room the source is whole, the longest being the tool's own name; a narrower pane has it as its mark (logSource)
  if (room >= 9 + 15 + 22 + 20) return { time: 9, source: 15, event: 22, summary: room - 46 }
  if (room >= 6 + 7 + 17 + SAY) { const event = Math.min(22, room - 13 - SAY); return { time: 6, source: 7, event, summary: room - 13 - event } }
  if (room >= 7 + 17 + SAY) { const event = Math.min(22, room - 7 - SAY); return { time: 0, source: 7, event, summary: room - 7 - event } }
  if (room >= 7 + SAY) return { time: 0, source: 7, event: 0, summary: room - 7 }
  return { time: 0, source: 0, event: 0, summary: Math.max(0, room) }
}
/** What the log is narrowed to, said beside the search field: whole parts for the room there is, the first ones first. */
export function logFilters(room: number, parts: Array<[string, string]>): { shown: Array<[string, string]>; width: number } {
  const wide = (list: Array<[string, string]>) => Bun.stringWidth(list.map(([name, value]) => (value ? `${name} ${value}` : name)).join("  "))
  let n = parts.length
  while (n > 0 && wide(parts.slice(0, n)) > room) n--
  return { shown: parts.slice(0, n), width: wide(parts.slice(0, n)) }
}
/** A column's text and the space after it: what is too long is cut with its mark, and never runs into the next column. */
const column = (text: string, width: number) => (width > 0 ? pad(text, width - 1) + " " : "")

/**
 * Unified activity log. The source column is the point: "agent" rows are what a
 * model claimed, "tool" rows are what was actually observed, "roguescientist" rows are
 * lifecycle facts (process started, turn ended) recorded by Rogue Scientist itself.
 */
export function LogsPane({ sessionId, width, height, onClose }: { sessionId?: string; width: number; height: number; onClose?: () => void }) {
  const app = useApp()
  const c = useTheme()
  const active = useActive()
  useTopic("events")
  const [query, setQuery] = useState("")
  const [source, setSource] = useState<Source | "all">("all")
  const [scope, setScope] = useState<"session" | "all">(sessionId ? "session" : "all")
  const [raw, setRaw] = useState(false)
  const [index, setIndex] = useState(0)
  const [open, setOpen] = useState(false)
  const [offset, setOffset] = useState(0) // the first line of the opened event that is shown
  const detailH = open ? Math.max(3, Math.min(14, Math.floor(height / 2))) : 0
  const rows = Math.max(1, height - 3 - detailH)
  const events = useMemo(() => app.lab.store.events({ sessionId: scope === "session" ? sessionId : undefined, source: source === "all" ? undefined : source, search: query || undefined, limit: 400 })
    .filter(e => raw || !e.type.startsWith("raw.")), [app.lab.bus.version("events"), query, source, scope, raw, sessionId])
  const at = Math.max(0, Math.min(index, events.length - 1))
  const sel = events[at]
  const start = Math.max(0, Math.min(at - Math.floor(rows / 2), events.length - rows))
  // all of the opened event, laid out for the width: nothing is cut, what does not fit scrolls
  const detail = useMemo(() => {
    const text = sel ? (typeof sel.data === "string" ? sel.data : sel.data !== undefined ? JSON.stringify(sel.data, null, 2) : sel.summary) : ""
    return text.split("\n").slice(0, MAX_FILE_LINES).flatMap(line => wrapLine(line, Math.max(4, width - 2)))
  }, [sel?.id, width])
  const room = Math.max(1, detailH - 1) // under the rule
  const more = detail.length > room
  const shown = more ? room - 1 : room   // one row says where the reader is
  const first = Math.max(0, Math.min(offset, detail.length - shown))
  const select = (to: (i: number) => number) => { setIndex(i => Math.max(0, Math.min(events.length - 1, to(Math.min(i, events.length - 1))))); setOffset(0) }
  useKeys(e => {
    if (plain(e, "up")) { e.preventDefault(); select(i => i - 1) }
    else if (plain(e, "down")) { e.preventDefault(); select(i => i + 1) }
    // with an event open, the page keys read it; otherwise they move through the list
    else if (plain(e, "pageup")) { e.preventDefault(); if (open && more) setOffset(Math.max(0, first - shown)); else select(i => i - rows) }
    else if (plain(e, "pagedown")) { e.preventDefault(); if (open && more) setOffset(Math.min(detail.length - shown, first + shown)); else select(i => i + rows) }
    else if (plain(e, "return")) { e.preventDefault(); setOpen(o => !o); setOffset(0) }
    else if (plain(e, "tab")) { e.preventDefault(); setSource(SOURCES[(SOURCES.indexOf(source) + 1) % SOURCES.length]!); setIndex(0); setOffset(0) }
    else if (e.ctrl && e.name === "a") { e.preventDefault(); setScope(s => (s === "all" || !sessionId ? "session" : "all")); setIndex(0); setOffset(0) }
    else if (e.ctrl && e.name === "w") { e.preventDefault(); setRaw(r => !r) }
    // Esc steps back out, one thing at a time: the opened event, then the filter, then the log itself
    else if (plain(e, "escape")) { e.preventDefault(); if (open) setOpen(false); else if (query) { setQuery(""); setIndex(0) } else onClose?.() }
  })
  const cols = logColumns(width - 2)
  // beside the search field, which keeps the room to be typed in
  const FIELD = 8, AROUND = 5 // the pane's two edges, the glass and the gaps
  const filters = logFilters(width - AROUND - FIELD, [["source", source], ...(sessionId ? [["scope", scope] as [string, string]] : []), ...(raw ? [["+wire", ""] as [string, string]] : [])])
  const fieldW = width - AROUND - filters.width
  const when = (ts: number) => (cols.time === 9 ? clock(ts) : clock(ts).slice(0, 5))
  /** One line of what happened. What an agent wrote is Markdown; here it is read as text. */
  const summary = (e: (typeof events)[number]) => (e.source === "agent" ? unmark(e.summary).map(l => l.text.trim()).filter(Boolean).join(" ") : e.summary.replace(/\s+/g, " "))
  const footer = fitParts([
    `${events.length === 1 ? "1 event" : `${events.length} events`}`, open ? "⏎ close details" : "⏎ details", open ? "Esc back" : query ? "Esc clear filter" : onClose ? "Esc close" : "",
    open && more ? "PgUp PgDn read" : "↑↓ select", "Tab source", sessionId ? "Ctrl+A scope" : "", "Ctrl+W wire log",
  ].filter(Boolean), width - 2)
  return <box flexGrow={1} minHeight={0}>
    <box height={1} flexShrink={0} flexDirection="row" paddingX={1} gap={1}>
      <text fg={c.accent} selectable={false}>⌕</text>
      <input focused={active} flexGrow={1} minWidth={1} value={query} onInput={v => { setQuery(v); setIndex(0); setOffset(0) }} placeholder={fieldW >= 16 ? "Filter activity" : "Filter"} placeholderColor={c.faint}
        textColor={c.text} focusedTextColor={c.text} backgroundColor="transparent" focusedBackgroundColor="transparent" cursorColor={c.accent} />
      {filters.shown.length ? <text selectable={false} wrapMode="none" flexShrink={0}>{filters.shown.flatMap(([name, value], i) => [
        <span key={name} fg={c.faint}>{(i ? "  " : "") + name + (value ? " " : "")}</span>, <span key={name + ":is"} fg={c.text}>{value}</span>])}</text> : null}
    </box>
    <box height={1} flexShrink={0} paddingX={1}><text fg={c.faint} wrapMode="none" selectable={false}>{crop(`${column("time", cols.time)}${column("source", cols.source)}${column("event", cols.event)}summary`, width - 2)}</text></box>
    <box flexGrow={1} minHeight={0} overflow="hidden">
      {events.slice(start, start + rows).map((e, i) => {
        const on = start + i === at
        return <box key={e.id} height={1} paddingX={1} backgroundColor={on ? c.raised : undefined} onMouseDown={ev => { if (ev.button === 0) { setIndex(start + i); setOffset(0); setOpen(true) } }}>
          <text wrapMode="none" selectable={false}>
            <span fg={c.faint}>{column(when(e.ts), cols.time)}</span><span fg={c[SOURCE_TONE[e.source] ?? "muted"]}>{column(logSource(e.source, cols.source), cols.source)}</span>
            <span fg={e.type.includes("error") || e.type.includes("failed") ? c.error : c.muted}>{column(e.type, cols.event)}</span><span fg={c.text}>{crop(summary(e), cols.summary)}</span>
          </text>
        </box>
      })}
      {!events.length ? <box paddingX={1} paddingTop={1}><text fg={c.faint}>{query || source !== "all" ? "Nothing matches this filter." : "No activity recorded yet."}</text></box> : null}
    </box>
    {open && sel ? <box flexShrink={0} height={detailH} border={["top"]} borderColor={c.border} paddingX={1} overflow="hidden"
      onMouseScroll={e => { const d = e.scroll?.direction; if (more && (d === "up" || d === "down")) { e.stopPropagation(); setOffset(Math.max(0, Math.min(detail.length - shown, first + (d === "up" ? -3 : 3)))) } }}>
      {detail.slice(first, first + shown).map((line, i) => <text key={first + i} fg={c.muted} wrapMode="none">{line || " "}</text>)}
      {more ? <text fg={c.faint} wrapMode="none" selectable={false}>{crop(`lines ${first + 1} to ${Math.min(detail.length, first + shown)} of ${detail.length} · PgUp PgDn to read the rest`, width - 2)}</text> : null}
    </box> : null}
    <box height={1} flexShrink={0} paddingX={1}><text fg={c.faint} wrapMode="none" selectable={false}>{footer}</text></box>
  </box>
}

/**
 * A real shell in a pane: Bun's PTY feeding OpenTUI's Ghostty-based terminal emulator. The shell itself
 * lives in ./terminals and keeps running while the pane is off screen; this only draws it.
 */
export function TerminalPane(props: {
  termId: string; cwd: string; width: number; height: number; argv?: string[]; colabSignIn?: boolean; onExit: () => void; onRetry?: () => void
}) {
  if (props.colabSignIn && props.argv) return <ColabSetup {...props} argv={props.argv} />
  return <ShellPane {...props} />
}

function ShellPane({ termId, cwd, width, height, argv, onExit }: {
  termId: string; cwd: string; width: number; height: number; argv?: string[]; onExit: () => void
}) {
  const active = useActive()
  const c = useTheme()
  const app = useApp(), renderer = useRenderer()
  const term = useRef<EmbeddedTerminalRenderable>(null)
  const cols = Math.max(10, width - 2), rows = Math.max(3, height)
  const shell = useMemo(() => openShell(termId, cwd, cols, rows, argv), [termId])
  const [, redraw] = useState(0)
  useEffect(() => {
    // a fresh emulator: show what the shell has printed so far, then follow it
    const returning = shell.log.length > 0
    for (const chunk of shell.log) term.current?.write(chunk)
    shell.sink = data => term.current?.write(data)
    shell.onChange = () => redraw(n => n + 1)
    if (returning) nudgeShell(shell)
    return () => { shell.sink = undefined; shell.onChange = undefined }
  }, [shell])
  const url = !shell.dead ? shell.hubAuth?.url : undefined
  const code = !shell.dead ? shell.hubAuth?.code : undefined
  const terminalRows = Math.max(2, rows - (shell.dead ? 1 : 0) - (url ? 1 : 0))
  useEffect(() => { resizeShell(shell, cols, terminalRows) }, [shell, cols, terminalRows])
  async function copy(value: string) {
    try {
      await copyTerminalText(value, renderer)
      app.toast(value === url ? "Copied the Hugging Face sign-in link" : value === code ? "Copied the device code" : "Copied terminal selection", "good")
    } catch { app.toast("Could not copy to the clipboard.", "error") }
  }
  async function openLink() {
    if (!url) return
    try { await openSignInUrl(url) }
    catch { app.toast("Could not open the browser. Choose Copy link.", "error") }
  }
  useKeys(e => {
    if (matches(e, "ctrl+shift+c") || (e.super && e.name === "c")) {
      const value = term.current?.getSelectedText() || url
      if (value) { e.preventDefault(); void copy(value) }
    } else if (url && matches(e, "ctrl+shift+o")) { e.preventDefault(); void openLink() }
  })
  useKeys(e => { if (shell.dead && plain(e, "return")) { e.preventDefault(); onExit() } })
  if (shell.dead && !argv) return <box flexGrow={1} padding={1}><text fg={c.muted}>{shell.dead}</text></box>
  return <box flexGrow={1} paddingLeft={1}>
    {url ? <box height={1} flexShrink={0} flexDirection="row" gap={2}>
      <box onMouseDown={e => { if (e.button === 0) { e.preventDefault(); e.stopPropagation(); void openLink() } }}>
        <text fg={c.agent} attributes={BOLD} selectable={false}>Open in browser ↗</text>
      </box>
      <box onMouseDown={e => { if (e.button === 0) { e.preventDefault(); e.stopPropagation(); void copy(url) } }}>
        <text fg={c.accent} attributes={BOLD} selectable={false}>Copy link</text>
      </box>
      {code ? <box onMouseDown={e => { if (e.button === 0) { e.preventDefault(); e.stopPropagation(); void copy(code) } }}>
        <text fg={c.accent} attributes={BOLD} selectable={false}>Copy code</text>
      </box> : null}
    </box> : null}
    <dx-terminal ref={term} {...({ focused: active && !shell.dead, transparentBackground: true } as any)} width={cols} height={terminalRows} cols={cols} rows={terminalRows} maxScrollback={4_000_000}
      onData={(data: Uint8Array) => writeShell(shell, data)} />
    {shell.dead ? <text fg={c.muted} wrapMode="none">{shell.dead}</text> : null}
  </box>
}

const LANG: Record<string, string> = { ts: "typescript", tsx: "typescriptreact", js: "javascript", jsx: "javascriptreact", mjs: "javascript", md: "markdown", zig: "zig" }

export function FilePane({ path, width, height }: { path: string; width: number; height: number }) {
  const c = useTheme()
  const active = useActive()
  const syntax = useSyntax()
  const scroll = useRef<ScrollBoxRenderable>(null)
  const loaded = useMemo(() => {
    try {
      const size = statSync(path).size
      if (size > 1_500_000) return { error: `This file is ${(size / 1048576).toFixed(1)} MB; too large to preview.` }
      const text = readFileSync(path, "utf8")
      if (text.includes("\u0000")) return { error: "This looks like a binary file." }
      return { text }
    } catch (err) {
      // said the way the prompt that opens a file says it, not as the system reports it
      const code = (err as NodeJS.ErrnoException).code, shown = tildify(path)
      return { error: code === "ENOENT" ? `No such file: ${shown}` : code === "EISDIR" ? `That is a directory: ${shown}` : code === "EACCES" || code === "EPERM" ? `No permission to read ${shown}` : `Could not read ${shown}: ${(err as Error).message}` }
    }
  }, [path])
  useKeys(e => {
    if (plain(e, "pageup")) { e.preventDefault(); scroll.current?.scrollBy(-0.9, "viewport") }
    else if (plain(e, "pagedown") || plain(e, "space")) { e.preventDefault(); scroll.current?.scrollBy(0.9, "viewport") }
  })
  if (loaded.error) return <box flexGrow={1} padding={1}><text fg={c.error} wrapMode="word">{loaded.error}</text></box>
  const ext = path.split(".").pop() ?? ""
  return <scrollbox ref={scroll} focused={active} flexGrow={1} minHeight={0} verticalScrollbarOptions={{ visible: false }}>
    <line-number fg={c.faint} minWidth={4} paddingRight={1}>
      {/* a long line is continued on the next row, as in the diff pane: cut at the pane's edge it would look complete */}
      <code content={loaded.text!} filetype={LANG[ext] ?? ext} syntaxStyle={syntax} wrapMode="word" fg={c.text} />
    </line-number>
  </scrollbox>
}

/** A file with more lines than this is named and counted, not drawn: nobody reads it here, and drawing it stalls the pane. */
const MAX_FILE_LINES = 1500, MAX_DIFF_LINES = 6000, MAX_UNTRACKED = 12

interface DiffState { files?: DiffFile[]; untracked: string[]; error?: string; note?: string; loading: boolean }

/** What changed in the working tree since the last commit: every file under its own name, then what git does not track yet. */
export function DiffPane({ cwd, width, height }: { cwd: string; width: number; height: number }) {
  const app = useApp()
  const c = useTheme()
  const active = useActive()
  const syntax = useSyntax()
  const scroll = useRef<ScrollBoxRenderable>(null)
  const [state, setState] = useState<DiffState>({ loading: true, untracked: [] })
  const [split, setSplit] = useState(width > 130)
  const at = useRef(0)
  const busy = useRef(false)
  const load = async () => {
    if (busy.current) return
    busy.current = true
    setState(s => ({ ...s, loading: true }))
    try {
      const git = (...args: string[]) => capture(["git", "-C", cwd, "-c", "core.quotepath=off", ...args], 15_000)
      const [diff, status] = await Promise.all([git("diff", "HEAD"), git("status", "--short")])
      const untracked = status.ok ? status.out.split("\n").filter(l => l.startsWith("?? ")).map(l => l.slice(3)) : []
      if (diff.ok) setState({ loading: false, files: splitGitDiff(diff.out), untracked })
      else if (/not a git repository/i.test(diff.err)) setState({ loading: false, untracked: [], error: `${tildify(cwd)} is not a git repository.` })
      else if (/unknown revision|bad revision|ambiguous argument/i.test(diff.err)) {
        // nothing committed yet: there is no HEAD to compare with, only what has been staged
        const staged = await git("diff", "--cached")
        setState({ loading: false, files: staged.ok ? splitGitDiff(staged.out) : [], untracked, note: "This repository has no commits yet. Shown: what is staged for the first one." })
      } else setState({ loading: false, untracked: [], error: diff.err.trim().split("\n")[0]?.slice(0, 300) || "git diff failed" })
    } finally { busy.current = false }
  }
  // read again when a turn starts or ends anywhere: that is when the files change
  useEffect(() => { void load() }, [cwd, app.lab.bus.version("sessions")])
  const files = state.files ?? []
  const jump = (to: number) => { if (!files.length) return; at.current = (to + files.length) % files.length; scroll.current?.scrollChildIntoView(`diff-file-${at.current}`, { align: "start" }) }
  useKeys(e => {
    if (plain(e, "r")) { e.preventDefault(); void load() }
    else if (plain(e, "s")) { e.preventDefault(); setSplit(v => !v) }
    else if (plain(e, "n") || plain(e, "]")) { e.preventDefault(); jump(at.current + 1) }
    else if (plain(e, "p") || plain(e, "[")) { e.preventDefault(); jump(at.current - 1) }
    else if (plain(e, "pageup")) { e.preventDefault(); scroll.current?.scrollBy(-0.9, "viewport") }
    else if (plain(e, "pagedown") || plain(e, "space")) { e.preventDefault(); scroll.current?.scrollBy(0.9, "viewport") }
    else if (plain(e, "home")) { e.preventDefault(); at.current = 0; scroll.current?.scrollTo(0) }
    else if (plain(e, "end")) { e.preventDefault(); scroll.current?.scrollTo(Infinity) }
  })
  const added = files.reduce((n, f) => n + f.added, 0), removed = files.reduce((n, f) => n + f.removed, 0)
  const inner = Math.max(8, width - 2)
  const summary = files.length ? `${files.length} ${files.length === 1 ? "file" : "files"} · +${added} −${removed}` : "no changes"
  let budget = MAX_DIFF_LINES
  return <box flexGrow={1} minHeight={0}>
    <scrollbox ref={scroll} focused={active} flexGrow={1} minHeight={0} verticalScrollbarOptions={{ visible: false }}>
      {state.error ? <box padding={1}><text fg={c.muted} wrapMode="word">{state.error}</text></box>
        : state.loading && !state.files ? <box padding={1}><text fg={c.faint}>Reading git diff…</text></box>
        : <>
          {state.note ? <box paddingX={1} flexShrink={0}><text fg={c.warn} wrapMode="word">{state.note}</text></box> : null}
          {!files.length ? <box padding={1} flexShrink={0}><text fg={c.muted} wrapMode="word">{state.note ? "Nothing is staged." : "No changes against the last commit."}</text></box> : null}
          {files.map((f, i) => {
            const drawn = f.lines <= MAX_FILE_LINES && f.lines <= budget
            if (drawn) budget -= f.lines
            const counts = f.hunks.length ? `+${f.added} −${f.removed}` : ""
            const tail = [f.note, counts].filter(Boolean).join("  ")
            const ext = f.path.split(".").pop() ?? ""
            return <box key={`${i}:${f.path}`} id={`diff-file-${i}`} flexShrink={0} marginTop={i ? 1 : 0}>
              <box height={1} flexShrink={0} flexDirection="row" backgroundColor={c.panel} paddingX={1} gap={2}>
                <text wrapMode="none" selectable={false} fg={c.text} attributes={BOLD} flexShrink={1}>{cropStart(f.path, Math.max(8, inner - Bun.stringWidth(tail) - 2))}</text>
                <text wrapMode="none" selectable={false} flexShrink={0}><span fg={c.warn}>{f.note ? f.note + (counts ? "  " : "") : ""}</span><span fg={c.good}>{f.hunks.length ? `+${f.added}` : ""}</span><span fg={c.error}>{f.hunks.length ? ` −${f.removed}` : ""}</span></text>
              </box>
              {f.from ? <box paddingX={1} flexShrink={0}><text fg={c.faint} wrapMode="none">{crop(`was ${f.from}`, inner)}</text></box> : null}
              {!f.hunks.length ? <box paddingX={1} flexShrink={0}><text fg={c.faint} wrapMode="none">{crop(f.note?.includes("binary") ? "Binary file: there is no text to show." : "Its text did not change.", inner)}</text></box>
                : !drawn ? <box paddingX={1} flexShrink={0}><text fg={c.faint} wrapMode="word">{`${f.lines} lines of diff: too long to show here. Read it with: git diff HEAD -- ${f.path}`}</text></box>
                : f.hunks.map((hunk, k) => <box key={k} flexShrink={0}>
                    {k ? <text fg={c.faint} selectable={false}>{"   ⋯"}</text> : null}
                    <diff diff={hunk} view={split ? "split" : "unified"} filetype={LANG[ext] ?? ext} syntaxStyle={syntax} showLineNumbers width={width} wrapMode="word" gutter={{ minDigits: 4 }}
                      addedBg={c.diffAdd} removedBg={c.diffDel} addedSignColor={c.good} removedSignColor={c.error} lineNumberFg={c.faint} />
                  </box>)}
            </box>
          })}
          {state.untracked.length ? <box flexShrink={0} marginTop={files.length ? 1 : 0}>
            <box height={1} flexShrink={0} backgroundColor={c.panel} paddingX={1}><text wrapMode="none" selectable={false}><span fg={c.text} attributes={BOLD}>{`Untracked (${state.untracked.length})`}</span><span fg={c.faint}>{fitParts(["  new files", "not part of the diff"], Math.max(0, inner - 16), ", ")}</span></text></box>
            {state.untracked.slice(0, MAX_UNTRACKED).map(name => <box key={name} paddingX={1} flexShrink={0}><text fg={c.muted} wrapMode="none">{crop(`  ${name}`, inner)}</text></box>)}
            {state.untracked.length > MAX_UNTRACKED ? <box paddingX={1} flexShrink={0}><text fg={c.faint}>{`  and ${state.untracked.length - MAX_UNTRACKED} more`}</text></box> : null}
          </box> : null}
        </>}
    </scrollbox>
    <box height={1} flexShrink={0} paddingX={1}><text fg={c.faint} wrapMode="none" selectable={false}>{fitParts([summary, state.untracked.length ? `${state.untracked.length} untracked` : "", "R refresh", `S ${split ? "unified" : "side by side"}`, files.length > 1 ? "N P next, previous file" : "", "PgUp PgDn"], inner)}</text></box>
  </box>
}

const STEP_GLYPH: Record<string, string> = { pending: "○", running: "◐", completed: "✓", failed: "✗", blocked: "!", cancelled: "–", skipped: "·" }

/** Rows of one message shown in the activity view. All of it is in the pane of the agent that wrote or received it. */
const MESSAGE_ROWS = 12

/**
 * A message of a collaboration as it reads in the activity view: the task without the standing instructions Rogue Scientist
 * puts in front of it, an agent's protocol lines as sentences, and no Markdown marks. What was sent stays stored word for word.
 */
export function messageLines(body: string, width: number, max = MESSAGE_ROWS): { lines: string[]; cut: boolean } {
  const task = /^You are "[^"\n]+" in the Rogue Scientist workflow "[^"\n]*"\.[^\n]*\n\n([\s\S]+)$/.exec(body)?.[1] ?? body
  // a protocol line is drawn as a quote in a conversation; here, without marks, it is just the sentence
  const said = presentable(task).replace(/^> (?=\*\*(?:Blocked|To |Asks ))/gm, "")
  const rows = previewLines(said, Math.max(8, width), max).map(l => l.text)
  const cut = rows.length > 0 && rows[rows.length - 1] === "…"
  return { lines: cut ? rows.slice(0, -1) : rows, cut }
}

/**
 * The line over a message between agents, for the room there is: who to whom always, then as much of what it is
 * (its kind, its step, its time) as fits whole. A time cut at the pane's edge reads as another time.
 */
export function messageHead(m: { from: string; to: string; type: string; step?: string | null; ts: number }, width: number): { from: string; to: string; rest: string } {
  const from = crop(m.from, Math.max(1, width - 4))
  const to = crop(m.to, Math.max(1, width - Bun.stringWidth(from) - 3))
  const room = width - Bun.stringWidth(from) - 3 - Bun.stringWidth(to) - 2
  return { from, to, rest: room > 0 ? fitParts([m.type, m.step || undefined, clock(m.ts)], room) : "" }
}

/** The line over a run: its name, how it stands, and the counts that fit whole after those. */
export function runHead(run: { name: string; status: string; messages?: number }, stored: number, width: number): { name: string; status: string; counts: string } {
  const name = crop(run.name, Math.max(4, width - Bun.stringWidth(run.status) - 2))
  const room = width - Bun.stringWidth(name) - 2 - Bun.stringWidth(run.status) - 2
  const counts = room > 0 ? fitParts([stored === 1 ? "1 message" : `${stored} messages`, run.messages ? `${run.messages} between agents` : false], room) : ""
  // a count is whole or absent: "5 mess…" is not a count
  return { name, status: run.status, counts: /…$/.test(counts) ? "" : counts }
}

/**
 * What is said beside a step: how it stands, how long it took or has taken so far, its review rounds and attempts,
 * when it began and ended, then what went wrong, cut to the room that is left. A time is whole or left out: a
 * clock time cut at the pane's edge reads as another time.
 */
export function stepLine(s: StepState, room: number, now = Date.now()): string {
  const began = s.startedAt, ended = s.status === "running" ? undefined : s.endedAt
  const took = began === undefined ? "" : s.status === "running" ? `${span(now - began)} so far` : ended !== undefined ? `took ${span(ended - began)}` : ""
  const when = began !== undefined && s.status === "running" ? `since ${clock(began)}`
    : began !== undefined && ended !== undefined ? `${clock(began)} to ${clock(ended)}`
    : began !== undefined ? `began ${clock(began)}` : ended !== undefined ? `ended ${clock(ended)}` : ""
  // what the run decided (its review rounds, another attempt) is worth more than the clock: the times give way first
  const head = fitParts([s.status, took, s.rounds ? `${s.rounds} review round${s.rounds > 1 ? "s" : ""}` : "", s.attempts > 1 ? `attempt ${s.attempts}` : "", when], room)
  const error = s.error && s.status !== "completed" ? s.error.replace(/\s+/g, " ").trim() : ""
  const left = room - Bun.stringWidth(head) - 3
  return error && left >= 12 ? `${head} · ${crop(error, left)}` : head
}

const ELSEWHERE_RUN = "This run is being carried out in another Rogue Scientist window or command."

/** Live view of a collaboration run: steps on top, the messages agents exchanged below. */
export function ActivityPane({ paneId, runId, width, height }: { /** The pane this view is in: running again shows the new run in it. */ paneId?: string; runId?: string; width: number; height: number }) {
  const app = useApp()
  const c = useTheme()
  const active = useActive()
  useTopic("collab"); useTopic("events")
  const run = (runId ? app.collab.get(runId) : undefined) ?? app.collab.list()[0]
  // A run another Rogue Scientist window or command is carrying out sends no word here: what it records is looked up once a second.
  // A run of this process is drawn again each second too, for the time its steps at work have taken so far.
  const elsewhere = !!run && run.status === "running" && app.collab.runsElsewhere(run.id)
  const ticking = elsewhere || run?.status === "running"
  const [, tick] = useState(0)
  useEffect(() => { if (!ticking) return; const t = setInterval(() => tick(n => n + 1), 1000); return () => clearInterval(t) }, [ticking])
  const scroll = useRef<ScrollBoxRenderable>(null)
  useKeys(e => {
    if (!run) return
    if (plain(e, "x") && elsewhere) { e.preventDefault(); app.toast(`Not stopped. ${ELSEWHERE_RUN} It can only be stopped there.`, "info") }
    // one key must not end the work of several agents: it asks first, and the way out of the question is not called "Cancel"
    else if (plain(e, "x") && run.status === "running") {
      e.preventDefault()
      const busy = run.steps.filter(s => s.status === "running").length
      app.confirm({ title: "Stop this run?", danger: true, confirm: "Stop the run", cancel: "Keep running",
        body: `${busy === 1 ? "1 agent is" : `${busy} agents are`} working on it and will be stopped. What they have done so far stays in their conversations.`,
        onConfirm: () => void app.collab.cancel(run.id) })
    }
    else if (plain(e, "r") && run.status !== "running") {
      e.preventDefault()
      // The same work as a new run. This view goes over to it before its first agent starts, so that the agents'
      // panes open beside it and the run that is over does not stand here looking as if nothing had happened.
      const next = app.collab.retry(run.id)
      if (next && paneId) app.workspace.setContent(paneId, { type: "activity", runId: next.id })
    }
  })
  if (!run) return <box flexGrow={1} padding={1}><text fg={c.muted} wrapMode="word">No collaboration has run yet. Press {chordLabel(app.keys.leader)} then c to start one.</text></box>
  const messages = app.lab.store.collabMessages(run.id)
  const tone = run.status === "completed" ? c.good : run.status === "running" ? c.agent : run.status === "cancelled" ? c.muted : c.error
  return <box flexGrow={1} minHeight={0}>
    <box flexShrink={0} paddingX={1}>
      {(() => { const head = runHead(run, messages.length, width - 2); return <text wrapMode="none"><span fg={c.text} attributes={BOLD}>{head.name}</span><span fg={tone}>{`  ${head.status}`}</span><span fg={c.faint}>{head.counts ? `  ${head.counts}` : ""}</span></text> })()}
      <text fg={c.muted} wrapMode="none">{crop(run.input.replace(/\s+/g, " "), width - 2)}</text>
      {run.steps.map(s => <text key={s.id} wrapMode="none">
        <span fg={s.status === "completed" ? c.good : s.status === "running" ? c.agent : s.status === "failed" || s.status === "blocked" ? c.error : c.faint}>{`${STEP_GLYPH[s.status]} `}</span>
        <span fg={c.text}>{pad(s.id, 12)}</span><span fg={c.agent}>{pad(s.agent, 14)}</span>
        <span fg={c.faint}>{stepLine(s, Math.max(8, width - 30))}</span>
      </text>)}
      {run.note ? <text fg={c.warn} wrapMode="word">{run.note}</text> : null}
    </box>
    <box height={1} flexShrink={0} border={["top"]} borderColor={c.border} />
    <scrollbox ref={scroll} focused={active} flexGrow={1} minHeight={0} stickyScroll stickyStart="bottom" verticalScrollbarOptions={{ visible: false }}>
      {messages.map(m => <box key={m.id} paddingX={1} flexShrink={0} marginBottom={1}>
        {(() => { const head = messageHead(m, width - 2); return <text wrapMode="none"><span fg={c.agent} attributes={BOLD}>{head.from}</span><span fg={c.faint}>{" → "}</span><span fg={c.agent} attributes={BOLD}>{head.to}</span><span fg={c.faint}>{head.rest ? `  ${head.rest}` : ""}</span></text> })()}
        {(() => {
          const shown = messageLines(m.body, width - 2)
          const whose = m.from === "roguescientist" ? m.to : m.from
          return <>
            <text fg={c.muted} wrapMode="none">{shown.lines.join("\n")}</text>
            {shown.cut ? <text fg={c.faint} wrapMode="none">{crop(`… the rest is in the conversation of ${whose}`, width - 2)}</text> : null}
          </>
        })()}
      </box>)}
    </scrollbox>
    <box height={1} flexShrink={0} paddingX={1}><text fg={c.faint} selectable={false} wrapMode="none">{!active ? "" : elsewhere ? crop(ELSEWHERE_RUN, width - 2) : run.status === "running" ? "X stop this run" : "R run again"}</text></box>
  </box>
}
