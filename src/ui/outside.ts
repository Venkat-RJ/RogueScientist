/**
 * What Rogue Scientist says outside its own screen, for a person who is looking at something else. Three things, each of which
 * a terminal that does not know it ignores:
 *
 * - a desktop notification when an agent asks for something, asks a question, fails, reaches a usage limit, or ends
 *   a long turn while the terminal is not in front (or, in a terminal that does not say when it is in front, when an
 *   agent asks or fails);
 * - the title of the terminal's window or tab, which says how many things wait for the person and how many agents
 *   work, so that a tab in the background shows it;
 * - the state of the program in the OSC 7501 program status protocol (working, blocked on a permission or a
 *   question, failed, done), which terminals that know it show beside the tab.
 */
import { useEffect, useRef } from "react"
import type { Lab } from "../core/lab"
import type { AttentionItem } from "../core/types"

export interface Counts {
  /** Conversations whose agent is working in this process. */
  working: number
  /** Permission requests waiting for an answer. */
  asking: number
  /** Agents that ended a turn on a question. */
  questions: number
  /** Turns that failed and were not looked at. */
  failed: number
  /** Turns that ended out of sight and were not looked at. */
  finished: number
}
type State = "idle" | "done" | "error" | "working" | "blocked"
export interface OutsideState {
  title: string
  status: { state: State; kind?: "permission" | "question"; message?: string }
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
/** One line of at most `max` characters; a longer one ends at a whole word where one ends near enough. */
const line = (text: string | undefined, max = 120) => {
  const t = (text ?? "").replace(/\s+/g, " ").trim()
  if (t.length <= max) return t
  const cut = t.slice(0, max - 1), space = cut.lastIndexOf(" ")
  return `${space > max * 0.6 ? cut.slice(0, space) : cut}…`
}

/**
 * The title and the program status for what is going on. What waits for the person comes first in the title, because
 * a tab shows only its first words: "● 1 needs you · 2 working · Rogue Scientist · webshop". `first` is what the first thing
 * waiting is ("Codex asks: pytest -q"), said in the program status.
 */
export function outsideState(place: string, n: Counts, first?: string): OutsideState {
  const needs = n.asking + n.questions + n.failed
  const title = [needs ? `● ${plural(needs, "needs you", "need you")}` : "", n.working ? `${n.working} working` : "", "Rogue Scientist", place].filter(Boolean).join(" · ")
  const status: OutsideState["status"] =
    n.asking ? { state: "blocked", kind: "permission", message: line(first) || plural(n.asking, "request waits", "requests wait") }
    : n.questions ? { state: "blocked", kind: "question", message: line(first) || plural(n.questions, "agent asks", "agents ask") }
    : n.failed ? { state: "error", message: line(first) || plural(n.failed, "turn failed", "turns failed") }
    : n.working ? { state: "working", message: plural(n.working, "agent working", "agents working") }
    : n.finished ? { state: "done", message: line(first) || plural(n.finished, "turn finished", "turns finished") }
    : { state: "idle" }
  return { title, status }
}

/** Whether an item calls a person back. `sure`: the terminal says it is not in front (else only asks and failures do). */
export function calls(kind: AttentionItem["kind"], sure: boolean): boolean {
  if (kind === "permission" || kind === "question" || kind === "failed" || kind === "blocked") return true
  return kind === "completed" && sure
}

/** The words of a desktop notification for something that waits: the conversation as the title, what it needs as the text. */
export function noticeOf(item: Pick<AttentionItem, "kind" | "title" | "detail">, conversation?: string, agent = "The agent"): { title: string; message: string } {
  const lastLine = (t?: string) => (t ?? "").trim().split("\n").filter(l => l.trim()).pop()
  // a conversation is named by its first message, which can be long: what it needs must still be read in the banner
  const title = line(conversation, 40) || "Rogue Scientist"
  switch (item.kind) {
    case "permission": return { title, message: line(`${agent} asks: ${item.title}`, 200) }
    case "question": return { title, message: line(`${agent} asks: ${lastLine(item.detail) ?? item.title}`, 200) }
    case "failed": return { title, message: line(`The turn failed${item.detail ? `: ${item.detail}` : ""}`, 200) }
    case "completed": return { title, message: line(`${agent} finished${item.detail ? `: ${item.detail}` : ""}`, 200) }
    default: return { title, message: line(item.title, 200) }
  }
}

/** Several notifications close together are one: the first is said, and how many more there are. */
export function gathered(list: Array<{ title: string; message: string }>): { title: string; message: string } | undefined {
  if (list.length <= 1) return list[0]
  const [a] = list
  return { title: `Rogue Scientist: ${list.length} things need you`, message: line(`${a!.title}: ${a!.message} (and ${plural(list.length - 1, "more", "more")})`, 200) }
}

/** The renderer as far as this file uses it. */
export interface Terminal {
  setTerminalTitle(title: string): void
  setProgramStatus?(status: Record<string, unknown>): boolean
  triggerNotification?(message: string, title?: string): boolean
  on(event: "focus" | "blur", fn: () => void): unknown
  off(event: "focus" | "blur", fn: () => void): unknown
  capabilities?: { focus_tracking?: boolean } | null
}

/** A turn this long that ends while the person looks elsewhere is worth a notification even when its pane is on screen. */
export const LONG_TURN_MS = 30_000
/** Notifications are at least this far apart; what comes in between is said together. */
const GAP_MS = 4_000

/**
 * Keeps the title, the program status and the desktop notifications in step with the lab. `place` names the
 * directory of the tab in front.
 */
export function useOutside(lab: Lab, terminal: Terminal | undefined, place: string) {
  const front = useRef<boolean | undefined>(undefined) // undefined: the terminal has not said
  const said = useRef(new Set<string>())
  const last = useRef({ title: "", status: "" })
  const placeRef = useRef(place)
  placeRef.current = place
  const refresh = useRef<(() => void) | undefined>(undefined)
  useEffect(() => {
    if (!terminal) return
    let pending: Array<{ title: string; message: string }> = []
    let timer: ReturnType<typeof setTimeout> | undefined
    let lastSent = 0
    const flush = () => {
      timer = undefined
      const one = gathered(pending); pending = []
      if (!one) return
      lastSent = Date.now()
      try { terminal.triggerNotification?.(one.message, one.title) } catch { /* a terminal that cannot be told */ }
    }
    const notify = (n: { title: string; message: string }) => {
      pending.push(n)
      if (timer) return
      timer = setTimeout(flush, Math.max(250, GAP_MS - (Date.now() - lastSent)))
    }
    const tracks = () => terminal.capabilities?.focus_tracking === true
    // in front, nothing is sent: what needs the person is on the screen. Not known to be in front, asks and failures are.
    const away = () => front.current === false || (front.current === undefined && !tracks())
    const sure = () => front.current === false
    const nameOf = (sessionId: string) => {
      const s = lab.session(sessionId)
      return { conversation: s?.record.title, agent: s ? lab.providers.get(s.record.provider)?.name : undefined }
    }
    // what was open when Rogue Scientist started was there before: it is not news
    for (const a of lab.openAttention()) said.current.add(a.id)

    const update = () => {
      const open = lab.openAttention()
      for (const a of open) {
        if (said.current.has(a.id)) continue
        said.current.add(a.id)
        if (!away() || !calls(a.kind, sure())) continue
        const { conversation, agent } = nameOf(a.sessionId)
        notify(noticeOf(a, conversation, agent))
      }
      const working = lab.activeSessions().filter(s => (s.record.status === "working" || s.record.status === "waiting") && !s.elsewhere).length
      const count = (k: AttentionItem["kind"]) => open.filter(a => a.kind === k).length
      const n: Counts = { working, asking: count("permission") + count("blocked"), questions: count("question"), failed: count("failed"), finished: count("completed") }
      const firstOpen = open.find(a => a.kind === "permission" || a.kind === "blocked") ?? open.find(a => a.kind === "question") ?? open.find(a => a.kind === "failed") ?? open.find(a => a.kind === "completed")
      const first = firstOpen ? (() => { const { conversation, agent } = nameOf(firstOpen.sessionId); const t = noticeOf(firstOpen, conversation, agent); return `${t.title}: ${t.message}` })() : undefined
      const next = outsideState(placeRef.current, n, first)
      if (next.title !== last.current.title) { last.current.title = next.title; try { terminal.setTerminalTitle(next.title) } catch { /* no title here */ } }
      const status = JSON.stringify(next.status)
      if (status !== last.current.status) { last.current.status = status; try { terminal.setProgramStatus?.({ app: "roguescientist", title: "Rogue Scientist", ...next.status }) } catch { /* a report the terminal could not take */ } }
    }
    // a long turn that ends while the person looks elsewhere, in a pane that is on screen (one out of sight is in the inbox)
    const onTurnEnd: Lab["onTurnEnd"][number] = (s, end) => {
      if (end.reason !== "completed" || !sure() || s.record.parentId || s.record.runId) return
      if (!end.startedAt || Date.now() - end.startedAt < LONG_TURN_MS) return
      if (lab.openAttention().some(a => a.sessionId === s.record.id && (a.kind === "completed" || a.kind === "question"))) return // said already
      const mins = Math.round((Date.now() - end.startedAt) / 60_000)
      notify({ title: line(s.record.title, 60) || "Rogue Scientist", message: `${lab.providers.get(s.record.provider)?.name ?? "The agent"} finished after ${mins < 1 ? "under a minute" : plural(mins, "minute", "minutes")}` })
    }
    // a usage limit reached stops work until the window starts afresh
    const reached = new Map([...lab.limits].map(([id, l]) => [id, l.reached]))
    const onLimits = () => {
      for (const [id, l] of lab.limits) {
        const was = reached.get(id); reached.set(id, l.reached)
        if (l.reached && !was && away()) notify({ title: "Rogue Scientist", message: `${lab.providers.get(id)?.name ?? id} says a usage limit is reached: ${l.reached}` })
      }
    }
    const onFront = () => { front.current = true }
    const onAway = () => { front.current = false }
    terminal.on("focus", onFront); terminal.on("blur", onAway)
    lab.onTurnEnd.push(onTurnEnd)
    // conversations change often while agents work: what is said outside is worked out at most a few times a second
    let soon: ReturnType<typeof setTimeout> | undefined
    const later = () => { soon ??= setTimeout(() => { soon = undefined; update() }, 150) }
    refresh.current = later
    const offs = ["attention", "sessions"].map(t => lab.bus.subscribe(t, later))
    const offLimits = lab.bus.subscribe("limits", onLimits)
    update()
    return () => {
      refresh.current = undefined
      if (soon) clearTimeout(soon)
      offs.forEach(off => off()); offLimits()
      const i = lab.onTurnEnd.indexOf(onTurnEnd); if (i >= 0) lab.onTurnEnd.splice(i, 1)
      terminal.off("focus", onFront); terminal.off("blur", onAway)
      if (timer) { clearTimeout(timer); flush() }
      // the terminal is handed back as it was found: its own title, and no status of Rogue Scientist's
      try { terminal.setTerminalTitle("") } catch { /* gone */ }
      try { terminal.setProgramStatus?.({ state: "clear" }) } catch { /* gone */ }
    }
  }, [lab, terminal])
  // the place in the title follows the tab in front
  useEffect(() => { refresh.current?.() }, [place])
}
