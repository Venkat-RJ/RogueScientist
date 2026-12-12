/**
 * The cards of a conversation: the research paths an agent asked for, the views from outside Rogue Scientist asked
 * other models for, and a skill in use (the literature survey). Each is a frame with a title, how it stands at
 * the right of the title, and one row for each thing in it, begun by the icon of whose model it is.
 *
 * A card says how things stand now and is drawn from what is stored (kit/chat.ts). What each agent did is in its
 * own conversation, beside this one.
 */
import React, { useEffect, useState } from "react"
import { useTheme } from "./context"
import { AgentIcon } from "./agent-icon"
import { ServiceIcon } from "./service-icon"
import { BOLD, crop } from "./primitives"
import { span } from "./status-text"
import { NAME } from "../core/name"
import { PATH_MINUTES } from "../collab/helpers"
import { wrapText } from "./kit/layout"
import { useImageMode } from "./kit/chart"
import { pathAgent } from "./kit/runtime"
import type { Delegation, HelperView } from "./kit/derive"
import { bar, pathSaid, viewSaid, type SurveyCard, type ViewRow } from "./kit/chat"
import { PLACES, type Place } from "./kit/acts"

const w = (s: string) => Bun.stringWidth(s)
const pad = (s: string, n: number) => s + " ".repeat(Math.max(0, n - w(s)))
/** The time now, once a second while something on the card still runs. */
function useNow(on: boolean): number {
  const [now, setNow] = useState(Date.now())
  useEffect(() => { if (!on) return; setNow(Date.now()); const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t) }, [on])
  return on ? now : Date.now()
}

/** Rogue Scientist's own icon: the scientist's head where pictures are drawn, its diamond elsewhere. */
export function OwnIcon() { const c = useTheme(); return <AgentIcon name={NAME} fallback="◆" color={c.accent} /> }

type Tone = "agent" | "warn" | "faint" | "error" | "good"
/** The frame of a card. `width` is the row it stands in; the card keeps the conversation's two columns at the left. */
export function Card({ id, width, title, own, right, tone = "faint", selected, onPress, children }: {
  id?: string; width: number; title: string; /** Rogue Scientist's own doing: its icon before the title, and the title in its colour. */ own?: boolean
  right: string; tone?: Tone; selected?: boolean; onPress?: () => void; children?: React.ReactNode
}) {
  const c = useTheme()
  const W = Math.max(20, width - 3), icon = own ? 2 : 0
  // the title gives way first: the frame, one stroke of the rule and how the card stands always fit
  const head = crop(title, Math.max(4, W - 9 - icon - w(right))), rule = Math.max(1, W - 3 - icon - w(head) - 1 - (right ? w(right) + 2 : 0) - 2)
  return <box id={id} flexShrink={0} marginTop={1} paddingLeft={2} paddingRight={1} backgroundColor={selected ? c.raised : undefined} {...(onPress ? { onMouseDown: (e: any) => { if (e.button === 0) { e.stopPropagation(); onPress() } } } : {})}>
    <box height={1} flexDirection="row">
      <text fg={c.border} flexShrink={0} wrapMode="none" selectable={false}>{"╭─ "}</text>
      {own ? <box width={2} height={1} flexShrink={0}><OwnIcon /></box> : null}
      <text wrapMode="none" selectable={false} flexShrink={0}>
        <span fg={own ? c.accent : c.text} attributes={BOLD}>{head + " "}</span>
        <span fg={c.border}>{"─".repeat(rule)}</span>
        {right ? <span fg={c[tone]}>{` ${right} `}</span> : null}
        <span fg={c.border}>{"─╮"}</span>
      </text>
    </box>
    {children}
    <text fg={c.border} wrapMode="none" selectable={false}>{"╰" + "─".repeat(W - 2) + "╯"}</text>
  </box>
}
/** One row inside a card: an icon where it has one, its words, and the frame at both ends. */
export function CardRow({ width, icon, children }: { width: number; icon?: React.ReactNode; children?: React.ReactNode }) {
  const c = useTheme()
  return <box height={1} flexDirection="row" width={Math.max(20, width - 3)}>
    <text fg={c.border} flexShrink={0} wrapMode="none" selectable={false}>{"│ "}</text>
    {icon ? <box width={2} height={1} flexShrink={0}>{icon}</box> : null}
    <text wrapMode="none" selectable={false} flexGrow={1} flexShrink={1}>{children}</text>
    <text fg={c.border} flexShrink={0} wrapMode="none" selectable={false}>{" │"}</text>
  </box>
}
/** The room for words in a row of a card of this width, after the frame and an icon. */
export const cardRoom = (width: number, icon = true) => Math.max(8, Math.max(20, width - 3) - 4 - (icon ? 2 : 0))

/**
 * The research paths an agent asked for: one row for each, with whose model works on it, how far into its hour it
 * is and how it stands. The title says how many are at work. Opened, every task word for word under the card.
 */
export function PathsCard({ id, delegation, width, open, selected, onPress }: { id?: string; delegation: Delegation; width: number; open: boolean; selected?: boolean; onPress?: () => void }) {
  const c = useTheme()
  const { helpers } = delegation, room = cardRoom(width)
  const live = helpers.filter(h => h.state === "running" || h.state === "waiting").length, none = helpers.every(h => h.state === "queued")
  const failed = helpers.filter(h => h.state === "failed").length
  const right = live ? `${live} at work` : none ? "not started" : failed === helpers.length ? "failed" : "ended"
  // the icon says whose model it is, so the model is named without its maker's name before it: "sonnet-5-5"
  const names = helpers.map(h => h.path ?? h.name), models = helpers.map(h => pathAgent(h.name, h.model).replace(/^claude-/, ""))
  const said = helpers.map(h => pathSaid(h.state, h.elapsedMs, PATH_MINUTES, span))
  // the columns that fit: the name always, then how it stands, the bar and the model as the row has room for them
  const ws = Math.max(...said.map(w)), wm = Math.max(...models.map(w)), cells = 10
  const withBar = room >= 14 + 2 + cells + 2 + ws, withModel = room >= 14 + 2 + wm + 2 + cells + 2 + ws
  const wn = Math.min(Math.max(...names.map(w)), Math.max(8, room - (withModel ? wm + 2 : 0) - (withBar ? cells + 2 : 0) - ws - 2))
  const title = `${helpers.length} research path${helpers.length === 1 ? "" : "s"}`
  return <box id={id} flexShrink={0}>
    <Card width={width} title={title} right={`${right}${open ? " · close" : ""}`} tone={live ? "agent" : none ? "warn" : failed === helpers.length ? "error" : "faint"} selected={selected} onPress={onPress}>
      {helpers.map((h, i) => {
        const on = h.state === "running" || h.state === "waiting", b = bar(h.state === "queued" ? 0 : (h.elapsedMs ?? 0) / (PATH_MINUTES * 60_000), cells)
        return <CardRow key={h.key} width={width} icon={<AgentIcon name={h.name} />}>
          <span fg={on ? c.text : c.muted}>{pad(crop(names[i]!, wn), wn)}</span>
          {withModel ? <span fg={c.faint}>{"  " + pad(models[i]!, wm)}</span> : null}
          {withBar ? <><span>{"  "}</span><span fg={on ? c.agent : c.faint}>{none ? " ".repeat(cells) : b.gone}</span><span fg={c.border}>{none ? "" : b.left}</span></> : null}
          <span fg={h.state === "failed" ? c.error : on ? c.muted : c.faint}>{"  " + crop(said[i]!, Math.max(3, room - wn - 2 - (withModel ? wm + 2 : 0) - (withBar ? cells + 2 : 0)))}</span>
        </CardRow>
      })}
    </Card>
    {open ? helpers.map(h => <box key={h.key} flexShrink={0} marginTop={1} paddingLeft={4} paddingRight={1}>
      <text fg={c.muted} attributes={BOLD} wrapMode="none" selectable={false}>{crop(`Task for ${h.path ?? h.name}`, room)}</text>
      {wrapText(h.task, room).map((row, i) => <text key={i} fg={c.text} wrapMode="none">{row || " "}</text>)}
    </box>) : null}
  </box>
}

/** The other models Rogue Scientist asked for a view from outside before the first paths: one row for each, with how it stands. */
export function ViewsCard({ id, views, width }: { id?: string; views: (now: number) => ViewRow[]; width: number }) {
  const c = useTheme()
  const [live, setLive] = useState(true)
  const now = useNow(live), rows = views(now), thinking = rows.some(v => v.state === "thinking")
  useEffect(() => { if (live !== thinking) setLive(thinking) }, [thinking])
  if (!rows.length) return null
  const back = rows.filter(v => v.state !== "thinking").length, room = cardRoom(width)
  const names = rows.map(v => v.model ?? v.agent), wn = Math.min(Math.max(...names.map(w)), Math.max(8, room - 22))
  return <Card id={id} width={width} own title={`${rows.length} view${rows.length === 1 ? "" : "s"} from outside`} right={back === rows.length ? "all back" : `${back} of ${rows.length} back`} tone={back === rows.length ? "faint" : "agent"}>
    {rows.map((v, i) => <CardRow key={v.key} width={width} icon={<AgentIcon name={v.agent} />}>
      <span fg={v.state === "thinking" ? c.text : c.muted}>{pad(crop(names[i]!, wn), wn)}</span>
      <span fg={v.state === "thinking" ? c.agent : v.state === "failed" ? c.error : c.faint}>{"  " + crop(viewSaid(v, span), Math.max(4, room - wn - 2))}</span>
    </CardRow>)}
  </Card>
}

/** A skill in use: the literature survey, with whose model follows its steps, what it has done so far and what it does now. */
export function SkillCard({ id, survey, who, width }: { id?: string; survey: SurveyCard; /** The agent and model that follow the skill, as the note names them. */ who?: string; width: number }) {
  const c = useTheme()
  const on = survey.state === "started", now = useNow(on), room = cardRoom(width, false)
  const right = on ? `at work ${span(Math.max(0, now - survey.began))}` : survey.state === "failed" ? "failed" : `ended in ${span(Math.max(0, survey.at - survey.began))}`
  const counts: Array<[string, number, string]> = [["⌕", survey.searches, "searches"], ["▤", survey.pages, "pages opened"], ["❝", survey.notes, "sources noted"]]
  const under = on ? survey.last ?? "starting" : survey.state === "failed" ? "The survey ended without its text" : "The survey is written and stands on the Prior work page"
  return <Card id={id} width={width} own title="Skill · Literature survey" right={right} tone={on ? "agent" : survey.state === "failed" ? "error" : "faint"}>
    {who ? <CardRow width={width} icon={<AgentIcon name={who} />}><span fg={on ? c.text : c.muted}>{crop(`${who.replace(/^.*\(([^)]+)\)$/, "$1")} follows the steps of the skill`, room - 2)}</span></CardRow> : null}
    <CardRow width={width}>{counts.map(([g, n, words], i) => <React.Fragment key={g}>
      <span fg={c.accent}>{(i ? "   " : "") + g + " "}</span><span fg={n ? c.text : c.faint} attributes={n ? BOLD : 0}>{String(n)}</span><span fg={c.muted}>{room >= 52 ? " " + words : ""}</span>
    </React.Fragment>)}</CardRow>
    <CardRow width={width}><span fg={c.border}>{"└ "}</span><span fg={c.muted}>{crop(under, room - 2)}</span></CardRow>
  </Card>
}

/**
 * Words that name a place where work runs ("1 job started on this Mac · 2 on Kaggle"), with that place's own icon
 * before its name. Cut to the row first, so an icon never stands alone at the end.
 */
const PLACE_OF = (Object.entries(PLACES) as Array<[Place, string]>).flatMap(([id, name]) => [[name, id], [name.replace(/^This /, "this "), id]] as Array<[string, Place]>)
const PLACE_RE = new RegExp(`\\b(?:${[...new Set(PLACE_OF.map(([n]) => n))].map(n => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})\\b`, "g")
export function placedParts(text: string): Array<string | { place: Place; name: string }> {
  const out: Array<string | { place: Place; name: string }> = []
  let at = 0
  for (const m of text.matchAll(PLACE_RE)) { if (m.index! > at) out.push(text.slice(at, m.index)); out.push({ place: PLACE_OF.find(([n]) => n === m[0])![1], name: m[0] }); at = m.index! + m[0].length }
  if (at < text.length) out.push(text.slice(at))
  return out
}
/** How many columns the icons of the places in these words take beside the words themselves. */
export const placedExtra = (text: string, iconW: number) => placedParts(text).filter(p => typeof p !== "string").length * iconW
/** The columns a place's icon takes: a picture and the space after it, or its small shape and one space. */
export const usePlaceWidth = () => (useImageMode().protocol === "blocks" ? 2 : 3)
export function Placed({ text, fg, room }: { text: string; fg: string; /** The columns for the words and their icons together. */ room: number }) {
  const parts = placedParts(text), iconW = usePlaceWidth()
  let left = room
  const shown: typeof parts = []
  for (const p of parts) {
    if (left <= 0) break
    if (typeof p === "string") { const t = crop(p, left); shown.push(t); left -= w(t) }
    else if (left >= iconW + w(p.name)) { shown.push(p); left -= iconW + w(p.name) }
    else { const t = crop(p.name, left); shown.push(t); left -= w(t) }
  }
  return <>{shown.map((p, i) => typeof p === "string" ? <text key={i} fg={fg} wrapMode="none" selectable={false} flexShrink={0}>{p}</text>
    : <React.Fragment key={i}><box width={iconW} height={1} flexShrink={0}><ServiceIcon id={p.place} /></box><text fg={fg} wrapMode="none" selectable={false} flexShrink={0}>{p.name}</text></React.Fragment>)}</>
}
