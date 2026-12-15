import { useRef, useState } from "react"
import { plain, useApp, useKeys, useTheme } from "../context"
import { THEMES } from "../../config/theme"
import { clamp, listKeys, pad, windowStart } from "../primitives"
import { fit, Frame, Row, type OverlayProps } from "./frame"

/** The rows around the list: border, title, a blank row, footer, border. */
const AROUND = 5

/** Theme list with live preview: moving the selection repaints the whole app. */
export function Themes({ W, H }: OverlayProps) {
  const app = useApp()
  const c = useTheme()
  const original = useRef(c.name)
  const [index, setIndex] = useState(Math.max(0, THEMES.findIndex(t => t.name === c.name)))
  const move = (i: number) => { const to = clamp(i, 0, THEMES.length - 1); setIndex(to); app.setTheme(THEMES[to]!.name, true) }
  const choose = (i: number) => { app.setTheme(THEMES[i]!.name); app.close() }
  // every theme has a row; on a terminal too short for all of them the list scrolls with the selection
  const f = fit(W, H, 46, THEMES.length + AROUND)
  const shown = Math.max(1, f.h - AROUND)
  const start = windowStart(index, shown, THEMES.length)
  useKeys(e => {
    if (listKeys(e, index, THEMES.length, move, shown, true)) return
    if (plain(e, "return")) { e.preventDefault(); choose(index) }
    else if (plain(e, "escape")) { e.preventDefault(); app.setTheme(original.current, true); app.close() }
  })
  return <Frame W={W} H={H} width={46} height={THEMES.length + AROUND} title="Theme" footer="↑↓ preview · ⏎ keep · Esc cancel"
    scroll={{ start, shown, total: THEMES.length }} onWheel={d => move(index + d)}>
    <box height={1} flexShrink={0} />
    {THEMES.slice(start, start + shown).map((t, k) => { const i = start + k; return <Row key={t.name} selected={i === index} onPress={() => choose(i)}>
      <text wrapMode="none" selectable={false}>
        <span fg={i === index ? c.accent : c.faint}>{i === index ? " ▸ " : "   "}</span>
        <span fg={c.text}>{pad(t.label, 20)}</span>
        {[t.accent, t.agent, t.good, t.warn, t.error].map((col, n) => <span key={n} fg={col} bg={t.bg}>{" ● "}</span>)}
      </text>
    </Row> })}
  </Frame>
}
