import { useMemo, useState } from "react"
import { plain, useApp, useKeys, useTheme } from "../context"
import { buildActions, type Action } from "../actions"
import { BOLD, clamp, crop, fuzzy, listKeys, pad, SearchField, windowStart } from "../primitives"
import { fit, Frame, Row, type OverlayProps } from "./frame"

/** Searchable list of everything Rogue Scientist can do. */
export function Palette({ W, H }: OverlayProps) {
  const app = useApp()
  const c = useTheme()
  const [query, setQuery] = useState("")
  const [index, setIndex] = useState(0)
  const actions = useMemo(() => buildActions(app), [])
  const shown = useMemo(() => actions.filter(a => fuzzy(query, `${a.title} ${a.group} ${a.detail ?? ""}`)), [query])
  const at = Math.min(index, Math.max(0, shown.length - 1))
  const f = fit(W, H, 76, 26)
  const listH = f.h - 8

  // flat rows: group headings appear only while browsing, not while searching
  const rows: Array<{ head: string } | { action: Action; i: number }> = []
  shown.forEach((a, i) => { if (!query.trim() && a.group !== shown[i - 1]?.group) rows.push({ head: a.group }); rows.push({ action: a, i }) })
  const selectedRow = rows.findIndex(r => "action" in r && r.i === at)
  const start = windowStart(selectedRow, listH, rows.length)

  const run = (a: Action | undefined) => { if (!a) return; app.close(); a.run() }
  useKeys(e => {
    if (listKeys(e, at, shown.length, setIndex, listH - 2)) return
    if (plain(e, "return")) { e.preventDefault(); run(shown[at]) }
    else if (plain(e, "escape")) { e.preventDefault(); app.close() }
  })
  const keyW = 12
  return <Frame W={W} H={H} width={76} height={26} title="Commands" right={`${shown.length} of ${actions.length}`} footer="↑↓ choose · ⏎ run · Esc close"
    scroll={{ start, shown: listH, total: rows.length }} onWheel={d => setIndex(clamp(at + d * 3, 0, Math.max(0, shown.length - 1)))}>
    <SearchField value={query} onChange={v => { setQuery(v); setIndex(0) }} placeholder="Type a command" />
    <box height={1} flexShrink={0} />
    {rows.slice(start, start + listH).map((r, k) => "head" in r
      ? <box key={"h" + r.head} height={1} flexShrink={0} paddingLeft={1}><text fg={c.faint} attributes={BOLD} selectable={false}>{r.head.toUpperCase()}</text></box>
      : <Row key={r.action.id} selected={r.i === at} onPress={() => run(r.action)}>
          <text wrapMode="none" selectable={false}>
            <span fg={r.i === at ? c.accent : c.faint}>{r.i === at ? " ▸ " : "   "}</span>
            <span fg={c.text}>{pad(r.action.title, f.inner - 4 - keyW)}</span>
            <span fg={c.muted}>{(r.action.keys ?? "").padStart(keyW)}</span>
          </text>
        </Row>)}
    {!shown.length ? <box paddingLeft={3}><text fg={c.muted}>No command matches "{crop(query, 30)}".</text></box> : null}
    <box flexGrow={1} />
    <box height={2} flexShrink={0} paddingLeft={3} border={["top"]} borderColor={c.border}><text fg={c.muted} wrapMode="none" selectable={false}>{crop(shown[at]?.detail ?? "", f.inner - 4)}</text></box>
  </Frame>
}
