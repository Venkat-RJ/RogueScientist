import { useEffect, useMemo, useRef, useState } from "react"
import { isAbsolute, join } from "node:path"
import type { LiveSession } from "../../core/session-types"
import type { AttentionItem } from "../../core/types"
import { tildify } from "../../store/paths"
import { atWork, jobRuns, startedIn, subagentRuns, subagentTitle } from "../agents-pane"
import { plain, useApp, useKeys, useTheme, useTopic } from "../context"
import { flat } from "../../core/format"
import { ago, BOLD, clamp, compact, crop, fitParts, listKeys, pad, subagentTokens } from "../primitives"
import { previewLines, unmark } from "../preview-text"
import { requestText, wrapLine, type RequestLine } from "../request-text"
import { ARM_MS, NOT_ANSWERED } from "../session-pane"
import { fit, Frame, Row, type OverlayProps } from "./frame"
import { flatRows, GROUP_TITLE, inboxEntries, type Entry, type FlatRow, type Sending } from "./inbox-rows"
import { requestFacts, type Release, type RequestFacts } from "../../research/release-state"
import { dispatchFromWorkspace, sendApproved, withdrawRelease } from "../../research/releases"
import { figure, requestCard, requestLine, requestWord, type RequestTone } from "../kit/request"
import { sendsOf } from "../sends"

const GLYPH: Record<AttentionItem["kind"], string> = { permission: "●", question: "●", blocked: "●", failed: "✗", completed: "✓", event: "·" }
const LABEL: Record<AttentionItem["kind"], string> = { permission: "Permission", question: "Question", blocked: "Blocked", failed: "Failed", completed: "Finished", event: "Event" }
/** Its text was written by an agent, so it is Markdown. An error or a request is not. */
const written = (a: AttentionItem) => a.kind === "completed" || a.kind === "question"
const firstLine = (text: string | undefined) => (text ?? "").split("\n").map(l => l.trim()).find(Boolean) ?? ""
/** A request that waits in another Rogue Scientist process is listed here too. An answer given here would not reach its agent. */
export const ANSWERED_ELSEWHERE = "Waiting in another Rogue Scientist window or command. It can only be answered there."
/** How long something has been going on, in the unit that fits: 45s, 12m, 3h. */
const lasting = (since: number, now = Date.now()) => { const s = Math.max(0, Math.floor((now - since) / 1000)); return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m` : `${Math.floor(s / 3600)}h` }
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`
const busy = (s: LiveSession) => s.record.status === "working" || s.record.status === "waiting"

/** A subagent or a command in the background, at work under a conversation listed in Working. */
interface Under { key: string; glyph: string; head: string; figures: string; said: string; since: number }
/**
 * What works under a conversation besides its own turn: the subagents its agent started and the commands it left
 * running, in the order they began. Those of a conversation run by another Rogue Scientist are shown there.
 */
function underneath(s: LiveSession | undefined): Under[] {
  if (!s || s.elsewhere) return []
  const { subagents, jobs } = startedIn(s.items)
  return [
    ...subagents.filter(subagentRuns).map((t): Under => {
      const a = t.subagent!, head = subagentTitle(a)
      const asked = a.task && !head.includes(flat(a.task)) ? `asked: ${flat(a.task)}` : ""
      return { key: t.id, glyph: "◐", head, figures: subagentTokens(a), said: a.said ? `last said: ${flat(a.said)}` : asked, since: t.runningSince ?? t.ts }
    }),
    ...jobs.filter(jobRuns).map((t): Under => {
      const file = t.job!.outputFile
      return { key: t.id, glyph: "$", head: t.title, figures: "", said: file ? `output in ${tildify(isAbsolute(file) ? file : join(s.record.cwd, file))}` : "", since: t.job!.startedAt ?? t.runningSince ?? t.ts }
    }),
  ]
}
/** "2 subagents and 1 background job". */
const underWords = (list: Under[]) => { const subs = list.filter(u => u.glyph === "◐").length, jobs = list.length - subs; return [subs ? plural(subs, "subagent") : "", jobs ? plural(jobs, "background job") : ""].filter(Boolean).join(" and ") }

/** A row of the list: a heading, a conversation, or one of the rows of what works under a conversation. */
type ListRow = FlatRow | { under: string; index: number; guide: string; glyph: string; text: string; time: string }
/**
 * The rows of what works under a conversation. One row each when all of it fits; otherwise what it last said, or
 * where a job's output goes, has a row of its own under it. `room`: the columns for its text.
 */
function underRows(list: Under[], index: number, room: number, now: number): ListRow[] {
  const w = (s: string) => Bun.stringWidth(s)
  return list.flatMap((u, k) => {
    const last = k === list.length - 1
    const guide = last ? "   └─ " : "   ├─ ", cont = last ? "        " : "   │    "
    const time = lasting(u.since, now)
    const right = u.figures ? `  ${u.figures}` : ""
    const one = [u.head, u.said].filter(Boolean).join(" · ")
    const line = (text: string, tail: string) => { const left = crop(text, room - w(tail)); return left + " ".repeat(Math.max(0, room - w(left) - w(tail))) + tail }
    if (!u.said || w(one) + w(right) <= room) return [{ under: `${u.key}`, index, guide, glyph: u.glyph, text: line(one, right), time }]
    return [{ under: `${u.key}`, index, guide, glyph: u.glyph, text: line(u.head, right), time }, { under: `${u.key}:said`, index, guide: cont, glyph: "", text: crop(u.said, room), time: "" }]
  })
}
/**
 * The first row to draw so that the chosen entry is in a window of `count` rows, with what works under it as far as
 * it fits and the row above it, which for the first entry of a group is the group's heading.
 */
function startRow(rows: ListRow[], chosen: number, count: number): number {
  const from = rows.findIndex(r => "entry" in r && r.index === chosen)
  if (from < 0 || rows.length <= count) return 0
  let to = from
  while (to + 1 < rows.length && "under" in rows[to + 1]!) to++
  return clamp(from - Math.max(1, Math.floor((count - (to - from + 1)) / 2)), 0, rows.length - count)
}

/** What a working conversation is doing, in a line that does not change with every word it writes. */
function doing(s: LiveSession | undefined): string {
  if (!s) return ""
  if (s.queued) return "Waiting for a free agent slot"
  // its turn has ended and what it started beside itself still works
  if (!busy(s)) { const list = underneath(s); if (list.length) return `Between turns, ${underWords(list)} at work` }
  const turn = s.items.slice(s.items.findLastIndex(i => i.kind === "user") + 1)
  const last = turn.findLast(i => i.kind === "tool" || ((i.kind === "assistant" || i.kind === "reasoning") && i.text.trim()))
  return !last ? "Starting" : last.kind === "tool" ? (last.status === "running" || last.status === "pending" ? last.title : `Finished: ${last.title}`) : last.kind === "reasoning" ? "Thinking" : "Writing a reply"
}

/**
 * Everything that is waiting for the person, most urgent first, with the answer one key away:
 * what needs them, what failed, what is still running, what finished, and what was dealt with earlier.
 */
export function Inbox({ W, H }: OverlayProps) {
  const app = useApp()
  const c = useTheme()
  useTopic("attention"); useTopic("sessions")
  const { lab, workspace: ws } = app
  const live = lab.activeSessions()
  const running = live.filter(busy)
  // a conversation whose turn has ended works on while its subagents or background jobs do: it is in Working from the first of them
  const between = live.flatMap(s => { const list = busy(s) ? [] : underneath(s); return list.length ? [{ id: s.record.id, since: Math.min(...list.map(u => u.since)) }] : [] })
  // A file an agent made ready to go out waits for the person like a permission does, and is answered here the same
  // way. It is read from the requests kept with the home, and again every few seconds: an agent prepares one from
  // its own command while the Inbox is open.
  const [sends, setSends] = useState<Sending[]>(() => sendsOf(app))
  const look = () => setSends(sendsOf(app))
  useEffect(() => { const t = setInterval(look, 3000); return () => clearInterval(t) }, [])
  const factsOf = useMemo(() => new Map<string, RequestFacts>(sends.map(s => [s.r.id, requestFacts(s.r)])), [sends])
  const entries = inboxEntries(lab.attention, [...running.map(s => ({ id: s.record.id, since: s.turnStartedAt ?? s.record.updatedAt })), ...between], 30, sends)
  const work = atWork(live)
  const moving = running.length + work.subagents + work.jobs > 0
  const [, tick] = useState(0)
  // what a subagent does is in its conversation's transcript, whose changes are not announced to the Inbox: it is looked at each second
  useEffect(() => { if (!moving) return; const t = setInterval(() => tick(n => n + 1), 1000); return () => clearInterval(t) }, [moving])
  // The cursor is on an entry, not on a row. The list is rebuilt whenever something arrives, and a request that
  // slid under a fixed row would be the one answered by A or D instead of the one being read.
  const wantsYou = (e: Entry | undefined) => !!e && e.group !== "working" && e.group !== "earlier"
  const [chosen, setChosen] = useState<string | undefined>(() => (entries.find(wantsYou) ?? entries[0])?.id)
  const row = useRef(0)
  const found = entries.findIndex(e => e.id === chosen)
  const at = found >= 0 ? found : Math.min(row.current, Math.max(0, entries.length - 1)) // its entry is gone: stay where it was
  row.current = at
  const sel = entries[at]
  const item = sel?.items[0]
  const setIndex = (i: number) => { const to = clamp(i, 0, Math.max(0, entries.length - 1)); row.current = to; setChosen(entries[to]?.id) }
  useEffect(() => { if (found < 0 && sel) setChosen(sel.id) }) // nothing held yet, or its entry went away: hold what is under the cursor now
  /** After acting on an entry, go to the next one that wants something, so a run of requests can be answered in turn. */
  const advance = () => { const next = [entries[at + 1], entries[at - 1]].find(wantsYou) ?? entries[at + 1] ?? entries[at - 1]; if (next) setChosen(next.id) }

  const f = fit(W, H, 96, 30)
  const clock = Date.now()
  // under each conversation in Working, the subagents and background jobs that work for it: rows of their own, that the cursor passes over
  const rows: ListRow[] = flatRows(entries).flatMap(r => ("entry" in r && r.entry.group === "working" ? [r, ...underRows(underneath(lab.session(r.entry.sessionId)), r.index, f.inner - 15, clock)] : [r]))
  const body = f.h - 5 // rows for the list and the detail under it
  // The list takes what it needs and what is being decided gets the rest: at least nine rows, and as many as the
  // longest open request that can be shown whole, so that a long list of earlier things never makes a request unreadable.
  // It depends on what is listed, not on where the cursor is, so the rows do not move while they are being read.
  const asks = entries.filter(e => e.group === "needs" && e.items[0]?.request).map(e => { const t = requestText(e.items[0]!.request!, f.inner); return t.title.length + t.body.length + 2 })
  // a file to send is its card: the figure, the marks, one line, and the two words that answer it
  const cards = entries.filter(e => e.group === "needs" && e.send).map(e => requestCard(e.send!, factsOf.get(e.send!.id) ?? {}, f.inner - 2).lines.length + 4)
  const wanted = Math.max(9, ...[...asks, ...cards].filter(n => n <= body - 4))
  const listH = clamp(rows.length, 3, Math.max(3, body - wanted))
  const detailH = Math.max(3, body - listH)

  // What is being looked at, laid out for the room there is. A request is shown as the pane shows it.
  const session = sel ? lab.session(sel.sessionId) : undefined
  const provider = lab.providers.get(session?.record.provider ?? "")?.name ?? ""
  const request = sel?.group === "needs" && item?.kind === "permission" ? item.request : undefined
  // the request is held by the process that was asked; here it can be read, and the keys that would answer it are not offered
  const elsewhere = !!request && !session?.pending.some(p => p.id === request.id)
  const sending = sel?.send
  const card = sending ? requestCard(sending, factsOf.get(sending.id) ?? {}, f.inner - 2) : undefined
  const detail: RequestLine[] = []
  if (sending) { /* drawn as its card, below */ }
  else if (request) {
    // said before what is asked, and whole: it changes what the keys below can do
    if (elsewhere) wrapLine(ANSWERED_ELSEWHERE, f.inner, f.inner - 2).forEach((text, i) => detail.push({ text, tone: "reason", cont: i > 0 }))
    const text = requestText(request, f.inner)
    text.title.forEach((line, i) => detail.push({ text: i === 0 ? line.slice(text.heading.length).trimStart() : line, tone: "plain" }))
    detail.push(...text.body)
  } else if (sel?.group === "working") {
    // the request it is answering, and the last of what it has said or run since
    const asked = session?.items.findLast(i => i.kind === "user")
    const last = session?.items.findLast(i => i.kind === "tool" || (i.kind === "assistant" && i.text.trim()))
    const now = last && asked && session!.items.indexOf(last) > session!.items.indexOf(asked) ? (last.kind === "tool" ? last.title : last.kind === "assistant" ? last.text.trim().split("\n").slice(-4).join("\n") : "") : ""
    if (asked && "text" in asked) wrapLine(`Asked: ${firstLine(asked.text)}`, f.inner, f.inner - 2).slice(0, 2).forEach((text, i) => detail.push({ text, tone: "note", cont: i > 0 }))
    for (const line of (now || "Nothing to show yet.").split("\n")) wrapLine(line, f.inner, f.inner - 2).forEach((text, i) => detail.push({ text, tone: "plain", cont: i > 0 }))
  } else if (item && written(item)) {
    // what an agent wrote is Markdown: here it is read as text, its code kept as it was
    for (const line of previewLines(item.detail ?? item.title, f.inner, 400)) detail.push({ text: line.text, tone: "plain" })
  } else if (item) {
    for (const line of (item.detail ?? item.title).split("\n")) if (line.trim()) wrapLine(line, f.inner, f.inner - 2).forEach((text, i) => detail.push({ text, tone: "plain", cont: i > 0 }))
  }
  const detailRows = Math.max(1, detailH - 2) // under the rule and the line that says what this is
  const fits = detail.length <= detailRows
  const shown = fits ? detail : detail.slice(0, detailRows - 1)

  const cardTone: Record<RequestTone, string> = { good: c.good, text: c.text, muted: c.muted, faint: c.faint, warn: c.warn, error: c.error }
  const quiet = useRef(0) // until when an answer key is ignored
  const tone = (e: Entry) => (e.group === "earlier" ? c.faint : e.group === "needs" ? c.warn : e.group === "failed" ? c.error : e.group === "working" ? c.agent : c.good)
  const go = (e: Entry | undefined) => {
    if (!e) return
    if (!lab.session(e.sessionId)) { app.close(); app.toast("That conversation no longer exists", "error"); return }
    // refused (no room for another pane): the reason is shown and the Inbox stays as it was
    if (app.did(ws.openSession(e.sessionId, ws.focused?.content.type === "new" ? "current" : "split"))) app.close()
  }
  const answer = (kind: "allow" | "deny") => {
    if (!sel || !item || !request) return
    if (elsewhere) { app.toast(ANSWERED_ELSEWHERE); return }
    const option = request.options.find(o => o.kind === kind)
    if (!option) return
    // allowing is a decision about all of it: what does not fit here has to be read where it does
    if (kind === "allow" && !fits) { app.toast("This request is longer than fits here. Press Enter to read all of it in the conversation, and answer there."); return }
    // the cursor has just gone to this request by itself: a key held down or pressed twice was meant for the one before
    if (Date.now() < quiet.current) return
    quiet.current = Date.now() + ARM_MS
    advance()
    void lab.respondPermission(sel.sessionId, request.id, option.id).then(taken => { if (!taken) app.toast(NOT_ANSWERED, "error") })
  }
  /** Send a file out, after one more yes: what goes cannot be taken back. */
  const sendOut = (r: Release) => {
    const kaggle = r.kind === "kaggle", score = factsOf.get(r.id)?.score
    app.confirm({
      title: card?.title ?? requestWord(r), body: [`${score !== undefined ? figure(score) : r.artifact} · ${r.destination}`, kaggle ? "Kaggle scores the file under your account." : `The file goes to a ${r.visibility} repository.`].join("\n"),
      confirm: kaggle ? "Send" : "Publish", cancel: "Not now", danger: true,
      onConfirm: () => { void sendApproved(r, dispatchFromWorkspace).then(() => app.toast(kaggle ? "Sent to Kaggle." : "Published.", "good")).catch(error => app.toast(String(error), "error")).finally(look) },
    })
  }
  /** Take a request away unsent. The file stays where it is; the agent can prepare it again. */
  const remove = (r: Release) => { try { withdrawRelease(r.id, r.project); advance(); look() } catch (error) { app.toast(String(error), "error") } }
  const dismiss = (e: Entry, resolution: string, state: "resolved" | "dismissed" = "dismissed") => { for (const a of e.items) if (a.state === "open") lab.resolveAttention(a.id, resolution, state) }
  useKeys(e => {
    if (listKeys(e, at, entries.length, setIndex, Math.max(1, listH - 2), true)) return
    if (plain(e, "return")) { e.preventDefault(); go(sel) }
    else if (plain(e, "escape")) { e.preventDefault(); app.close() }
    else if (plain(e, "a")) { e.preventDefault(); answer("allow") }
    else if (plain(e, "d")) { e.preventDefault(); answer("deny") }
    else if (plain(e, "s") && sending?.status === "pending") { e.preventDefault(); sendOut(sending) }
    else if (plain(e, "x") && sending) { e.preventDefault(); if (sending.status === "pending") remove(sending) }
    else if (plain(e, "x") && sel && wantsYou(sel)) { e.preventDefault(); if (request) app.toast(elsewhere ? ANSWERED_ELSEWHERE : "Answer a permission with A or D; it cannot be dismissed"); else { advance(); dismiss(sel, "Dismissed") } }
    else if (plain(e, "c")) { e.preventDefault(); for (const entry of entries) if (entry.group === "finished") dismiss(entry, "Cleared") }
    else if (plain(e, "r") && sel?.group === "failed" && !sending) {
      e.preventDefault()
      const last = session?.items.findLast(i => i.kind === "user" && i.source === "user")
      if (session && last && "text" in last) { advance(); dismiss(sel, "Retried", "resolved"); void lab.send(session.record.id, last.text); app.toast("Retrying", "info") }
    }
  })

  const start = startRow(rows, at, listH)
  const titleW = Math.max(10, f.inner - 5 - 11 - 24 - 6)
  const counts = (["needs", "failed", "finished"] as const).reduce((n, g) => n + entries.filter(e => e.group === g).length, 0)
  // subagents and jobs are counted apart: a conversation and its subagent are not two conversations at work
  const atWorkNow = [running.length ? `${running.length} working` : "", work.subagents ? plural(work.subagents, "subagent") : "", work.jobs ? plural(work.jobs, "background job") : ""].filter(Boolean).join(" · ")
  const right = counts ? `${counts} open` : atWorkNow || (entries.length ? "nothing new" : "all clear")
  const footer = fitParts(
    sending?.status === "pending" ? [sending.kind === "kaggle" ? "S send" : "S publish", "X remove", "⏎ go to conversation", "Esc close"]
      : elsewhere ? ["⏎ go to conversation", "Esc close"]
      : request ? (fits ? ["A allow once", "D deny", "⏎ go to conversation", "Esc close"] : ["⏎ read all of it in the conversation", "D deny", "Esc close"])
      : sel?.group === "failed" ? ["R retry", "⏎ go to conversation", "X dismiss", "Esc close"]
      : sel?.group === "finished" ? ["⏎ go to conversation", "X dismiss", "C clear all finished", "Esc close"]
      : sel?.group === "needs" ? ["⏎ go to conversation", "X dismiss", "Esc close"]
      : ["⏎ go to conversation", "Esc close"], f.inner)
  /** What the row says happened. The conversation has its own column, so its name is not repeated here. */
  const what = (e: Entry): string => {
    if (e.send) return requestLine(e.send, factsOf.get(e.send.id) ?? {})
    const a = e.items[0]
    const s = lab.session(e.sessionId)
    if (!a) return doing(s)
    const times = e.items.length > 1 ? `${e.items.length} times · ` : ""
    const own = s && a.title.startsWith(`${s.record.title} `)
    if (!own || !(a.kind === "failed" || written(a))) return times + a.title
    // a reply's first line says what it found; a question is at the end of what was written
    const said = written(a) ? unmark(a.detail ?? "").map(l => l.text.trim()).filter(Boolean) : [firstLine(a.detail)]
    return times + ((a.kind === "question" ? said.at(-1) : said[0]) || a.title)
  }
  return <Frame W={W} H={H} width={96} height={30} title="Inbox" right={right} footer={footer}
    scroll={{ start, shown: listH, total: rows.length }} onWheel={d => setIndex(at + d * 3)}>
    <box height={1} flexShrink={0} />
    {!entries.length ? <box paddingLeft={3} flexGrow={1}><text fg={c.muted} wrapMode="word">Nothing needs you. Permission requests, questions, files to send out, failures, running agents and finished background work appear here.</text></box> : null}
    {rows.slice(start, start + listH).map(r => {
      if ("head" in r) return <box key={`head-${r.head}`} height={1} flexShrink={0} paddingLeft={1}><text wrapMode="none" selectable={false}><span fg={c.muted} attributes={BOLD}>{GROUP_TITLE[r.head]}</span><span fg={c.faint}>{`  ${r.count}`}</span></text></box>
      if ("under" in r) return <Row key={`under-${r.under}`} onPress={() => (r.index === at ? go(entries[r.index]) : setIndex(r.index))}>
        <text wrapMode="none" selectable={false}>
          <span fg={c.faint}>{r.guide}</span>
          {r.glyph ? <span fg={c.agent}>{`${r.glyph} `}</span> : null}
          <span fg={r.glyph ? c.muted : c.faint}>{r.text}</span>
          <span fg={c.faint}>{r.time ? " " + r.time.padStart(4) : ""}</span>
        </text>
      </Row>
      const e = r.entry, on = r.index === at, a = e.items[0]
      const s = lab.session(e.sessionId)
      return <Row key={e.id} selected={on} onPress={() => (on ? go(e) : setIndex(r.index))}>
        <text wrapMode="none" selectable={false}>
          <span fg={on ? c.accent : c.faint}>{on ? " ▸" : "  "}</span>
          <span fg={tone(e)}>{` ${e.send ? "▲" : a ? GLYPH[a.kind] : "◐"} ${pad(e.send ? requestWord(e.send) : a ? LABEL[a.kind] : "Working", 11)}`}</span>
          <span fg={e.group === "earlier" ? c.muted : c.text}>{pad(what(e), titleW)}</span>
          <span fg={c.agent}>{" " + pad(s?.record.title ?? "(removed)", 22)}</span>
          <span fg={c.faint}>{" " + (a || e.send ? ago(e.at) : lasting(e.at)).padStart(4)}</span>
        </text>
      </Row>
    })}
    <box flexGrow={1} />
    {sel ? <box height={detailH} flexShrink={0} border={["top"]} borderColor={c.border} overflow="hidden">
      {sending && card ? <>
        <text wrapMode="none"><span fg={sending.status === "pending" ? c.warn : sending.status === "sent" ? c.good : c.muted} attributes={BOLD}>{card.title}</span><span fg={c.muted}>{crop(`  ${card.right}`, Math.max(0, f.inner - card.title.length))}</span></text>
        <box height={1} flexShrink={0} />
        {card.lines.slice(0, Math.max(1, detailH - (card.actions.includes("send") ? 5 : 3))).map((line, n) => <box key={n} height={1} flexShrink={0}>
          <text wrapMode="none">{line.length ? line.map((cell, k) => <span key={k} fg={cardTone[cell.tone ?? "text"]} attributes={cell.bold ? BOLD : 0}>{cell.t}</span>) : " "}</text>
        </box>)}
        {card.actions.includes("send") ? <>
          <box height={1} flexShrink={0} />
          <box height={1} flexShrink={0} flexDirection="row">
            <box marginRight={3} onMouseDown={e => { if (e.button === 0) { e.stopPropagation(); sendOut(sending) } }}><text fg={c.accent} attributes={BOLD} selectable={false}>{sending.kind === "kaggle" ? "▶ Send" : "▶ Publish"}</text></box>
            <box onMouseDown={e => { if (e.button === 0) { e.stopPropagation(); remove(sending) } }}><text fg={c.muted} attributes={BOLD} selectable={false}>✕ Remove</text></box>
          </box>
        </> : null}
      </> : <>
      <text wrapMode="none"><span fg={tone(sel)} attributes={BOLD}>{request?.heading ?? (item ? LABEL[item.kind] : "Working")}</span>
        <span fg={c.muted}>{crop(`  ${provider}${item && item.state !== "open" ? `  ·  ${item.resolution ?? item.state}` : ""}${sel.items.length > 1 ? `  ·  ${sel.items.length} times, latest shown` : ""}${!item ? `  ·  for ${lasting(sel.at)}` : ""}`, Math.max(0, f.inner - 12))}</span></text>
      {shown.map((line, i) => <text key={i} wrapMode="none" fg={line.tone === "add" ? c.good : line.tone === "del" ? c.error : line.tone === "reason" ? c.warn : line.tone === "note" ? c.faint : c.muted}>{line.cont ? <span fg={c.faint}>{"↪ "}</span> : null}{line.text || " "}</text>)}
      {!fits ? <text wrapMode="none" fg={request ? c.warn : c.faint} selectable={false}>{crop(`… ${detail.length - shown.length} more lines · ⏎ to read all of it in the conversation`, f.inner)}</text> : null}
      </>}
    </box> : null}
  </Frame>
}
