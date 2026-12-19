/**
 * The compute manager: one agent beside the one that leads, which gives each research path its machines.
 *
 * Until 2026-12-18 the one that leads did both. It chose the questions and it allotted the machines, and every
 * message Rogue Scientist sent it named what stood unused. In a run of eight hours (Santa 2026) it was sent more than 70
 * such sentences in 66 messages, started paths 18 times, 15 of them one path within minutes of another's end, and
 * gave freed cores or unused GPU hours as its reason for 10. No turn of it was about what had been learned. The
 * person: "it is in pressure to use always more sub agents", and then that the one that leads is to do the research
 * as a scientist does and another agent is to make the best use of the compute.
 *
 * So the facts of compute go here and no longer to the one that leads: paths that started and what each is asked,
 * what a path asks for in its own words, a path that ended and what it held. A share that stands unused begins no
 * turn of it: in its first live run (Santa, 2026-12-18) it was told two minutes after five paths began that none had
 * started a job, waited with `sleep` inside its turn, and took the one machine of a path that was still reading.
 * How long each share has stood unused is in roguescientist compute shares, which it reads when a turn has a reason. The
 * manager is an ordinary conversation of the agent that leads, on the model of it with the lowest list price, and
 * it works with the commands the one that leads had: roguescientist compute now, shares and allot (standing in
 * src/compute/share.ts). It starts no path and is told nothing of the scores.
 *
 * Since later that day it gives machines to work that is ready, and is told nothing when a path starts or ends
 * (the reasons are in src/compute/share.ts). It is there from the first path on (`ready`), so that the one that leads
 * reads nothing of machines from then, and its turns begin with what a path asks for and with nothing else. An ask
 * whose turn ends with no share set is answered all the same, with "nothing changed" (`work`): in the first run one
 * such ask stood open, and the path would have waited two minutes for it.
 *
 * Nothing here decides which path gets which machine. Rogue Scientist starts the conversation, hands it the facts in the
 * order they came, one turn at a time, and ends it with the goal. Where it cannot be started, or fails twice in a
 * row, `tell` returns false and the caller says the fact to the one that leads, who allots as before (MANAGER_NONE).
 */
import type { Lab } from "../core/lab"
import type { LiveSession } from "../core/session-types"
import { MANAGER_TITLE } from "../core/name"
import { priceOf } from "../core/prices"
import { SHARE_FORM, asksOf, changeAsks, managerOf, setManager, setManagerNone, shareWritten, sharesOf } from "../compute/share"
import { COMPUTE_MANAGER, MANAGER_NONE, ROUNDS_GO_ON } from "./prompts"

/**
 * The form the manager replies in, one line for each path whose share it set, or one line where it changed nothing:
 * why, and what the path is given for that. The person wanted to see what it decides and no prose ("keep it simple
 * .. lets give just a simple schema it should reply in"), then short and systematic, as an engineer who allocates
 * compute says it: "this needs parallel compute, allocate GPU". A coded need ("cpu x4") was short and said nothing
 * to a person: "why did manager decide this .. that needs to be understood by user" (all 2026-12-18). So the reason
 * is a few plain words of what the path's work is, and the line cannot be written without judging the work first.
 * The person's measure for the words: "how would jeff dean write": a job sized in numbers, how many at once and
 * for how long, and no more.
 * The first live replies in it repeated the machines as the reason ("runs solver tests on 4 cores -> local:4",
 * Santa, 2026-12-18), so the form says that the reason names the work and never the machines.
 * The Compute pane shows these lines one path at a time, the reason on one row and what is given on the row under
 * it (ui/compute-glance.tsx), and nothing else of a reply.
 */
export const REPLY_FORM = `PATH: WHY -> MACHINES
no change`
/** What a turn of the manager begins with: what paths ask for, each with the ask it answers. */
export interface ManagerFact { text: string; /** The asks of paths this says (ShareAsk.id): answered when the turn on them ends. */ asks?: string[] }
/** What WHY is, said with the form. */
export const NEED_FORM = "what that path's work needs, sized as an engineer sizes a job and said in six plain English words or fewer that a person who knows nothing of this run understands: how many things it runs at the same time, and for about how long where you know it, or that it wants a GPU, or that it runs nothing: \"4 solver runs at once, 10 min\", \"trains a model, wants a GPU\", \"only reads pages\". It names the work and never the machines: \"runs on 4 cores\" repeats what you give and tells the person nothing"
/**
 * One decision as the manager replied it: a path, why (`need`: what its work is) and what it may use now; or, with no path,
 * that nothing changed. In the list of what stands (decidedNow) `waits` marks a path the manager has not answered yet.
 */
export interface Decided { path?: string; need?: string; machines?: string; waits?: boolean; /** The path's conversation, in the list of what stands: its jobs are found by it. */ sessionId?: string }
/** The decisions in a reply of the manager: the lines that have the form, in their order. Any other line is left out. */
export function decisionsOf(text: string): Decided[] {
  const out: Decided[] = []
  for (const raw of text.split("\n")) {
    const line = raw.trim().replace(/^[-*\u2022]\s+/, "").replace(/^`+|`+$/g, "").trim()
    if (/^no change\.?$/i.test(line)) { out.push({}); continue }
    const set = /^(?:\*\*|__)?["`]?([\w.-]+)["`]?(?:\*\*|__)?\s*:\s*(?:\*\*|__)?\s*(\S.*?)\s*(?:->|=>|\u2192)\s*(\S.*)$/.exec(line)
    if (set) out.push({ path: set[1]!, need: set[2]!.trim(), machines: set[3]!.trim().replace(/^(?:\*\*|__|`)+|(?:\*\*|__|`)+$/g, "").trim() })
  }
  return out
}
/**
 * The allocation that stands in a directory, for the Compute pane: nothing where no manager is at work there. One
 * entry for every path at work that holds machines now, with what its work needs as the manager last said it of
 * that path, and one for every path whose ask has no answer yet (`waits`). A path that has asked for nothing holds
 * nothing and is not listed. Those it decided last come first. The pane shows them one at a time in one row whose
 * content changes (ui/compute-glance.tsx): the last reply alone was one path of five and "+4", then only "no change"
 * ("why i havent seen manager"), and a line for each path was "complicated": "what i meant is ticker row .. not
 * something click and see .. as the thing changes the content in the row changes" (the person, Santa, 2026-12-18).
 */
export function decidedNow(lab: Pick<Lab, "recentSessions" | "session" | "store">, cwd: string): { sessionId: string; provider: string; at: number; deciding: boolean; decisions: Decided[] } | undefined {
  const all = lab.recentSessions(400)
  const record = all.find(r => r.title === MANAGER_TITLE && r.cwd === cwd && !!r.parentId && managerOf(lab.store, r.parentId) === r.id)
  if (!record) return undefined
  // every manager this lead has had, in their order: after a restart a new one takes over, and what the one before
  // it said of a path still at work stands (seen in the live run: the need of four paths was gone after a restart)
  const managers = all.filter(r => r.title === MANAGER_TITLE && r.parentId === record.parentId).sort((a, b) => a.createdAt - b.createdAt)
  const replies = managers.flatMap(r => {
    let items = lab.session(r.id)?.items
    if (!items) { try { items = lab.store.items(r.id) } catch { items = [] } }
    return items.filter(i => i.kind === "assistant" && !i.streaming && !!i.text.trim()) as Array<{ ts: number; text: string }>
  })
  // the need of a path and when it was last decided, as the latest reply that names it says it
  const said = new Map<string, { need: string; n: number }>()
  let at = record.createdAt, n = 0
  for (const reply of replies) {
    const lines = decisionsOf(reply.text)
    if (lines.some(d => d.path)) at = reply.ts
    for (const d of lines) if (d.path && d.need) said.set(d.path.toLowerCase(), { need: d.need, n: n++ })
  }
  let open = new Set<string>()
  try { open = new Set(asksOf(lab.store, record.parentId!).filter(a => !a.answeredAt && !a.closedAt).map(a => a.from)) } catch { /* shown without what waits */ }
  const decisions = sharesOf(lab.store, record.parentId!, all).filter(x => (x.status === "working" || x.status === "waiting") && (x.share.machines.length > 0 || open.has(x.sessionId))).map(x => {
    // an ask with no answer yet: the manager is asked and has not decided. What the path holds meanwhile is not said beside it
    const waits = open.has(x.sessionId), was = said.get(x.share.path)
    return { n: waits ? Number.MAX_SAFE_INTEGER : was?.n ?? -1, d: { path: x.share.path, sessionId: x.sessionId, ...(was && !waits ? { need: was.need } : {}), ...(waits ? { waits } : { machines: shareWritten(x.share.machines) }) } as Decided }
  }).sort((a, b) => b.n - a.n).map(x => x.d)
  return { sessionId: record.id, provider: record.provider, at, deciding: record.status === "working", decisions }
}

interface Managing { sessionId: string; busy: boolean; queue: ManagerFact[]; failed: number; begun: boolean }

/** The model of an agent with the lowest list price, of those a path may be given: nothing where no price is known, and the agent takes its usual one. */
export function lightest(lab: Pick<Lab, "modelsFor" | "models">, providerId: string): string | undefined {
  const may = lab.modelsFor(providerId, "paths"), ids = may.length ? may : (lab.models.get(providerId) ?? []).map(m => m.id)
  const priced = ids.flatMap(id => { const p = priceOf(id); return p ? [{ id, cost: p.input + p.output }] : [] }).sort((a, b) => a.cost - b.cost)
  return priced[0]?.id
}

export class ComputeManager {
  private at = new Map<string, Managing>()
  /** The conversations whose manager could not be started or failed twice: the one that leads allots there, and was told so. */
  private none = new Set<string>()
  /**
   * The machines there are, each with what it has, what it costs and what it suits (computeMap in compute/now.ts),
   * said with its first turn. In the first runs it knew Kaggle, Colab and Hugging Face by name only ("Given to no path
   * at work: colab, kaggle, hf"), its prompt said roguescientist compute now lists every machine where it says what
   * this computer does, and it gave this computer to every ask (Santa, r12, 2026-12-18).
   */
  machines?: () => string | undefined
  constructor(
    private lab: Lab,
    private say: { toLead: (leadId: string, text: string) => void; log: (leadId: string, type: string, summary: string, data?: unknown) => void; changed: (leadId: string) => void },
  ) {}

  /** The manager's conversation for a lead, where one is at work. */
  sessionOf(leadId: string): string | undefined { return this.at.get(leadId)?.sessionId }

  /** The conversation, where a manager takes the facts of its compute: it leads research in the Laboratory, and its manager has not been given up. */
  takes(leadId: string): LiveSession | undefined {
    if (this.none.has(leadId)) return undefined
    const lead = this.lab.session(leadId)
    return !lead || lead.record.parentId || lead.record.runId || this.lab.spaceOf(lead) !== "laboratory" ? undefined : lead
  }

  /**
   * Say a fact of compute to the manager of a conversation, starting it where there is none yet. False where no
   * manager can take it: the conversation leads no research in the Laboratory, or its manager could not be started
   * or failed twice. The caller then says the fact to the one that leads.
   */
  tell(leadId: string, text: string, asks?: string[]): boolean {
    const m = this.ready(leadId)
    if (!m) return false
    const same = m.queue.find(f => f.text === text)
    if (same) {
      if (asks?.length) same.asks = [...new Set([...(same.asks ?? []), ...asks])]
    } else {
      m.queue.push({ text, ...(asks?.length ? { asks } : {}) })
    }
    if (!m.busy) void this.work(leadId, m)
    return true
  }

  /**
   * The manager of a conversation, started where there is none yet and asked nothing: it is there from the first
   * path on, and a turn of it begins when a path asks. Nothing where no manager can take the conversation's compute.
   */
  ready(leadId: string): Managing | undefined {
    const lead = this.takes(leadId)
    if (!lead) return undefined
    return this.at.get(leadId) ?? this.start(lead)
  }

  private start(lead: LiveSession): Managing | undefined {
    const leadId = lead.record.id, provider = lead.record.provider
    try {
      const model = lightest(this.lab, provider)
      // at the least reasoning its model offers: it reads a few facts and sets shares, and the person wanted its
      // actions and no reasoning ("we dont need reasoning we need actions or decisions", 2026-12-18)
      const session = this.lab.createSession({ target: { provider, ...(model ? { model } : {}), effort: "low" }, cwd: lead.record.cwd, title: MANAGER_TITLE, parentId: leadId, role: "helper", permissionMode: lead.permissionMode })
      const m: Managing = { sessionId: session.record.id, busy: false, queue: [], failed: 0, begun: false }
      setManager(this.lab.store, leadId, m.sessionId)
      setManagerNone(this.lab.store, leadId, false)
      this.at.set(leadId, m)
      this.say.log(leadId, "manager.started", `Started the compute manager for "${lead.record.title}"`, { sessionId: m.sessionId, agent: provider, ...(model ? { model } : {}) })
      this.say.changed(leadId)
      return m
    } catch (err) {
      this.give(leadId, `it could not be started (${((err as Error)?.message || "no reason was given").replace(/\s+/g, " ").replace(/[.\s]+$/, "")})`)
      return undefined
    }
  }

  private machinesNow(): string | undefined {
    try { const list = this.machines?.(); return list ? `## The machines\n${list}` : undefined } catch { return undefined }
  }

  /** One turn at a time, with everything that came meanwhile said at the start of the next. */
  private async work(leadId: string, m: Managing) {
    m.busy = true
    let facts = "", asked = new Set<string>()
    const answerOpen = () => {
      if (!asked.size) return
      try { const at = Date.now(); changeAsks(this.lab.store, leadId, asks => asks.map(a => asked.has(a.id) && !a.answeredAt ? { ...a, answeredAt: at } : a)) } catch { /* it reads so when its wait is over */ }
    }
    try {
      while (m.queue.length && this.at.get(leadId) === m) {
        const taken = m.queue.splice(0)
        facts = taken.map(f => f.text).join("\n\n")
        asked = new Set(taken.flatMap(f => f.asks ?? []))
        const text = m.begun ? facts : [COMPUTE_MANAGER(SHARE_FORM, REPLY_FORM, NEED_FORM), this.machinesNow(), facts].filter(Boolean).join("\n\n")
        m.begun = true
        let end = await this.lab.ask(m.sessionId, text, { source: "collab", from: "Rogue Scientist" })
        while (this.at.get(leadId) === m && end.reason === "limit" && /tool rounds/i.test(end.error ?? "")) end = await this.lab.ask(m.sessionId, ROUNDS_GO_ON, { source: "collab", from: "Rogue Scientist" })
        // ended with the goal or by the person: nothing more is asked of it
        if (this.at.get(leadId) !== m) return
        if (end.reason === "completed") {
          m.failed = 0
          // an ask it set no share for is answered with that: the path that asked waits for an answer, and reads
          // that nothing changed (commands/compute.ts)
          answerOpen()
          facts = ""; asked = new Set()
          continue
        }
        if (end.reason === "cancelled") {
          // cancelled outside end() while still the active manager: unblock waiting asks and keep draining later queued facts
          answerOpen()
          facts = ""; asked = new Set()
          continue
        }
        m.failed++
        if (m.failed >= 2) {
          const kept = m.queue.splice(0).map(f => f.text)
          this.give(leadId, `its turn ${end.reason === "limit" ? "was stopped" : "failed"} twice${end.error ? ` (${end.error.replace(/\s+/g, " ").replace(/[.\s]+$/, "")})` : ""}`, [facts, ...kept])
          return
        }
        // said again with what comes next, once
        m.queue.unshift(...taken)
        facts = ""; asked = new Set()
      }
    } catch (err) {
      const rest = [...(facts ? [facts] : []), ...m.queue.splice(0).map(f => f.text)]
      this.give(leadId, `it failed (${((err as Error)?.message || "no reason was given").replace(/\s+/g, " ").replace(/[.\s]+$/, "")})`, rest)
    } finally { m.busy = false }
  }

  /** Give the machines back to the one that leads: said once, with the facts the manager had not taken. */
  private give(leadId: string, why: string, facts: string[] = []) {
    const m = this.at.get(leadId)
    this.at.delete(leadId)
    this.none.add(leadId)
    try { setManager(this.lab.store, leadId, undefined); setManagerNone(this.lab.store, leadId, true) } catch { /* the one that leads allots all the same: it leads */ }
    if (m) { try { this.lab.closeIdle(m.sessionId) } catch { /* it stays open, with nothing asked of it */ } }
    const said = [MANAGER_NONE(why), ...facts].join("\n\n")
    this.say.log(leadId, "manager.none", `The compute manager is not at work: ${why}`)
    try { this.say.toLead(leadId, said) } catch { /* said when it is asked: roguescientist compute shares */ }
    this.say.changed(leadId)
  }

  /** End the manager of a conversation, with its goal or at the person's stop. A later fact of compute starts a new one. */
  async end(leadId: string, by: "user" | "roguescientist" = "roguescientist") {
    this.none.delete(leadId)
    try { setManagerNone(this.lab.store, leadId, false) } catch { /* read as taken by the next manager */ }
    const m = this.at.get(leadId)
    if (!m) return
    this.at.delete(leadId)
    try { setManager(this.lab.store, leadId, undefined) } catch { /* a new manager writes its own */ }
    try { await this.lab.cancel(m.sessionId, by) } catch { /* it ends at its own turn's end */ }
    try { this.lab.closeIdle(m.sessionId) } catch { /* it stays open, with nothing asked of it */ }
    this.say.changed(leadId)
  }
}
