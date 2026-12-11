import { useEffect, useMemo, useRef, useState } from "react"
import type { Item, NativeSessionRef, SessionRecord } from "../../core/types"
import { tildify } from "../../store/paths"
import { plain, useApp, useKeys, useTheme, useTopic } from "../context"
import { ago, BOLD, clamp, compact, crop, cropStart, fitParts, fuzzy, listKeys, pad, SearchField, Spinner, windowStart } from "../primitives"
import { fit, Frame, Row, type OverlayProps } from "./frame"
import { previewLines, wrap } from "../preview-text"
import { standingOf } from "../status-text"

type Entry = { key: string; title: string; provider: string; cwd: string; model?: string; updatedAt: number; own?: SessionRecord; native?: NativeSessionRef }
const PAGE = 80
/** The project a directory is, as people name it: its last part. */
export const projectOf = (cwd: string) => tildify(cwd).split("/").filter(Boolean).pop() ?? "/"

/** What the keys do here, the ones needed first before the rest: a narrow list drops whole hints from the end. */
export const SESSIONS_KEYS = ["⏎ open", "Esc close", "Ctrl+S split", "Ctrl+T new tab", "Tab source", "Ctrl+D this directory", "Ctrl+X remove"]

/** Every conversation Rogue Scientist knows about: its own and the ones found in other applications' histories. */
export function Sessions({ W, H }: OverlayProps) {
  const app = useApp()
  const c = useTheme()
  useTopic("sessions"); useTopic("discovery"); useTopic("attention")
  const { lab, workspace: ws, discovery } = app
  const [query, setQuery] = useState("")
  const [index, setIndex] = useState(0)
  const [filter, setFilter] = useState("all")
  const [here, setHere] = useState(false)
  const [limit, setLimit] = useState(PAGE)
  const [preview, setPreview] = useState<{ key: string; items: Item[] | null; error?: string }>({ key: "", items: null })
  const cache = useRef(new Map<string, Item[]>())

  const counts = discovery.state.counts
  const filters = ["all", "roguescientist", ...Object.keys(counts).filter(p => counts[p])]
  const name = (id: string) => lab.providers.get(id)?.name ?? (id === "antigravity" ? "Antigravity" : id === "opencode" ? "OpenCode" : id === "pi" ? "Pi" : id.replace(/^acp:/, ""))
  const cwd = ws.tab.cwd

  const { entries, more } = useMemo(() => {
    const own = lab.recentSessions(500).filter(s => (s.title !== "New conversation" || s.status !== "idle")
      && (filter === "all" || (filter === "roguescientist" ? s.origin === "roguescientist" : s.provider === filter)) && (!here || s.cwd === cwd)
      && fuzzy(query, `${s.title} ${s.cwd} ${s.provider} ${s.model ?? ""}`))
    const seen = new Set(own.filter(s => s.nativeId).map(s => `${s.provider}:${s.nativeId}`))
    const native = filter === "roguescientist" ? [] : lab.store.native({ search: query.trim() || undefined, provider: filter === "all" ? undefined : filter, cwd: here ? cwd : undefined, limit })
    const list: Entry[] = [
      ...own.map(s => ({ key: s.id, title: s.title, provider: s.provider, cwd: s.cwd, model: s.model, updatedAt: s.updatedAt, own: s })),
      ...native.filter(n => !seen.has(`${n.provider}:${n.nativeId}`)).map(n => ({ key: `${n.provider}:${n.nativeId}`, title: n.title, provider: n.provider, cwd: n.cwd, model: n.model, updatedAt: n.updatedAt, native: n })),
    ].sort((a, b) => b.updatedAt - a.updatedAt)
    return { entries: list, more: native.length >= limit }
  }, [query, filter, here, limit, lab.bus.version("sessions"), lab.bus.version("discovery")])
  const at = Math.min(index, Math.max(0, entries.length - 1))
  const sel = entries[at]
  // lazy loading: fetch the next page when the selection nears the end of what is loaded
  useEffect(() => { if (more && at > entries.length - 12) setLimit(l => l + PAGE) }, [at, more, entries.length])

  const f = fit(W, H, 150, 44)
  const split = f.inner >= 96
  const listW = split ? Math.floor(f.inner * 0.5) : f.inner
  const prevW = split ? f.inner - listW - 3 : 0
  const listH = f.h - 7
  const start = windowStart(at, listH, entries.length)

  useEffect(() => {
    if (!sel || !split) return
    const hit = cache.current.get(sel.key)
    if (hit) { setPreview({ key: sel.key, items: hit }); return }
    setPreview({ key: sel.key, items: null })
    const t = setTimeout(async () => {
      try {
        let items = sel.own ? lab.store.lastItems(sel.own.id, 14) : await discovery.load(sel.native!, { tailOnly: true })
        // an imported conversation that has few turns of its own yet: fill the preview from the original history
        if (sel.own?.origin === "native" && sel.own.nativeId && items.length < 14) {
          const ref = lab.store.nativeOne(sel.own.provider, sel.own.nativeId)
          if (ref) items = [...(await discovery.load(ref, { tailOnly: true }).catch(() => [])), ...items]
        }
        const tail = items.filter(i => i.kind !== "reasoning").slice(-14)
        cache.current.set(sel.key, tail)
        setPreview(p => (p.key === sel.key ? { key: sel.key, items: tail } : p))
      } catch (err) { setPreview(p => (p.key === sel.key ? { key: sel.key, items: [], error: (err as Error).message } : p)) }
    }, sel.own ? 0 : 140)
    return () => clearTimeout(t)
  }, [sel?.key, split])

  // the mode is passed on only when the conversation has one: most have none, and take the tab's
  const spaceArg = (space: "general" | "laboratory" | undefined): ["general" | "laboratory"] | [] => (space ? [space] : [])
  const openIn = (e: Entry | undefined, where: "current" | "split" | "tab") => {
    if (!e) return
    if (e.native && !lab.providers.has(e.provider)) {
      // history from an application Rogue Scientist cannot drive: show it without pretending it can continue
    }
    const id = e.own ? e.own.id : lab.openNative(e.native!).record.id
    // refused (no room for another pane): the reason is shown and the list stays, so it can be opened another way
    if (app.did(ws.openSession(id, where, undefined, e.cwd, ...spaceArg(e.own?.space)))) app.close()
  }
  const remove = (e: Entry | undefined) => {
    if (!e?.own) { app.toast("Only Rogue Scientist's own records can be removed. Other applications' histories are read-only.", "info"); return }
    // what its agent left running in the background (a training run) stops with the agent's process: said first
    const jobs = lab.runningJobs(e.own.id)
    const running = jobs.length ? ` ${jobs.length === 1 ? `The command it left running in the background (${jobs[0]!.what.length > 48 ? `${jobs[0]!.what.slice(0, 47)}…` : jobs[0]!.what}) stops with it.` : `The ${jobs.length} commands it left running in the background stop with it.`}` : ""
    app.confirm({ title: "Remove this conversation from Rogue Scientist?", danger: true, confirm: "Remove",
      body: `"${e.title}" will be removed from Rogue Scientist's database and its agent process stopped.${running}${e.own.nativeId ? ` The original ${name(e.provider)} session file is not touched.` : ""}`,
      onConfirm: () => {
        const id = e.own!.id
        // The record goes first. When it cannot be removed (its turn runs in another Rogue Scientist, or the database refused)
        // the conversation says why, and the panes that show it stay as they are.
        if (!lab.deleteSession(id)) {
          const why = lab.session(id)?.items.findLast(i => i.kind === "notice")
          app.toast(why?.kind === "notice" && why.text.startsWith("Not removed.") ? why.text : `Not removed: "${e.title}" is still in Rogue Scientist's database.`, "error")
          return
        }
        for (const t of ws.state.tabs) for (const p of ws.allPanes(t)) if ((p.content.type === "session" || p.content.type === "board") && p.content.sessionId === id) ws.setContent(p.id, { type: "new" })
      } })
  }
  useKeys(e => {
    if (listKeys(e, at, entries.length, setIndex, listH - 2)) return
    if (plain(e, "return")) { e.preventDefault(); openIn(sel, "current") }
    else if (e.ctrl && e.name === "s") { e.preventDefault(); openIn(sel, "split") }
    else if (e.ctrl && e.name === "t") { e.preventDefault(); openIn(sel, "tab") }
    else if (e.ctrl && e.name === "x") { e.preventDefault(); remove(sel) }
    else if (e.ctrl && e.name === "d") { e.preventDefault(); setHere(h => !h); setIndex(0) }
    else if (plain(e, "tab")) { e.preventDefault(); setFilter(filters[(filters.indexOf(filter) + (e.shift ? filters.length - 1 : 1)) % filters.length]!); setIndex(0); setLimit(PAGE) }
    else if (plain(e, "escape")) { e.preventDefault(); app.close() }
  })

  // how many there are; with a search or a filter on, how many of them are shown
  const narrowed = !!query.trim() || filter !== "all" || here
  const said = `${entries.length}${more ? "+" : ""} ${narrowed ? "shown" : entries.length === 1 && !more ? "conversation" : "conversations"}`
  const provW = 12, timeW = 4, projW = 14
  // Which project a conversation belongs to, where the list is wide enough to say it and they are not all in one directory anyway.
  const showProject = listW >= 66 && !here
  const titleW = Math.max(10, listW - 5 - provW - timeW - 2 - (showProject ? projW + 1 : 0))
  // How a conversation of Rogue Scientist's own stands, in the marks the tab bar and the pane titles use. It has its own column: the cursor does not hide it.
  const open = lab.openAttention()
  const standing = (e: Entry | undefined): { glyph: string; fg: string; said: string } | undefined => {
    const own = e?.own
    if (!own) return undefined
    const st = standingOf(own.status, open.filter(a => a.sessionId === own.id).map(a => a.kind))
    return { glyph: st.glyph, fg: c[st.tone], said: st.said }
  }
  const selStanding = standing(sel)
  const lines: Array<{ text: string; tone: "accent" | "text" | "faint" | "muted" | "warn" }> = []
  if (split && preview.key === sel?.key && preview.items) for (const it of preview.items) {
    if (it.kind === "user") { wrap(it.text, prevW - 2, 5).forEach(l => lines.push({ text: "▌ " + l, tone: "accent" })); lines.push({ text: "", tone: "faint" }) }
    else if (it.kind === "assistant") { previewLines(it.text, prevW, 8).forEach(l => lines.push({ text: l.text, tone: l.code ? "muted" : "text" })); lines.push({ text: "", tone: "faint" }) }
    else if (it.kind === "tool") lines.push({ text: crop(`  ${it.status === "error" ? "✗" : "·"} ${it.title}`, prevW), tone: "faint" })
    else if (it.kind === "notice") lines.push({ text: crop(`! ${it.text}`, prevW), tone: "warn" })
  }
  const prevH = listH - 4
  const resumable = sel?.own ? (lab.providers.get(sel.provider)?.capabilities.resume || !sel.own.nativeId) && lab.providers.has(sel.provider) : sel?.native?.resumable && lab.providers.has(sel.provider)

  return <Frame W={W} H={H} width={150} height={44} title="Conversations" right={discovery.state.running ? "reading history…" : said}
    footer={fitParts(SESSIONS_KEYS, f.inner)}
    scroll={{ start, shown: listH, total: entries.length }} onWheel={d => setIndex(clamp(at + d * 3, 0, Math.max(0, entries.length - 1)))}>
    <SearchField value={query} onChange={v => { setQuery(v); setIndex(0); setLimit(PAGE) }} placeholder="Search titles, directories and models" />
    <box height={1} flexShrink={0} flexDirection="row" paddingLeft={1} gap={1}>
      {filters.map(id => <box key={id} flexShrink={0} paddingX={1} backgroundColor={filter === id ? c.raised : undefined} onMouseDown={e => { if (e.button === 0) { e.stopPropagation(); setFilter(id); setIndex(0) } }}>
        <text wrapMode="none" selectable={false}><span fg={filter === id ? c.accent : c.muted} attributes={filter === id ? BOLD : 0}>{id === "all" ? "All" : id === "roguescientist" ? "Rogue Scientist" : name(id)}</span>{counts[id] ? <span fg={c.faint}>{` ${counts[id]}`}</span> : null}</text>
      </box>)}
      <box flexGrow={1} />
      <text fg={here ? c.accent : c.faint} selectable={false} wrapMode="none">{here ? `only ${cropStart(tildify(cwd), 28)}` : "all directories"}</text>
    </box>
    <box height={1} flexShrink={0} />
    <box flexDirection="row" flexGrow={1} minHeight={0}>
      <box width={listW} flexShrink={0}>
        {entries.slice(start, start + listH).map((e, k) => {
          const i = start + k, on = i === at
          const st = standing(e)
          return <Row key={e.key} selected={on} onPress={() => (on ? openIn(e, "current") : setIndex(i))}>
            <text wrapMode="none" selectable={false}>
              <span fg={on ? c.accent : c.faint}>{on ? " ▸" : "  "}</span>
              <span fg={st?.fg ?? c.faint}>{` ${st?.glyph ?? " "} `}</span>
              <span fg={c.text}>{pad(e.title || "(untitled)", titleW)}</span>
              {showProject ? <span fg={c.muted}>{" " + pad(projectOf(e.cwd), projW)}</span> : null}
              <span fg={c.agent}>{" " + pad(name(e.provider), provW)}</span>
              <span fg={c.faint}>{" " + ago(e.updatedAt).padStart(timeW)}</span>
            </text>
          </Row>
        })}
        {!entries.length ? <box paddingLeft={3} flexDirection="row" gap={1}>{discovery.state.running ? <Spinner /> : null}<text fg={c.muted} wrapMode="word">{discovery.state.running ? "Reading earlier conversations…" : query ? "No conversation matches." : "No conversations yet."}</text></box> : null}
      </box>
      {split ? <box width={1} flexShrink={0} marginX={1} border={["left"]} borderColor={c.border} /> : null}
      {split ? <box width={prevW} flexShrink={0} overflow="hidden">
        {sel ? <>
          <text fg={c.text} attributes={BOLD} wrapMode="none">{crop(sel.title, prevW)}</text>
          <text wrapMode="none"><span fg={c.agent}>{name(sel.provider)}</span><span fg={c.muted}>{crop(`${sel.model ? ` · ${sel.model}` : ""}${!ago(sel.updatedAt) ? "" : ago(sel.updatedAt) === "now" ? " · just now" : ` · ${ago(sel.updatedAt)} ago`}${sel.native ? ` · ${compact(sel.native.sizeBytes)}B` : ""}`, prevW - name(sel.provider).length)}</span></text>
          <text fg={c.muted} wrapMode="none">{cropStart(tildify(sel.cwd), prevW)}</text>
          <text wrapMode="none">
            {selStanding?.said ? <><span fg={selStanding.fg}>{selStanding.said}</span><span fg={c.faint}>{" · "}</span></> : null}
            <span fg={resumable ? c.good : c.warn}>{crop(resumable ? (sel.own && !sel.own.nativeId ? "✓ Rogue Scientist conversation" : "✓ Can be continued") : `View only: ${sel.native?.readOnlyReason ?? (lab.providers.has(sel.provider) ? "this agent cannot continue earlier conversations" : `${name(sel.provider)} is not connected to Rogue Scientist`)}`, Math.max(1, prevW - (selStanding?.said ? selStanding.said.length + 3 : 0)))}</span>
          </text>
          <box height={1} flexShrink={0} />
          {preview.key !== sel.key || !preview.items ? <box flexDirection="row" gap={1}><Spinner /><text fg={c.faint}>Loading preview</text></box>
            : preview.error ? <text fg={c.error} wrapMode="word">{preview.error}</text>
            : !lines.length ? <text fg={c.faint}>No readable messages.</text>
            : lines.slice(-prevH).map((l, i) => <text key={i} fg={c[l.tone]} wrapMode="none" selectable={false}>{l.text || " "}</text>)}
        </> : null}
      </box> : null}
    </box>
  </Frame>
}
