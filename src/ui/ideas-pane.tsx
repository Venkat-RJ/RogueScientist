/**
 * The Ideas pane: what was thought of in a run and has no answer yet, in a few rows under the Board of a
 * Laboratory conversation. The rows and their words are made in kit/ideas.ts; this draws them.
 *
 * It is read from the record every few seconds: an idea is answered by a command of the agent that leads, which is
 * another process, and nothing on the bus says so.
 */
import { useEffect, useMemo, useState } from "react"
import { directionsFor } from "../collab/directions"
import { pathIdeasCount } from "../collab/ideas"
import { useActive, useApp, useStoreStamp, useTheme, useTopic } from "./context"
import { Section } from "./section"
import { ideasView, type IdeaTone } from "./kit/ideas"
import { fit } from "./kit/layout"
import { agentMark } from "../core/marks"

/** How often the record is read again. */
const LOOK_MS = 3000

/** The rows of a conversation as the pane shows them: also what the edge of the pane says (workspace-view.tsx). */
export function ideasOfConversation(app: ReturnType<typeof useApp>, sessionId: string) {
  try { return directionsFor(app.lab.store, sessionId) } catch { return [] }
}

export function IdeasPane({ sessionId, width, height, boxed }: {
  sessionId: string; width: number; height: number
  /** In a frame of its own, the title of the pane in its edge: where the pane has the room (kit/section.ts). */
  boxed?: boolean
}) {
  const app = useApp()
  const c = useTheme()
  const active = useActive()
  const at = useTopic("sessions")
  const inner = Math.max(20, width - 4)
  const [tick, setTick] = useState(0)
  useEffect(() => { const timer = setInterval(() => setTick(n => n + 1), LOOK_MS); return () => clearInterval(timer) }, [])
  const [open, setOpen] = useState<string | undefined>()
  // the look is still made every few seconds, and the record is read again only when something was written to it
  const written = useStoreStamp(tick)
  const rows = useMemo(() => ideasOfConversation(app, sessionId), [sessionId, at, written])
  // the ideas the research paths said as they took them up: no rows here, but counted where nothing waits
  const said = useMemo(() => { try { return pathIdeasCount(app.lab.store, sessionId) } catch { return 0 } }, [sessionId, at, written])
  const view = useMemo(() => ideasView(rows, inner, { open, said, nameOf: provider => agentMark(app.lab.providers.get(provider)?.name ?? provider).short }), [rows, inner, open, said])
  const tone: Record<IdeaTone, string> = { text: c.text, muted: c.muted, faint: c.faint, mark: c.warn }
  const inside = () => <>
    <scrollbox focusable={false} flexGrow={1} minHeight={0} verticalScrollbarOptions={{ visible: false }}>
      {view.lines.map(line => <box key={line.key} height={1} flexShrink={0} onMouseDown={line.click ? e => { if (e.button === 0) { e.stopPropagation(); setOpen(was => (was === line.click ? undefined : line.click)) } } : undefined}>
        <text wrapMode="none" selectable={false}>{line.parts.map((part, n) => <span key={n} fg={tone[part.tone]}>{part.t}</span>)}</text>
      </box>)}
    </scrollbox>
    {view.waiting ? <text wrapMode="none" selectable={false} flexShrink={0} fg={c.faint}>{fit("A click on an idea opens it", inner)}</text> : null}
  </>
  return <box width={width} height={height} paddingLeft={boxed ? 0 : 2} paddingRight={boxed ? 0 : 2} paddingTop={boxed ? 0 : 1} overflow="hidden">
    {boxed ? <Section title="Ideas" glyph="✦" tone="warn" right={view.head} width={width} grow active={active}>{inside()}</Section> : inside()}
  </box>
}
