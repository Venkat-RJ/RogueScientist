/**
 * The Prior work page of a conversation that leads research: the literature survey of the project. How the survey
 * stands that Rogue Scientist starts before the first research paths, what is established, the lines of work with the
 * works of each, what is open, and the lists of the record (prior/store.ts). The rows are made in kit/prior.ts;
 * this draws them.
 *
 * It is a page of its own, in a tab of its own, as the Analytics page is. The record and the survey's text are
 * files that agents in other processes write, and nothing on the bus says so: each is read again when it was
 * written since the last look. While the survey is at work the lines of work fill as it notes each work.
 *
 * The person saw a run in which the one that led searched after its first paths had started and no sub agent
 * searched at all, and asked where the survey was (2026-12-12): this page is where it is seen.
 */
import { useEffect, useMemo, useState } from "react"
import { statSync } from "node:fs"
import { join } from "node:path"
import { readScoreFile } from "../board/judge"
import { searchRoutes } from "../prior/search"
import { PRIOR_DIR, SURVEY_FILE, readRows, readSurvey } from "../prior/store"
import { SURVEY } from "../prior/survey"
import { pathOf } from "../collab/helpers"
import { plain, useApp, useKeys, useTheme, useTopic } from "./context"
import { BOLD } from "./primitives"
import { SCORE_FILE, latestBrief } from "./kit/board"
import { fit, wrapText } from "./kit/layout"
import { priorView, type PriorTone } from "./kit/prior"

/** How often the page looks whether the record was written, in milliseconds. */
const LOOK_MS = 3000

export function PriorPane({ sessionId, width, height }: { sessionId: string; width: number; height: number }) {
  const app = useApp(), c = useTheme()
  const at = useTopic("sessions")
  const [tick, setTick] = useState(0)
  useEffect(() => { const timer = setInterval(() => setTick(n => n + 1), LOOK_MS); return () => clearInterval(timer) }, [])
  const lead = app.lab.session(sessionId)
  const cwd = lead?.record.cwd ?? (() => { try { return app.lab.store.session(sessionId)?.cwd } catch { return undefined } })()
  const written = useMemo(() => { try { const s = statSync(join(cwd ?? "", PRIOR_DIR, "record.jsonl")); return `${s.size}:${s.mtimeMs}` } catch { return "" } }, [cwd, tick])
  const rows = useMemo(() => { try { return cwd ? readRows(cwd) : [] } catch { return [] } }, [cwd, written])
  const surveyed = useMemo(() => { try { const s = statSync(join(cwd ?? "", SURVEY_FILE)); return `${s.size}:${s.mtimeMs}` } catch { return "" } }, [cwd, tick])
  // the survey as written is that of the survey the record has as ended: one that is at work, or that brought none, has no text here
  const survey = useMemo(() => { try { return cwd && surveyed && rows.findLast(r => r.kind === "survey")?.state === "ended" ? readSurvey(cwd) : undefined } catch { return undefined } }, [cwd, surveyed, rows])
  const scored = useMemo(() => { try { const s = statSync(join(cwd ?? "", SCORE_FILE)); return `${s.size}:${s.mtimeMs}` } catch { return "" } }, [cwd, tick])
  const read = useMemo(() => { try { return cwd ? readScoreFile(cwd) : undefined } catch { return undefined } }, [cwd, scored])
  const better = lead ? latestBrief([...lead.history, ...lead.items])?.brief.goal?.better : undefined
  const lowerIsBetter = read?.goal ? read.goal === "min" : better ? better === "lower" : undefined
  // who a conversation is, as the sub agents are named: the survey, the agent that leads, a research path by its name
  const whoOf = useMemo(() => {
    const names = new Map<string, string>()
    try { for (const r of app.lab.store.sessions(1000)) names.set(r.id, r.id === sessionId ? "the agent" : SURVEY.test(r.title) ? "the survey" : r.parentId === sessionId ? pathOf(r.title) ?? "a sub agent" : "another conversation") } catch { /* said without names */ }
    return (id: string) => names.get(id)
  }, [sessionId, at])
  const canSearch = useMemo(() => searchRoutes().length > 0, [])
  const inner = Math.max(10, width - 4), now = Date.now()
  const [open, setOpen] = useState<string | undefined>()
  // what the person opened or shut against how it first stands: a line of work is open, a list is shut
  const [flipped, setFlipped] = useState<ReadonlySet<string>>(new Set())
  const view = useMemo(() => priorView(rows, inner, { now, canSearch, whoOf, flipped, ...(survey ? { survey } : {}), ...(open ? { open } : {}), ...(lowerIsBetter !== undefined ? { lowerIsBetter } : {}), ...(read?.best ? { ownBest: read.best.score } : {}) }), [rows, survey, inner, open, flipped, lowerIsBetter, read?.best?.score, whoOf, Math.floor(now / 60_000)])
  const move = (by: number) => { if (!view.order.length) return; const i = open ? view.order.indexOf(open) : -1; setOpen(view.order[Math.max(0, Math.min(view.order.length - 1, i + by))]) }
  const click = (id: string) => {
    if (id.startsWith("work:")) { const url = id.slice(5); setOpen(was => (was === url ? undefined : url)) }
    else setFlipped(was => { const next = new Set(was); if (!next.delete(id)) next.add(id); return next })
  }
  useKeys(e => {
    if (plain(e, "j") || plain(e, "down")) { e.preventDefault(); move(1) }
    else if (plain(e, "k") || plain(e, "up")) { e.preventDefault(); move(-1) }
  })
  const tone: Record<PriorTone, string> = { text: c.text, bold: c.text, muted: c.muted, faint: c.faint, run: c.agent, good: c.good, star: c.accent }
  return <box width={width} height={height} paddingLeft={2} paddingRight={2} paddingTop={1} overflow="hidden">
    {/* each row keeps its row: a head that may shrink loses one to the list under it */}
    {view.head.flatMap((said, n) => wrapText(said.t, inner).map((row, m) => <text key={`${n}:${m}`} wrapMode="none" selectable={false} flexShrink={0} fg={tone[said.tone]} attributes={n === 0 ? BOLD : 0}>{row}</text>))}
    <scrollbox focusable={false} flexGrow={1} minHeight={0} marginTop={1} verticalScrollbarOptions={{ visible: false }}>
      {view.lines.map(line => <box key={line.key} height={1} flexShrink={0} onMouseDown={line.click ? e => { if (e.button === 0) { e.stopPropagation(); click(line.click!) } } : undefined}>
        <text wrapMode="none" selectable={false}>{line.parts.map((part, n) => <span key={n} fg={tone[part.tone]} attributes={part.tone === "bold" ? BOLD : 0}>{part.t}</span>)}</text>
      </box>)}
    </scrollbox>
    {view.lines.some(l => l.click) ? <text wrapMode="none" selectable={false} flexShrink={0} fg={c.faint}>{fit("A click opens or shuts a work, a line of work or a list · J and K move", inner)}</text> : null}
  </box>
}
