/**
 * What an experiment tried, as a card of its Board: one row for each attempt of the score file, the newest first,
 * with the best that stands now in bold. A row opens to what the agent said about that attempt and what the turn
 * did. It stands beside the score's chart, in plain sight: the chart says how the score moved, the list says what
 * moved it.
 */
import { useMemo } from "react"
import { useTheme } from "./context"
import { BOLD, Spinner, clock } from "./primitives"
import { fit, wrapText } from "./kit/layout"
import { span } from "../core/format"
import { outcomeLine } from "./kit/runtime"
import { Card, cardInner } from "./kit/components"
import type { Outcome } from "./kit/derive"
import { gainText, scoreText, type Attempt, type AttemptTurn, type Attempts } from "./kit/attempts"
import { breadthRows, type Breadth } from "./kit/breadth"
import { agentMark, type Mark } from "../core/marks"

const MARK: Record<Attempt["kind"], string> = { best: "★", tie: "=", worse: "·", failed: "✗", out: "✗" }
/** A row with a note and no score was tried and did not fail: it does not get the cross. */
const NO_SCORE = "○"
/** How many rows of what the agent said an opened attempt shows; the rest is in the conversation. */
export const SAID_ROWS = 10
/** The id of an attempt's row, for scrolling to it. */
export const attemptRowId = (n: number) => `attempt-${n}`

/** What a row says at its right end: the score and the step it made, or why there is no score. */
function rightOf(a: Attempt, all: Attempts, wide: boolean): { score: string; step: string } {
  if (a.kind === "failed") return { score: "", step: "no score" }
  // a number reported outside keeps its number, as what the work is compared with: it was not taken back, and nothing of it is held here
  if (a.reported) return { score: a.score === undefined ? "" : scoreText(a.score, all.digits), step: wide || a.score === undefined ? "reported outside" : "" }
  if (a.kind === "out") return { score: "", step: a.why?.startsWith("disproved") ? "disproved" : "taken back" }
  const score = scoreText(a.score!, all.digits)
  if (!wide) return { score, step: "" }
  // a result from outside that is held here counts like any attempt: where it is from is what its row says
  if (a.outside) return { score, step: "from outside" }
  return { score, step: a.kind === "best" ? (a.gain === undefined ? "first" : gainText(a.gain, all.digits, all.goal)) : a.kind === "tie" ? "tie" : a.within ? "within the noise" : "no gain" }
}

/** The files a turn's commands wrote, on two rows at most, ending with how many are not named. */
export function writtenRows(text: string, width: number): string[] {
  const files = text.replace(/^Written by commands:\s*/, "").split(/,\s*/).map(f => f.trim()).filter(Boolean)
  if (!files.length) return []
  for (let n = files.length; n > 0; n--) {
    const rows = wrapText("wrote " + files.slice(0, n).join(", ") + (n < files.length ? `, and ${files.length - n} more` : ""), width)
    if (rows.length <= 2) return rows
  }
  return [fit("wrote " + files[0]!, width)]
}

function Row({ a, all, width, widths, selected, open, turn, outcome, from, by, onPress }: {
  a: Attempt; all: Attempts; width: number; widths: { score: number; step: number }; selected: boolean; open: boolean
  turn?: AttemptTurn; outcome?: Outcome
  /** Where the best row came from: who wrote it and whether its code is saved. */
  from?: string
  /** Whose attempt it is, when more than one agent has rows in the list. */
  by?: Mark
  onPress: (n: number) => void
}) {
  const c = useTheme()
  const tone = a.kind === "best" ? c.good : a.reported || a.none ? c.faint : a.kind === "failed" || a.kind === "out" ? c.error : c.faint
  const r = rightOf(a, all, widths.step > 0)
  // a row without a score says why across both columns; one with a score keeps its columns in line with the others
  const right = r.score ? r.score.padStart(widths.score) + (widths.step ? "  " + r.step.padEnd(widths.step) : "") : r.step
  const number = String(a.n).padStart(String(all.list[all.list.length - 1]!.n).length)
  const room = Math.max(6, width - 2 - 2 - number.length - 2 - Bun.stringWidth(right) - 2 - (by ? 2 : 0))
  const indent = 2 + number.length + 3, inner = Math.max(12, width - indent - 2)
  const said = open && turn?.said ? wrapText(turn.said, inner) : []
  const did = open ? [a.at === undefined ? "" : clock(a.at), outcome ? outcomeLine(outcome) : "", outcome && outcome.elapsedMs >= 1000 ? span(outcome.elapsedMs) : ""].filter(Boolean).join(" · ") : ""
  const nothing = open && !a.detail && !a.why && !said.length && !did && !a.times
  return <box id={attemptRowId(a.n)} flexShrink={0} onMouseDown={e => { if (e.button === 0) { e.stopPropagation(); onPress(a.n) } }}>
    <box height={1} flexDirection="row" backgroundColor={selected ? c.raised : undefined} paddingLeft={1} paddingRight={1}>
      <text wrapMode="none" selectable={false} flexGrow={1} flexShrink={1}>
        <span fg={tone} attributes={a.top ? BOLD : 0}>{(a.reported ? "◇" : a.none ? NO_SCORE : MARK[a.kind]) + " "}</span>
        <span fg={c.faint}>{number + "  "}</span>
        {by ? <span fg={by.color}>{by.glyph + " "}</span> : null}
        <span fg={a.top ? c.text : a.kind === "best" ? c.muted : c.faint} attributes={a.top ? BOLD : 0}>{fit(a.name, room - (a.times ? String(a.times).length + 3 : 0))}</span>
        {a.times ? <span fg={c.faint}>{`  ×${a.times}`}</span> : null}
      </text>
      <text wrapMode="none" selectable={false} flexShrink={0} fg={a.top ? c.good : a.kind === "best" ? c.muted : tone} attributes={a.top ? BOLD : 0}>{"  " + right}</text>
    </box>
    {open ? <box flexShrink={0} paddingLeft={indent} paddingRight={1} paddingBottom={1}>
      {a.times ? <text fg={c.faint} wrapMode="none">{fit(`${a.times} rows with this name, ${a.since} to ${a.n}, none of them a new best: the best of them is shown`, inner)}</text> : null}
      {a.why ? wrapText(a.why, inner).map((row, i) => <text key={`y${i}`} fg={c.warn} wrapMode="none">{row}</text>) : null}
      {a.detail ? wrapText(a.detail, inner).map((row, i) => <text key={`d${i}`} fg={c.muted} wrapMode="none">{row}</text>) : null}
      {said.length ? <box height={a.detail || a.why ? 1 : 0} flexShrink={0} /> : null}
      {said.slice(0, SAID_ROWS).map((row, i) => <text key={`s${i}`} fg={c.text} wrapMode="none">{row || " "}</text>)}
      {said.length > SAID_ROWS ? <text fg={c.faint} wrapMode="none" selectable={false}>{fit(`… ${said.length - SAID_ROWS} more rows in the conversation`, inner)}</text> : null}
      {did ? <box height={a.detail || a.why || said.length ? 1 : 0} flexShrink={0} /> : null}
      {did ? <text fg={c.faint} wrapMode="none">{fit(did, inner)}</text> : null}
      {outcome?.written ? writtenRows(outcome.written.text, inner).map((row, i) => <text key={`w${i}`} fg={c.faint} wrapMode="none">{row}</text>) : null}
      {from ? wrapText(from, inner).map((row, i) => <text key={`f${i}`} fg={c.faint} wrapMode="none">{row}</text>) : null}
      {nothing && !from ? <text fg={c.faint} wrapMode="none">{fit("Nothing more was recorded about this attempt.", inner)}</text> : null}
    </box> : null}
  </box>
}

/** How many attempts a card lists before the rest are asked for: what a pane of `room` rows has left under a chart of `chart` rows, and never fewer than six. */
export const attemptsShown = (room: number, chart: number) => Math.max(6, room - chart - 12)

/**
 * The card. `order` is the attempts as they are shown, the newest first; the pane that draws it owns the row that is
 * chosen, the rows that are open and whether all of them are listed.
 */
export function AttemptsCard({ attempts, order, most, all, turns, outcomes, width, selected, open, running, breadth, bestFrom, writers, active, onPress, onAll }: {
  attempts: Attempts; order: Attempt[]
  /** How many are listed; the rest are one row that says how many they are. */
  most: number
  /** All of them were asked for, where fewer would have been listed. */
  all: boolean
  turns: Map<number, AttemptTurn>; outcomes: Map<string, Outcome>; width: number
  /** The row the keyboard is on, when the keyboard is in the pane. */
  selected?: number
  open: Set<number>
  /** What is being worked on now, in words, when something is. */
  running?: string
  /** How wide the work lies: the spread over the lines of work, the directions with no answer, the scores that were new. */
  breadth?: Breadth
  /** Where the best row came from, said when that row is open. */
  bestFrom?: string
  /** The agent that wrote each row, by the row's number, as far as Rogue Scientist saw it written. */
  writers?: Map<number, string>
  /** The pane has the keyboard: its keys are said. */
  active: boolean
  onPress: (n: number) => void
  onAll: () => void
}) {
  const c = useTheme()
  const inner = cardInner(width)
  // the step column is given up first in a narrow pane: the score is what the row is for
  const wide = inner >= 52
  const widths = useMemo(() => {
    const rights = attempts.list.map(a => rightOf(a, attempts, wide))
    return { score: Math.max(0, ...rights.map(r => r.score.length)), step: wide ? Math.max(0, ...rights.filter(r => r.score).map(r => Bun.stringWidth(r.step))) : 0 }
  }, [attempts, wide])
  const shown = order.slice(0, most), hidden = order.length - shown.length
  // Whose attempt a row is, is said when there is something to tell apart: with one agent every row would carry the
  // same mark. With several, the card's corner says which mark is whose.
  const marks = new Map([...(writers ?? [])].map(([n, name]) => [n, agentMark(name)]))
  const legend = [...new Map([...marks.values()].map(m => [m.short, m])).values()]
  const several = legend.length > 1
  // under the heading, in as many words as the pane has room for: one row, two in a narrow pane; nothing before there is something to count
  const wideness = breadth ? breadthRows(breadth, inner - 1) : []
  const keys = active ? (inner >= 58 ? "J K choose · ⏎ open · A all or fewer" : "J K · ⏎ · A") : inner >= 40 ? "click an attempt to open it" : ""
  return <Card kind="muted" glyph="≡" mark="warn" title="Attempts" note="newest first" right={[several ? legend.map(m => `${m.glyph} ${m.short}`).join("  ") : "", attempts.cut ? `the latest ${order.length}` : ""].filter(Boolean).join(" · ") || undefined} width={width}>
    {wideness.map(row => <text key={row} wrapMode="none" selectable={false} fg={c.muted}>{" " + row}</text>)}
    {running ? <box height={1} flexShrink={0} flexDirection="row" paddingLeft={1} gap={1}>
      <Spinner />
      <text wrapMode="none" selectable={false} fg={c.text}>{fit(running, Math.max(4, inner - 4))}</text>
    </box> : null}
    {shown.map(a => { const turn = turns.get(a.n); return <Row key={a.n} a={a} all={attempts} width={inner} widths={widths} selected={selected === a.n} open={open.has(a.n)} turn={turn} outcome={turn?.answerId ? outcomes.get(turn.answerId) : undefined} from={a.top ? bestFrom : undefined} by={several ? marks.get(a.n) : undefined} onPress={onPress} /> })}
    {hidden > 0 || all ? <box height={1} flexShrink={0} paddingLeft={1} onMouseDown={e => { if (e.button === 0) { e.stopPropagation(); onAll() } }}>
      <text wrapMode="none" selectable={false} fg={c.muted}>{fit(hidden > 0 ? `▸ ${hidden.toLocaleString("en-US")} earlier ${hidden === 1 ? "attempt" : "attempts"}` : "▾ every attempt is listed", inner - 1)}</text>
    </box> : null}
    {keys ? <text wrapMode="none" selectable={false} fg={c.faint}>{fit(" " + keys, inner)}</text> : null}
  </Card>
}
