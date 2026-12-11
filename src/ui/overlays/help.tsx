import { useRef } from "react"
import type { ScrollBoxRenderable } from "@opentui/core"
import { chordLabel, plain, useApp, useKeys, useTheme } from "../context"
import { BOLD, pad } from "../primitives"
import { fit, Frame, type OverlayProps } from "./frame"

/** The menus behind the menu key. The same tables drive the on-screen hints and this help page. */
export const MODE_KEYS: Record<string, Array<[string, string]>> = {
  leader: [["n", "new conversation"], ["p", "pane…"], ["t", "tab…"], ["r", "resize…"], ["m", "move…"], ["x", "close pane"], ["z", "maximize"], ["w", "floating panes"],
    ["s", "conversations"], ["a", "agent / model"], ["o", "General / Lab"], ["i", "inbox"], ["c", "collaborate"], ["l", "activity log"], ["e", "settings"], ["Space", "search commands"], ["←↓↑→", "focus pane"],
    ["Tab", "next pane"], ["1-9", "go to tab"], ["[ ]", "prev / next tab"], ["?", "help"], ["q", "quit"]],
  pane: [["r", "split right"], ["d", "split down"], ["s", "stack"], ["a", "floating"], ["e", "float / embed"], ["b", "break to tab"], ["t", "terminal"], ["g", "git diff"], ["f", "preview file"], ["o", "Agents pane"], ["c", "Compute pane"], ["x", "close"], ["z", "maximize"], ["←↓↑→", "focus"]],
  tab: [["n", "new tab"], ["r", "rename"], ["d", "directory"], ["x", "close"], ["u", "reopen closed"], ["← →", "switch"], ["< >", "reorder"], ["1-9", "go to tab"]],
  resize: [["←↓↑→", "move the border"], ["=", "equal sizes"], ["⏎ / Esc", "done"]],
  move: [["←↓↑→", "swap with neighbour"], ["⏎ / Esc", "done"]],
}

/**
 * The menu of a command mode laid out for a width. The column of keys is as wide as the longest key name of that
 * mode: a key name cut short ("⏎ / E…") names a key that does not exist. A cell is as wide as the longest entry
 * needs and no wider, so a narrow terminal gets more columns and the menu covers fewer rows of the work behind it.
 */
export function modeMenu(mode: string, W: number): { items: Array<[string, string]>; keyW: number; cellW: number; cols: number; rows: number } {
  const items = MODE_KEYS[mode] ?? []
  const keyW = Math.max(6, ...items.map(([key]) => Bun.stringWidth(key) + 1))
  const whatW = Math.max(0, ...items.map(([, what]) => Bun.stringWidth(what)))
  const cellW = Math.max(keyW + 1, Math.min(keyW + whatW + 2, W - 2))
  const cols = Math.max(1, Math.min(items.length, Math.floor((W - 2) / cellW)))
  return { items, keyW, cellW, cols, rows: Math.ceil(items.length / cols) }
}

export function Help({ W, H }: OverlayProps) {
  const app = useApp()
  const c = useTheme()
  const scroll = useRef<ScrollBoxRenderable>(null)
  const k = app.keys
  const L = chordLabel(k.leader)
  useKeys(e => {
    if (plain(e, "escape") || plain(e, "q") || plain(e, "return")) { e.preventDefault(); app.close() }
    else if (plain(e, "up")) { e.preventDefault(); scroll.current?.scrollBy(-2) }
    else if (plain(e, "down")) { e.preventDefault(); scroll.current?.scrollBy(2) }
    else if (plain(e, "pageup")) { e.preventDefault(); scroll.current?.scrollBy(-0.8, "viewport") }
    else if (plain(e, "pagedown") || plain(e, "space")) { e.preventDefault(); scroll.current?.scrollBy(0.8, "viewport") }
  })
  type Section = [string, Array<[string, string]>]
  const S: Record<string, Section> = {
    any: ["Anywhere", [[chordLabel(k.palette), "search commands"], [L, "menu (then one key)"], [chordLabel(k.sessions), "conversations"], [chordLabel(k.models), "agent and model"], [chordLabel(k.inbox), "inbox"],
      [chordLabel(k.logs), "activity log"], [chordLabel(k.help), "this help"], [chordLabel(k.quit), "quit"], ["Alt+←↓↑→", "focus pane (if Alt works)"],
      // a shell takes every other key itself, so the list above is not true there
      ["Terminal pane", `only ${L} and the F keys`]]],
    chat: ["Conversation", [["Enter", "send"], [chordLabel(k.newline), "new line"], ["↑ ↓", "prompt history"], [chordLabel(k.cancel), "stop the running turn"], ["Ctrl+R", "retry last message"], ["Ctrl+F", "search"],
      ["PgUp PgDn", "scroll"], ["Tab", "inspect tools / requests"]]],
    inspect: ["Inspecting", [["↑ ↓", "select a tool call"], ["Enter", "expand or collapse"], ["E", "expand all"], ["Y", "copy last answer"], ["Home End", "top / bottom"], ["Esc", "back to the composer"]]],
    ask: ["Permission request", [["A", "allow once"], ["S", "always allow (press twice)"], ["D", "deny"], ["← →  Enter", "choose"]]],
    leader: [`${L} then`, MODE_KEYS.leader!], pane: [`${L} p then`, MODE_KEYS.pane!], tab: [`${L} t then`, MODE_KEYS.tab!], resize: [`${L} r then`, MODE_KEYS.resize!], move: [`${L} m then`, MODE_KEYS.move!],
    mouse: ["Mouse", [["click", "focus a pane, tab or button"], ["click outside", "close a menu"], ["drag border", "resize"], ["drag tab", "reorder"], ["drag title", "move a floating pane"], ["wheel", "scroll"]]],
  }
  const f = fit(W, H, 134, 40)
  const cols = f.inner >= 126 ? 3 : f.inner >= 84 ? 2 : 1
  // Direct keys read down the left and the menus down the right, so the first screen
  // holds what is needed most: the global keys, the conversation keys and the whole menu.
  const layout = cols === 3 ? [["any", "chat", "inspect", "ask"], ["leader", "resize", "move"], ["pane", "tab", "mouse"]]
    : cols === 2 ? [["any", "chat", "inspect", "ask", "mouse"], ["leader", "pane", "tab", "resize", "move"]]
    : [["any", "chat", "inspect", "ask", "leader", "pane", "tab", "resize", "move", "mouse"]]
  const columns = layout.map(ids => ids.map(id => S[id]!))
  const colW = Math.floor((f.inner - (cols - 1) * 2 - 1) / cols)
  const keyW = 14
  const tallest = Math.max(...columns.map(col => col.reduce((n, [, rows]) => n + rows.length + 2, 0)))
  const scrolls = tallest > f.h - 4
  return <Frame W={W} H={H} width={134} height={40} title="Keyboard" right={`the main keys can be changed in settings · ${L} e`} footer={scrolls ? "↑↓ PgUp PgDn scroll for more · Esc close" : "Esc close"}>
    <scrollbox ref={scroll} flexGrow={1} minHeight={0}
      verticalScrollbarOptions={{ visible: scrolls, showArrows: false, trackOptions: { backgroundColor: c.panel, foregroundColor: c.border } }}>
      <box flexDirection="row" gap={2}>
        {columns.map((col, ci) => <box key={ci} width={colW} flexShrink={0}>
          {col.map(([title, rows]) => <box key={title} flexShrink={0} marginTop={1}>
            <text fg={c.faint} attributes={BOLD} selectable={false}>{title.toUpperCase()}</text>
            {rows.map(([key, what]) => <text key={key + what} wrapMode="none" selectable={false}><span fg={c.accent}>{pad(key, keyW)}</span><span fg={c.text}>{pad(what, colW - keyW)}</span></text>)}
          </box>)}
        </box>)}
      </box>
    </scrollbox>
  </Frame>
}
