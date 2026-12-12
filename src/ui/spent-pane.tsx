/**
 * The Spent pane: what a run has used so far of time, tokens, compute and money, under the sub agents at the foot
 * of the middle column of a Laboratory conversation. The sums are made in board/spent.ts and the rows in kit/spent.ts; this
 * draws them.
 *
 * It counts while the run goes on: the sums are read again every second, which is a few rows of the record once
 * the first look has read them all, and the jobs every third second.
 */
import { useEffect, useMemo, useState } from "react"
import type { ComputeJob, ComputeResource } from "../compute/types"
import { goneOf, kept } from "../board/keep"
import { spentOf, type SpentNow } from "../board/spent"
import { useActive, useApp, useTheme } from "./context"
import { Section } from "./section"
import { spentView, type SpentTone } from "./kit/spent"
import { fit, span } from "./kit/layout"
import { agentMark } from "./kit/marks"

/** How often the sums are read again, and after how many of those looks the jobs are. */
const LOOK_MS = 1000, JOBS_EVERY = 3
/** The colour of a place jobs ran: a machine is no agent, and the services among them have their own. */
const PLACE: Record<string, string> = { "This Mac": "#8ab4f8", "This computer": "#8ab4f8", Kaggle: "#20beff", "Google Colab": "#f9ab00" }

/** The sums of a conversation that leads, as the pane and the edge of the pane read them. */
export function spentOfConversation(app: ReturnType<typeof useApp>, sessionId: string, jobs: ComputeJob[], resources?: ComputeResource[]): SpentNow | undefined {
  try {
    const store = app.lab.store
    return spentOf(store, sessionId, { jobs, resources, since: kept.get(sessionId)?.since, gone: goneOf(store), nameOf: provider => agentMark(app.lab.providers.get(provider)?.name ?? provider).short })
  } catch { return undefined }
}
/** What the edge of the pane says. */
export const spentHead = (s: SpentNow | undefined) => (s ? `${span(s.worked)} worked · ${s.agents.working + s.compute.running > 0 ? "counting" : "nothing at work"}` : "")

export function SpentPane({ sessionId, width, height, boxed }: {
  sessionId: string; width: number; height: number
  /** In a frame of its own, the title of the pane in its edge: where the pane has the room (kit/section.ts). */
  boxed?: boolean
}) {
  const app = useApp()
  const c = useTheme()
  const active = useActive()
  const inner = Math.max(20, width - 4)
  const [tick, setTick] = useState(0)
  useEffect(() => { const timer = setInterval(() => setTick(n => n + 1), LOOK_MS); return () => clearInterval(timer) }, [])
  const [open, setOpen] = useState(false)
  const cwd = app.lab.session(sessionId)?.record.cwd
  const jobsAt = Math.floor(tick / JOBS_EVERY)
  const jobs = useMemo(() => { try { return cwd && app.compute ? app.compute.listJobs(cwd) : [] } catch { return [] } }, [cwd, jobsAt])
  const resources = useMemo(() => { try { return app.compute?.lastDiscovered(24 * 3_600_000) } catch { return undefined } }, [jobsAt])
  const now = useMemo(() => spentOfConversation(app, sessionId, jobs, resources), [sessionId, jobs, resources, tick])
  const rows = Math.max(1, height - (boxed ? 2 : 1))
  const view = useMemo(() => spentView(now, inner, rows, { open, colorOf: name => PLACE[name] ?? agentMark(name).color }), [now, inner, rows, open])
  const tone: Record<SpentTone, string> = { bright: c.text, text: c.text, muted: c.muted, faint: c.faint, line: c.border }
  const more = now && rows > view.top + 1
  const inside = () => <>
    <scrollbox focusable={false} flexGrow={1} minHeight={0} verticalScrollbarOptions={{ visible: false }}>
      {view.lines.map((line, n) => <box key={line.key} height={1} flexShrink={0} onMouseDown={e => { if (e.button === 0) { e.stopPropagation(); setOpen(was => !was) } }}>
        <text wrapMode="none" selectable={false}>{line.parts.map((part, k) => <span key={k} fg={part.color ?? tone[part.tone ?? "text"]} attributes={part.tone === "bright" && n === 0 ? 1 : 0}>{part.t}</span>)}</text>
      </box>)}
    </scrollbox>
    {more && !open ? <text wrapMode="none" selectable={false} flexShrink={0} fg={c.faint}>{fit("A click opens every model, its tokens and its price", inner)}</text> : null}
  </>
  return <box width={width} height={height} paddingLeft={boxed ? 0 : 2} paddingRight={boxed ? 0 : 2} paddingTop={boxed ? 0 : 1} overflow="hidden">
    {boxed ? <Section title="Spent" glyph="◷" tone="accent" right={view.head} width={width} grow active={active}>{inside()}</Section> : inside()}
  </box>
}
