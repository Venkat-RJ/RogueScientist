/**
 * The watch on new rows of a score file while agents work: what each turn appended is put in the ledger
 * (provenance.ts) and said to the one that leads when it is news.
 */
import { statSync } from "node:fs"
import { join } from "node:path"
import type { Lab } from "../core/lab"
import { SCORE_FILE } from "../core/name"
import type { LiveSession } from "../core/session-types"
import type { SessionRecord } from "../core/types"
import { WATCH_EVERY, lastCode, noteCode, record, resultsDir, type Best, type CodeSaved, type Cut, type News, type Recorded, type Writer } from "./provenance"
import { saveCode } from "./save-code"
import { saveResults } from "./save-results"

// ── watching ─────────────────────────────────────────────────────────────
const busy = (r: SessionRecord) => r.status === "working" || r.status === "waiting"
/** A conversation's turn: how many messages have started a turn in it, those of another application's history it continues too. */
export const turnsOf = (s: Pick<LiveSession, "items" | "history">) => (s.history ?? []).filter(i => i.kind === "user").length + s.items.filter(i => i.kind === "user").length
interface Turn { cwd: string; turn: number; since: number } 
interface DirState {
  lookedAt?: number
  stat?: string
  starting: Set<string>
  startTimer?: ReturnType<typeof setTimeout>
  /** Rows found gone or moved, waiting for a second look before it is said, with who was working when they were found. */
  pending?: { sig: string; at: number; by: Writer[]; here: string[] }
  confirmTimer?: ReturnType<typeof setTimeout>
}
const statOf = (file: string) => { try { const st = statSync(file); return `${st.ino}:${st.size}:${st.mtimeMs}` } catch { return "none" } }
/**
 * Watches the score files of the directories where this process runs a turn. At a turn's start the file is looked at
 * once (what is new then was written between turns), every two seconds after while it runs its size and time are
 * compared, and at a turn's end it is looked at again. Only the turns this process runs: a turn another Rogue Scientist runs
 * is watched by that one, and both write to one ledger.
 */
export class RowWatch {
  /** A row became the best and its code is saved. `here`: this process's conversations working in the directory then. */
  onBest?: (best: Best, code: CodeSaved, here: string[], cwd: string) => void
  /** Rows vanished or changed. `by`: who was working when that was found. */
  onCut?: (cut: Cut, by: Writer[], here: string[], cwd: string) => void
  /** Rows that were gone came back as they were. */
  onBack?: (back: number[], here: string[], cwd: string) => void
  private turns = new Map<string, Turn>()
  private ended = new Map<string, Turn>()
  private dirs = new Map<string, DirState>()
  private timer?: ReturnType<typeof setInterval>
  private saving = new Set<Promise<void>>()
  private disposed = false
  private off: () => void
  constructor(private lab: Lab, private every = WATCH_EVERY) {
    // a turn begins and ends with a change of a conversation's state, which the store's listeners hear at once
    this.off = lab.bus.subscribe("sessions", () => this.changed())
    lab.onTurnEnd.push((s, _end) => this.turnEnded(s))
  }

  private dir(cwd: string): DirState {
    let d = this.dirs.get(cwd)
    if (!d) this.dirs.set(cwd, (d = { starting: new Set() }))
    return d
  }
  private changed() {
    if (this.disposed) return
    const now = Date.now(), working = new Map<string, LiveSession>()
    for (const s of this.lab.activeSessions()) if (busy(s.record) && !s.elsewhere) working.set(s.record.id, s)
    for (const [id, t] of this.turns) if (!working.has(id)) { this.turns.delete(id); this.ended.set(id, t) }
    for (const [id, s] of working) {
      if (this.turns.has(id)) continue
      // the message that starts the turn is in the conversation by now: the turn's number is how many there are
      const t = { cwd: s.record.cwd, turn: turnsOf(s), since: now }
      this.turns.set(id, t)
      const d = this.dir(t.cwd)
      d.starting.add(id)
      d.startTimer ??= setTimeout(() => { d.startTimer = undefined; const started = new Set(d.starting); d.starting.clear(); this.look(t.cwd, { started }) }, 0)
    }
    if (this.turns.size && !this.timer) { this.timer = setInterval(() => this.poll(), this.every); this.timer.unref?.() }
    else if (!this.turns.size && this.timer) { clearInterval(this.timer); this.timer = undefined }
  }
  private poll() {
    for (const cwd of new Set([...this.turns.values()].map(t => t.cwd))) if (statOf(join(cwd, SCORE_FILE)) !== this.dir(cwd).stat) this.look(cwd, {})
  }
  private turnEnded(s: LiveSession) {
    const id = s.record.id
    // the turn that ended; a message queued behind it may have started the next one already
    const t = this.ended.get(id) ?? { cwd: s.record.cwd, turn: Math.max(1, turnsOf(s) - (busy(s.record) ? 1 : 0)), since: 0 }
    this.ended.delete(id) // said once: a later turn's end is not taken for this one
    if (this.disposed) return
    this.look(t.cwd, { ended: { id, turn: t.turn } })
  }

  /** The conversations working in a directory, for a look after `prev`: a turn that began after the last look wrote nothing found by it. */
  private writers(cwd: string, prev: number | undefined, o: { started?: Set<string>; ended?: { id: string; turn: number } }): Writer[] {
    const out: Writer[] = []
    if (o.ended) { const w = this.writer(o.ended.id, o.ended.turn); if (w) out.push(w) }
    // what this process finds the first time it looks was written before it looked, by nothing it knows of
    if (prev === undefined) return out
    for (const [id, t] of this.turns) if (t.cwd === cwd && t.since <= prev && !o.started?.has(id) && id !== o.ended?.id) { const w = this.writer(id, t.turn); if (w) out.push(w) }
    // and the turns another Rogue Scientist on this home runs here
    try {
      const store = this.lab.store
      for (const r of store.running()) {
        if (r.cwd !== cwd || !r.owner || r.owner === store.owner || !store.live(r.owner)) continue
        const n = (store.db.query("SELECT COUNT(*) n FROM items WHERE session_id = ? AND kind = 'user'").get(r.id) as { n: number } | null)?.n
        out.push(this.writerOf(r, n || undefined))
      }
    } catch { /* the store cannot be read now: what this process runs is what is known */ }
    return out
  }
  private writer(id: string, turn: number): Writer | undefined {
    const s = this.lab.session(id)
    return s ? this.writerOf(s.record, turn) : undefined
  }
  private writerOf(r: SessionRecord, turn?: number): Writer {
    let lead: { id: string; title: string } | undefined
    if (r.parentId) { try { const p = this.lab.store.session(r.parentId); if (p) lead = { id: p.id, title: p.title } } catch { /* named without it */ } }
    return { id: r.id, title: r.title, agent: this.lab.providers.get(r.provider)?.name ?? r.provider, ...(turn ? { turn } : {}), ...(lead ? { lead } : {}) }
  }
  /** This process's conversations in the directory that hear what is found: those working there, and the one whose turn just ended. */
  private hereIn(cwd: string, ended?: string): string[] {
    const ids = [...this.turns].filter(([, t]) => t.cwd === cwd).map(([id]) => id)
    if (ended && !ids.includes(ended)) ids.unshift(ended)
    return ids
  }

  private look(cwd: string, o: { started?: Set<string>; ended?: { id: string; turn: number }; confirm?: DirState["pending"] }) {
    const d = this.dir(cwd), now = Date.now(), prev = d.lookedAt
    d.lookedAt = now
    d.stat = statOf(join(cwd, SCORE_FILE))
    const here = o.confirm?.here ?? this.hereIn(cwd, o.ended?.id)
    let by: Writer[] | undefined
    const who = () => (by ??= o.confirm?.by ?? this.writers(cwd, prev, o))
    let r: Recorded
    try { r = record(cwd, { now, by: who, confirmed: d.pending && now - d.pending.at >= 400 ? d.pending.sig : undefined }, this.lab.store) }
    catch { return } // the home cannot be written now: looked at again at the next change
    if (r.kind === "unsure") {
      if (this.disposed) return
      if (d.pending?.sig !== r.sig) d.pending = { sig: r.sig, at: now, by: who(), here }
      d.confirmTimer ??= setTimeout(() => { d.confirmTimer = undefined; if (d.pending && !this.disposed) this.look(cwd, { confirm: d.pending }) }, 500)
      return
    }
    d.pending = undefined
    if (r.kind === "news") this.tell(r.news, here)
  }
  private tell(news: News, here: string[]) {
    const { cwd, cut, best } = news
    if (cut) this.onCut?.(cut, news.by, here, cwd) // moved away or removed: either way the rows are to go back
    else if (news.back.length) this.onBack?.(news.back, here, cwd)
    if (!best?.folder) return
    const folder = best.folder
    const saving = (async () => {
      // the code and what it wrote, at once: both are what they were for this row only until the agent writes again
      const into = join(resultsDir(cwd), folder)
      const [saved, results] = await Promise.all([
        saveCode(cwd, into, { now: news.at, before: lastCode(cwd), row: { n: best.n, first: best.first, score: best.score, text: best.text, by: best.by } }),
        saveResults(cwd, into, { now: news.at }),
      ])
      const code: CodeSaved = results.files || results.left || results.failed ? { ...saved, results } : saved
      try { noteCode(cwd, best.first, best.hash, code, this.lab.store) } catch { /* the folder holds it all the same */ }
      this.onBest?.(best, code, here, cwd)
    })().catch(() => { /* said nowhere: a later best is saved again */ })
    this.saving.add(saving)
    void saving.finally(() => this.saving.delete(saving))
  }

  /** At the way out: one more look where turns run, so that rows written just before are recorded, and the code being saved is waited for a while. */
  async dispose() {
    if (this.disposed) return
    // first: what the last looks find is recorded, and nothing is left waiting for a second look that will not come
    this.disposed = true
    this.off()
    if (this.timer) clearInterval(this.timer)
    this.timer = undefined
    for (const d of this.dirs.values()) { clearTimeout(d.startTimer); clearTimeout(d.confirmTimer); d.startTimer = d.confirmTimer = undefined }
    for (const cwd of new Set([...this.turns.values()].map(t => t.cwd))) this.look(cwd, {})
    if (this.saving.size) await Promise.race([Promise.allSettled([...this.saving]), new Promise(r => setTimeout(r, 5000).unref?.())])
  }
}
