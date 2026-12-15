import { Database } from "bun:sqlite"
import { existsSync, readdirSync, rmSync } from "node:fs"
import { basename, dirname, join } from "node:path"
import { cut, uid, type AttentionItem, type Item, type NativeSessionRef, type SessionRecord, type Source, type Space } from "../core/types"
import { dbPath } from "./paths"

const SCHEMA = `
CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, provider TEXT NOT NULL, model TEXT, cwd TEXT NOT NULL,
  native_id TEXT, origin TEXT NOT NULL, status TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
  usage TEXT, run_id TEXT, role TEXT, error TEXT, parent_id TEXT, owner TEXT
);
CREATE INDEX IF NOT EXISTS sessions_updated ON sessions(updated_at DESC);
CREATE TABLE IF NOT EXISTS items (
  session_id TEXT NOT NULL, id TEXT NOT NULL, seq INTEGER NOT NULL, kind TEXT NOT NULL, source TEXT NOT NULL,
  ts INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY (session_id, id)
);
CREATE INDEX IF NOT EXISTS items_order ON items(session_id, seq);
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT, run_id TEXT, ts INTEGER NOT NULL,
  type TEXT NOT NULL, source TEXT NOT NULL, summary TEXT NOT NULL, data TEXT
);
CREATE INDEX IF NOT EXISTS events_session ON events(session_id, id);
CREATE INDEX IF NOT EXISTS events_ts ON events(ts);
CREATE TABLE IF NOT EXISTS attention (
  id TEXT PRIMARY KEY, session_id TEXT NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL, detail TEXT,
  created_at INTEGER NOT NULL, state TEXT NOT NULL, resolution TEXT, request TEXT, owner TEXT
);
CREATE TABLE IF NOT EXISTS native_sessions (
  provider TEXT NOT NULL, native_id TEXT NOT NULL, path TEXT NOT NULL, cwd TEXT NOT NULL, title TEXT NOT NULL, model TEXT,
  updated_at INTEGER NOT NULL, created_at INTEGER, size INTEGER NOT NULL, resumable INTEGER NOT NULL, reason TEXT,
  file_mtime INTEGER NOT NULL, PRIMARY KEY (provider, native_id)
);
CREATE INDEX IF NOT EXISTS native_updated ON native_sessions(updated_at DESC);
CREATE TABLE IF NOT EXISTS collab_runs (
  id TEXT PRIMARY KEY, workflow TEXT NOT NULL, input TEXT NOT NULL, status TEXT NOT NULL,
  started_at INTEGER NOT NULL, ended_at INTEGER, data TEXT
);
CREATE TABLE IF NOT EXISTS collab_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT, run_id TEXT NOT NULL, ts INTEGER NOT NULL, from_agent TEXT NOT NULL,
  to_agent TEXT NOT NULL, type TEXT NOT NULL, body TEXT NOT NULL, step TEXT
);
CREATE TABLE IF NOT EXISTS prompt_history (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, cwd TEXT, text TEXT NOT NULL);
`
/** Every table and index the schema makes. */
const MADE = [...SCHEMA.matchAll(/CREATE (?:TABLE|INDEX) IF NOT EXISTS (\w+)/g)].map(m => m[1]!)
/** Text columns added after the first release: an existing database gains them in place, nothing is rewritten. */
const ADDED: ReadonlyArray<readonly [table: string, column: string]> = [["sessions", "parent_id"], ["sessions", "owner"], ["attention", "owner"], ["sessions", "space"]]

export interface EventRow {
  id: number; sessionId: string | null; runId: string | null; ts: number
  type: string; source: Source; summary: string; data: unknown
}
export interface CollabMessageRow { id: number; runId: string; ts: number; from: string; to: string; type: string; body: string; step: string | null }
export interface CollabRunRow { id: string; workflow: string; input: string; status: string; startedAt: number; endedAt: number | null; data: any }

/** What the database refused. The message names the file: SQLite's own text ("database is locked") does not say which. */
export class StoreError extends Error {
  constructor(readonly path: string, cause: unknown, doing = "write to") {
    super(`Could not ${doing} Rogue Scientist's database (${path}): ${(cause as Error)?.message ?? String(cause)}`, { cause })
    this.name = "StoreError"
  }
}
const sqliteCode = (err: unknown): string => { const code = (err as { code?: unknown } | null)?.code; return typeof code === "string" && code.startsWith("SQLITE") ? code : "" }
/**
 * Run a step that SQLite refuses at once when the database is in use, whatever the busy timeout: it does not wait
 * where it thinks waiting could never end, and changing the journal mode while another process does the same to a
 * new database is such a step. The step is tried again for as long as a write would wait.
 */
function patiently<T>(run: () => T, ms = 5000): T {
  const until = Date.now() + ms
  for (;;) {
    try { return run() } catch (err) { if (!sqliteCode(err).startsWith("SQLITE_BUSY") || Date.now() >= until) throw err }
    Bun.sleepSync(5 + Math.random() * 20)
  }
}

const sourceOf = (item: Item): Source =>
  // a list of files written is Rogue Scientist's own look at the directory, not anything the agent said
  item.kind === "user" ? item.source : item.kind === "tool" ? "tool" : item.kind === "notice" || item.kind === "files" ? "roguescientist" : "agent"

const rowToSession = (r: any): SessionRecord => ({
  id: r.id, title: r.title, provider: r.provider, model: r.model ?? undefined, cwd: r.cwd, nativeId: r.native_id ?? undefined,
  origin: r.origin, status: r.status, createdAt: r.created_at, updatedAt: r.updated_at,
  usage: r.usage ? JSON.parse(r.usage) : undefined, runId: r.run_id ?? undefined, role: r.role ?? undefined, error: r.error ?? undefined,
  parentId: r.parent_id ?? undefined, owner: r.owner ?? undefined, ...(r.space === "laboratory" ? { space: "laboratory" as const } : {}),
})
const rowToNative = (r: any): NativeSessionRef => ({
  provider: r.provider, nativeId: r.native_id, path: r.path, cwd: r.cwd, title: r.title, model: r.model ?? undefined,
  updatedAt: r.updated_at, createdAt: r.created_at ?? undefined, sizeBytes: r.size, resumable: !!r.resumable, readOnlyReason: r.reason ?? undefined,
})

const MAX_DEPTH = 100, MAX_NODES = 100_000
/**
 * JSON text for any value. Data that cannot be encoded as it is (nested deeper than the encoder can go, pointing
 * back at itself) keeps its upper levels and a note where the rest was, so a write of it is bounded and never throws.
 */
function encode(value: unknown): string {
  try { return JSON.stringify(value) ?? "null" } catch { /* encoded again below, cut down */ }
  let nodes = 0
  const above = new Set<object>()
  const reduced = (v: unknown, depth: number): unknown => {
    if (typeof v === "bigint") return String(v)
    if (v === null || typeof v !== "object") return v
    if (depth >= MAX_DEPTH || ++nodes > MAX_NODES || above.has(v)) return "[left out: nested too deeply to store]"
    above.add(v)
    const out = Array.isArray(v) ? v.map(x => reduced(x, depth + 1)) : Object.fromEntries(Object.entries(v).map(([k, x]) => [k, reduced(x, depth + 1)]))
    above.delete(v)
    return out
  }
  try { return JSON.stringify(reduced(value, 0)) ?? "null" } catch { return JSON.stringify("[left out: could not be stored]") }
}
/** Large payloads are cut before they are encoded, so what is stored always parses. */
function boundedJson(data: unknown, max = 100_000): string {
  const text = encode(data)
  return text.length <= max ? text : JSON.stringify({ truncated: true, originalLength: text.length, preview: text.slice(0, max - 200) })
}
function safeParse(text: string): unknown { try { return JSON.parse(text) } catch { return { unreadable: true, preview: text.slice(0, 2000) } } }
/** A LIKE pattern for "contains this text": % and _ in the text are characters to find, not wildcards. Used with ESCAPE '\'. */
const containing = (text: string) => `%${text.replace(/[\\%_]/g, "\\$&")}%`

/** Thin typed wrapper over SQLite. All persistence goes through here. */
export class Store {
  readonly db: Database
  constructor(readonly path = dbPath()) {
    let db: Database | undefined
    try {
      this.db = db = new Database(path, { create: true })
      // Other Rogue Scientist processes share this file (a second window, roguescientist run, roguescientist status): a write waits for theirs instead of failing at once.
      db.exec("PRAGMA busy_timeout = 5000")
      patiently(() => db!.exec("PRAGMA journal_mode = WAL"))
      db.exec("PRAGMA synchronous = NORMAL")
      patiently(() => this.prepare())
    } catch (err) {
      try { db?.close() } catch { /* nothing to close */ }
      throw sqliteCode(err) ? new StoreError(path, err, "open") : err
    }
    this.lockable = path !== ":memory:" && path !== ""
    this.sweep()
    // The execution log is for looking back, not an archive: raw protocol lines go after a week, the rest after 60 days.
    const day = 86_400_000, now = Date.now()
    try { this.db.query("DELETE FROM events WHERE (type LIKE 'raw.%' AND ts < ?) OR ts < ?").run(now - 7 * day, now - 60 * day) } catch { /* a busy database is pruned next time */ }
  }
  closed = false
  close() { this.unmark(); this.closed = true; this.db.close() }

  /** Make the tables, and the columns later releases added, unless they are all there already. */
  private prepare() {
    const columns = (table: string) => (this.db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map(c => c.name)
    const made = () => (this.db.prepare(`SELECT COUNT(*) n FROM sqlite_master WHERE name IN (${MADE.map(() => "?").join(",")})`).get(...MADE) as { n: number }).n === MADE.length
    const missing = () => ADDED.filter(([table, column]) => !columns(table).includes(column))
    // a complete database is opened without writing, so one that cannot be written (read-only, held by a long write) can still be read
    if (made() && !missing().length) return
    // Several processes may start at the same moment. Everything is made under one write lock, and what is missing
    // is looked up again inside it, so none of them finds the schema half made or adds a column twice.
    try { this.db.transaction(() => { this.db.exec(SCHEMA); for (const [table, column] of missing()) this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} TEXT`) }).immediate() }
    catch (err) {
      // an older database that is read-only stays readable as it is; anything else cannot be worked with
      if (sqliteCode(err) !== "SQLITE_READONLY" || !made()) throw err
    }
  }
  /** Run a write. What SQLite refuses is reported with the name of the file. */
  private write<T>(run: () => T): T {
    try { return run() } catch (err) { throw sqliteCode(err) ? new StoreError(this.path, err) : err }
  }
  /**
   * Find out now whether the database can be written, instead of at the first thing that needs it. Throws what a
   * write would. Nothing is changed: a row is written inside a step that is then given up. Beginning the step is
   * not enough to tell, because a file that may only be read lets a write begin and refuses the row.
   */
  writable() {
    this.write(() => {
      this.db.exec("BEGIN IMMEDIATE")
      try { this.db.exec("INSERT INTO kv(key, value) VALUES('writable', '1') ON CONFLICT(key) DO UPDATE SET value = excluded.value") }
      finally { try { this.db.exec("ROLLBACK") } catch { /* nothing was begun, or it is already given up */ } }
    })
  }
  /** Several reads and writes as one step: no other process writes in between, and either all of it is stored or none. */
  atomic<T>(run: () => T): T { return this.write(() => this.db.transaction(run).immediate()) }

  // ── which process is running what ───────────────────────────────────────
  // Several Rogue Scientist processes can share one database. One that starts has to tell a turn another process is running
  // right now from a turn that a crash left behind. A process id cannot say: ids are reused, and mean nothing after
  // the machine restarts. So the proof is a lock kept by the operating system: while a process has work in progress
  // it holds an exclusive lock on a small file of its own next to the database, and the lock ends with the process
  // however it ends. SQLite is the portable way to hold such a lock from Bun, so the file is an empty database
  // that is never written. Only SQLite may open these files: a plain open and close of one in the holding process
  // would drop the lock.
  private held?: { mark: string; file: string; db: Database }
  /** Whether lock files can be kept next to this database. Not for one that lives in memory only: nothing else can open it. */
  private lockable = false
  /** This process could not make a lock file of its own (a folder that cannot be written). It is not tried again. */
  private unmarked = false
  private seen = new Map<string, { live: boolean; at: number }>()
  private lockFile(mark: string) { return `${this.path}.${mark}.lock` }

  /** The mark this process holds, if it has taken one. */
  get owner(): string | undefined { return this.held?.mark }
  /**
   * This process's mark, taken on first use and written next to what it has in progress (a session's turn, an open
   * permission request). Undefined when no lock file can be made here. What this process has in progress then
   * carries no mark, and another Rogue Scientist that starts takes it for left behind, as every start did before there
   * were marks.
   */
  mark(): string | undefined {
    if (this.held || this.closed || !this.lockable || this.unmarked) return this.held?.mark
    for (let tries = 0; tries < 3; tries++) {
      const mark = uid("p"), file = this.lockFile(mark)
      let db: Database | undefined
      try {
        db = new Database(file, { create: true })
        db.exec("PRAGMA busy_timeout = 2000"); db.exec("PRAGMA journal_mode = MEMORY"); db.exec("BEGIN EXCLUSIVE")
        // a process that was starting may have taken the new file for a leftover and removed it before the lock was held
        if (existsSync(file)) { this.held = { mark, file, db }; return mark }
      } catch { /* tried again under another name */ }
      try { db?.close() } catch { /* nothing to close */ }
      try { rmSync(file, { force: true }) } catch { /* removed at a later start */ }
    }
    this.unmarked = true
    return undefined
  }
  /** Give the mark up: nothing this process started is in progress any more. Whatever still carries it counts as left behind. */
  unmark() {
    const held = this.held
    if (!held) return
    this.held = undefined
    try { rmSync(held.file, { force: true }) } catch { /* removed at a later start */ }
    try { held.db.close() } catch { /* already closed */ }
  }
  /** Whether the process that took this mark is running, this one or another. What carries any other mark, or none, was left behind. */
  live(mark: string | undefined): boolean { return !!mark && (mark === this.held?.mark || this.heldElsewhere(mark)) }
  /**
   * True while another process, or another connection of this one, holds this mark: what carries it is in progress
   * there. False for this connection's own mark, for none, and for a mark whose holder has ended or given it up.
   */
  heldElsewhere(mark: string | undefined): boolean {
    if (!mark || mark === this.held?.mark || !this.lockable || !/^\w+$/.test(mark)) return false
    const known = this.seen.get(mark), now = Date.now()
    // a mark is taken before it is written anywhere and never taken twice, so one found free stays free
    if (known && (!known.live || now - known.at < 250)) return known.live
    const file = this.lockFile(mark)
    let live = false
    if (existsSync(file)) {
      let probe: Database | undefined
      // reading needs a lock that the holder's exclusive one refuses; when nobody holds the file the read goes through
      try { probe = new Database(file, { readonly: true }); probe.prepare("SELECT 1 FROM sqlite_master LIMIT 1").get() }
      // removed in between: given up. Anything else is unclear and counts as held, so nothing is closed off by mistake
      catch (err) { live = sqliteCode(err) !== "SQLITE_CANTOPEN" || existsSync(file) }
      finally { try { probe?.close() } catch { /* nothing to close */ } }
    }
    this.seen.set(mark, { live, at: now })
    return live
  }
  /** Remove the lock files of processes that ended without giving theirs up (a crash, a closed terminal). */
  private sweep() {
    if (!this.lockable) return
    const dir = dirname(this.path), prefix = `${basename(this.path)}.`
    let names: string[]
    try { names = readdirSync(dir) } catch { return }
    for (const name of names) {
      if (!name.startsWith(prefix) || !name.endsWith(".lock")) continue
      const file = join(dir, name)
      let db: Database | undefined
      // Taking the lock proves nobody holds it, and the file is removed while it is held: a process that is taking
      // this very file at this moment finds it gone when its turn for the lock comes, and makes another.
      try { db = new Database(file, { readwrite: true }); db.exec("PRAGMA journal_mode = MEMORY"); db.exec("BEGIN EXCLUSIVE"); rmSync(file, { force: true }) }
      catch { /* held, so its process is running; or it cannot be removed, and is left for a later start */ }
      finally { try { db?.close() } catch { /* nothing to close */ } }
    }
  }

  // ── key/value ───────────────────────────────────────────────────────────
  get<T>(key: string, fallback: T): T {
    const row = this.db.query("SELECT value FROM kv WHERE key = ?").get(key) as { value: string } | null
    if (!row) return fallback
    try { return JSON.parse(row.value) as T } catch { return fallback }
  }
  set(key: string, value: unknown) {
    this.write(() => this.db.query("INSERT INTO kv(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, encode(value)))
  }
  /** The keys that begin with `prefix`, whatever they hold: what was kept for every conversation under one name. */
  keys(prefix: string): string[] {
    return (this.db.query("SELECT key FROM kv WHERE substr(key, 1, ?) = ?").all(prefix.length, prefix) as Array<{ key: string }>).map(r => r.key)
  }

  // ── sessions ────────────────────────────────────────────────────────────
  saveSession(s: SessionRecord) {
    this.write(() => this.db.query(`INSERT INTO sessions(id,title,provider,model,cwd,native_id,origin,status,created_at,updated_at,usage,run_id,role,error,parent_id,owner,space)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title, provider=excluded.provider, model=excluded.model,
      cwd=excluded.cwd, native_id=excluded.native_id, status=excluded.status, updated_at=excluded.updated_at, usage=excluded.usage,
      run_id=excluded.run_id, role=excluded.role, error=excluded.error, parent_id=excluded.parent_id, owner=excluded.owner, space=excluded.space`)
      .run(s.id, s.title, s.provider, s.model ?? null, s.cwd, s.nativeId ?? null, s.origin, s.status, s.createdAt, s.updatedAt,
        s.usage ? JSON.stringify(s.usage) : null, s.runId ?? null, s.role ?? null, s.error ?? null, s.parentId ?? null, s.owner ?? null, s.space === "laboratory" ? "laboratory" : null))
  }
  /** Update an existing record only while its owner agrees with the writer. Mode has its own update. */
  updateSession(s: SessionRecord, owner: string | undefined): boolean {
    return this.write(() => this.db.query(`UPDATE sessions SET title=?, provider=?, model=?, native_id=?, status=?,
      updated_at=?, usage=?, error=?, owner=? WHERE id=? AND owner IS ?`)
      .run(s.title, s.provider, s.model ?? null, s.nativeId ?? null, s.status, s.updatedAt,
        s.usage ? JSON.stringify(s.usage) : null, s.error ?? null, s.owner ?? null, s.id, owner ?? null).changes > 0)
  }
  /** Reserve an idle conversation before sending any prompt to the provider. */
  claimTurn(id: string, owner: string | undefined, title?: string): SessionRecord | undefined {
    if (this.lockable && !owner) throw new StoreError(this.path, new Error("the turn's process lock could not be created"))
    return this.write(() => {
      const row = this.db.query(`UPDATE sessions SET status='working', error=NULL, owner=?, updated_at=MAX(updated_at + 1, ?),
        title=CASE WHEN title='New conversation' AND NOT EXISTS
          (SELECT 1 FROM items WHERE session_id=? AND kind='user') THEN COALESCE(?, title) ELSE title END
        WHERE id=? AND status NOT IN ('working','waiting') RETURNING *`).get(owner ?? null, Date.now(), id, title ?? null, id)
      return row ? rowToSession(row) : undefined
    })
  }
  setSessionSpace(id: string, space: Space) {
    this.write(() => this.db.query("UPDATE sessions SET space=? WHERE id=?").run(space === "laboratory" ? "laboratory" : null, id))
  }
  /**
   * A mark that is another one whenever anything was written to the database, by this program (total_changes) or by
   * another one (data_version: the commands agents run write from their own processes). What a pane reads from the
   * database once a second is read again only when the mark has moved. Asked for `others`, it stands through what
   * this program writes itself: for what this program holds in memory and only another one can have changed.
   */
  stamp(of: "all" | "others" = "all"): string {
    const r = this.db.query("SELECT total_changes() AS own, data_version AS others FROM pragma_data_version").get() as { own: number; others: number }
    return of === "others" ? String(r.others) : `${r.own}:${r.others}`
  }
  session(id: string): SessionRecord | undefined {
    const r = this.db.query("SELECT * FROM sessions WHERE id = ?").get(id)
    return r ? rowToSession(r) : undefined
  }
  sessions(limit = 200, offset = 0): SessionRecord[] {
    return (this.db.query("SELECT * FROM sessions ORDER BY updated_at DESC LIMIT ? OFFSET ?").all(limit, offset) as any[]).map(rowToSession)
  }
  /** Sessions stored as having a turn in progress. */
  running(): SessionRecord[] {
    return (this.db.query("SELECT * FROM sessions WHERE status IN ('working', 'waiting')").all() as any[]).map(rowToSession)
  }
  sessionByNative(provider: string, nativeId: string): SessionRecord | undefined {
    const r = this.db.query("SELECT * FROM sessions WHERE provider = ? AND native_id = ? ORDER BY updated_at DESC LIMIT 1").get(provider, nativeId)
    return r ? rowToSession(r) : undefined
  }
  deleteSession(id: string) {
    this.write(() => this.db.transaction(() => {
      for (const t of ["items", "events", "attention"]) this.db.query(`DELETE FROM ${t} WHERE session_id = ?`).run(id)
      this.db.query("DELETE FROM sessions WHERE id = ?").run(id)
    })())
  }

  // ── transcript items ────────────────────────────────────────────────────
  saveItems(sessionId: string, items: Array<{ seq: number; item: Item }>) {
    if (!items.length) return
    const q = this.db.query(`INSERT INTO items(session_id,id,seq,kind,source,ts,data) VALUES(?,?,?,?,?,?,?)
      ON CONFLICT(session_id,id) DO UPDATE SET data=excluded.data, kind=excluded.kind`)
    this.write(() => this.db.transaction(() => { for (const { seq, item } of items) q.run(sessionId, item.id, seq, item.kind, sourceOf(item), item.ts, encode(item)) })())
  }
  /** Rewrite items that are stored already, where they are. */
  updateItems(sessionId: string, items: Item[]) {
    if (!items.length) return
    const q = this.db.query("UPDATE items SET data = ?, kind = ? WHERE session_id = ? AND id = ?")
    this.write(() => this.db.transaction(() => { for (const item of items) q.run(encode(item), item.kind, sessionId, item.id) })())
  }
  /**
   * A conversation in the order it was written. Entries are numbered by the process that runs the turn; what
   * another Rogue Scientist process adds meanwhile takes the number of the entry it follows, and among entries with one
   * number the order they were stored in decides.
   */
  items(sessionId: string): Item[] {
    return this.itemEntries(sessionId).map(entry => entry.item)
  }
  itemEntries(sessionId: string): Array<{ seq: number; item: Item }> {
    const rows = this.db.query("SELECT seq, data FROM items WHERE session_id = ? ORDER BY seq, rowid").all(sessionId) as { seq: number; data: string }[]
    return rows.map(r => ({ seq: r.seq, item: JSON.parse(r.data) }))
  }
  itemCount(sessionId: string): number {
    return (this.db.query("SELECT COUNT(*) n FROM items WHERE session_id = ?").get(sessionId) as { n: number }).n
  }
  /** The position after the last stored item. */
  nextSeq(sessionId: string): number {
    return (this.db.query("SELECT COALESCE(MAX(seq), 0) + 1 n FROM items WHERE session_id = ?").get(sessionId) as { n: number }).n
  }
  /** The first items of a conversation, without reading the rest of it: where a research path was handed its task. */
  firstItems(sessionId: string, n: number): Item[] {
    return (this.db.query("SELECT data FROM items WHERE session_id = ? ORDER BY seq, rowid LIMIT ?").all(sessionId, n) as { data: string }[]).map(r => JSON.parse(r.data))
  }
  lastItems(sessionId: string, n: number): Item[] {
    return (this.db.query("SELECT data FROM items WHERE session_id = ? ORDER BY seq DESC, rowid DESC LIMIT ?").all(sessionId, n) as { data: string }[]).map(r => JSON.parse(r.data)).reverse()
  }

  // ── structured events (the execution log) ───────────────────────────────
  logEvent(e: { sessionId?: string; runId?: string; type: string; source: Source; summary: string; data?: unknown; ts?: number }) {
    this.write(() => this.db.query("INSERT INTO events(session_id,run_id,ts,type,source,summary,data) VALUES(?,?,?,?,?,?,?)")
      .run(e.sessionId ?? null, e.runId ?? null, e.ts ?? Date.now(), e.type, e.source, cut(e.summary, 500), e.data === undefined ? null : boundedJson(e.data)))
  }
  events(filter: { sessionId?: string; runId?: string; source?: Source; type?: string; search?: string; limit?: number; beforeId?: number } = {}): EventRow[] {
    const where: string[] = [], args: any[] = []
    if (filter.sessionId) { where.push("session_id = ?"); args.push(filter.sessionId) }
    if (filter.runId) { where.push("run_id = ?"); args.push(filter.runId) }
    if (filter.source) { where.push("source = ?"); args.push(filter.source) }
    if (filter.type) { where.push("type = ?"); args.push(filter.type) }
    if (filter.search) { where.push("(summary LIKE ? ESCAPE '\\' OR type LIKE ? ESCAPE '\\')"); args.push(containing(filter.search), containing(filter.search)) }
    if (filter.beforeId) { where.push("id < ?"); args.push(filter.beforeId) }
    const sql = `SELECT * FROM events ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY id DESC LIMIT ?`
    return (this.db.query(sql).all(...args, filter.limit ?? 300) as any[]).map(r => ({
      id: r.id, sessionId: r.session_id, runId: r.run_id, ts: r.ts, type: r.type, source: r.source, summary: r.summary, data: r.data ? safeParse(r.data) : undefined,
    }))
  }

  /** The words of every event of one kind in a conversation, the oldest first, and nothing else of them. */
  summaries(sessionId: string, type: string): string[] {
    return (this.db.query("SELECT summary FROM events WHERE session_id = ? AND type = ? ORDER BY id").all(sessionId, type) as { summary: string }[]).map(r => r.summary)
  }
  /**
   * Where turns began and ended, after the event `afterId`: a message to an agent begins a turn, and the turn ends
   * when it completes, is stopped, fails, reaches a limit or its process ends. Read for the time agents worked
   * (src/board/spent.ts), a few rows at each look once the first has read them all.
   */
  turnMarks(afterId = 0): Array<{ id: number; sessionId: string; ts: number; start: boolean }> {
    return (this.db.query("SELECT id, session_id, ts, type FROM events WHERE id > ? AND session_id IS NOT NULL AND type IN ('prompt','turn.completed','turn.cancelled','turn.error','turn.limit','process.closed') ORDER BY id").all(afterId) as any[])
      .map(r => ({ id: r.id, sessionId: r.session_id, ts: r.ts, start: r.type === "prompt" }))
  }

  // ── attention ───────────────────────────────────────────────────────────
  saveAttention(a: AttentionItem) {
    // an id asked again (an agent that numbers its requests from 1 after a restart) is the new request, not the old one reopened
    this.write(() => this.db.query(`INSERT INTO attention(id,session_id,kind,title,detail,created_at,state,resolution,request,owner) VALUES(?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET title=excluded.title, detail=excluded.detail, created_at=excluded.created_at, state=excluded.state,
      resolution=excluded.resolution, request=excluded.request, owner=excluded.owner`)
      .run(a.id, a.sessionId, a.kind, a.title, a.detail ?? null, a.createdAt, a.state, a.resolution ?? null, a.request ? encode(a.request) : null, a.owner ?? null))
  }
  /**
   * The entries of the Inbox: every one that is still open, and the newest `limit` of the rest. The limit used to
   * hold for all of them, so a restart brought back the newest 200 only, whatever their state: in a live run
   * (2026-12-12, 590 entries) the top row went from "1 needs you, 2 failed, 443 done" to "2 failed, 197 done", and
   * the one entry that waited for the person was open in the database and on no screen.
   */
  attention(limit = 200): AttentionItem[] {
    return (this.db.query("SELECT * FROM attention WHERE state = 'open' OR id IN (SELECT id FROM attention WHERE state != 'open' ORDER BY created_at DESC LIMIT ?) ORDER BY created_at DESC").all(limit) as any[]).map(r => ({
      id: r.id, sessionId: r.session_id, kind: r.kind, title: r.title, detail: r.detail ?? undefined, createdAt: r.created_at,
      state: r.state, resolution: r.resolution ?? undefined, request: r.request ? JSON.parse(r.request) : undefined, owner: r.owner ?? undefined,
    }))
  }

  // ── native session index (references only; the files stay where they are) ─
  nativeMtimes(provider: string): Map<string, number> {
    const m = new Map<string, number>()
    for (const r of this.db.query("SELECT path, file_mtime FROM native_sessions WHERE provider = ?").all(provider) as any[]) m.set(r.path, r.file_mtime)
    return m
  }
  saveNative(refs: Array<NativeSessionRef & { fileMtime: number }>) {
    if (!refs.length) return
    const q = this.db.query(`INSERT INTO native_sessions(provider,native_id,path,cwd,title,model,updated_at,created_at,size,resumable,reason,file_mtime)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(provider,native_id) DO UPDATE SET path=excluded.path, cwd=excluded.cwd, title=excluded.title,
      model=excluded.model, updated_at=excluded.updated_at, created_at=excluded.created_at, size=excluded.size, resumable=excluded.resumable,
      reason=excluded.reason, file_mtime=excluded.file_mtime`)
    this.write(() => this.db.transaction(() => {
      for (const r of refs) q.run(r.provider, r.nativeId, r.path, r.cwd, r.title, r.model ?? null, r.updatedAt, r.createdAt ?? null, r.sizeBytes, r.resumable ? 1 : 0, r.readOnlyReason ?? null, r.fileMtime)
    })())
  }
  removeNativePaths(provider: string, paths: string[]) {
    const q = this.db.query("DELETE FROM native_sessions WHERE provider = ? AND path = ?")
    this.write(() => this.db.transaction(() => { for (const p of paths) q.run(provider, p) })())
  }
  native(filter: { provider?: string; cwd?: string; search?: string; limit?: number; offset?: number } = {}): NativeSessionRef[] {
    const where: string[] = [], args: any[] = []
    if (filter.provider) { where.push("provider = ?"); args.push(filter.provider) }
    if (filter.cwd) { where.push("cwd = ?"); args.push(filter.cwd) }
    if (filter.search) for (const word of filter.search.toLowerCase().split(/\s+/).filter(Boolean)) {
      where.push("(lower(title) LIKE ? ESCAPE '\\' OR lower(cwd) LIKE ? ESCAPE '\\' OR provider LIKE ? ESCAPE '\\' OR lower(coalesce(model,'')) LIKE ? ESCAPE '\\')")
      const has = containing(word)
      args.push(has, has, has, has)
    }
    const sql = `SELECT * FROM native_sessions ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY updated_at DESC LIMIT ? OFFSET ?`
    return (this.db.query(sql).all(...args, filter.limit ?? 100, filter.offset ?? 0) as any[]).map(rowToNative)
  }
  nativeOne(provider: string, nativeId: string): NativeSessionRef | undefined {
    const r = this.db.query("SELECT * FROM native_sessions WHERE provider = ? AND native_id = ?").get(provider, nativeId)
    return r ? rowToNative(r) : undefined
  }
  nativeCounts(): Record<string, number> {
    const out: Record<string, number> = {}
    for (const r of this.db.query("SELECT provider, COUNT(*) n FROM native_sessions GROUP BY provider").all() as any[]) out[r.provider] = r.n
    return out
  }
  nativeProjects(limit = 50): Array<{ cwd: string; n: number; updatedAt: number }> {
    return this.db.query("SELECT cwd, COUNT(*) n, MAX(updated_at) updatedAt FROM native_sessions GROUP BY cwd ORDER BY updatedAt DESC LIMIT ?").all(limit) as any
  }

  // ── collaboration ───────────────────────────────────────────────────────
  saveRun(r: CollabRunRow) {
    this.write(() => this.db.query(`INSERT INTO collab_runs(id,workflow,input,status,started_at,ended_at,data) VALUES(?,?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET status=excluded.status, ended_at=excluded.ended_at, data=excluded.data`)
      .run(r.id, r.workflow, r.input, r.status, r.startedAt, r.endedAt, encode(r.data ?? null)))
  }
  runs(limit = 50): CollabRunRow[] {
    return (this.db.query("SELECT * FROM collab_runs ORDER BY started_at DESC LIMIT ?").all(limit) as any[]).map(r => ({
      id: r.id, workflow: r.workflow, input: r.input, status: r.status, startedAt: r.started_at, endedAt: r.ended_at, data: r.data ? JSON.parse(r.data) : null,
    }))
  }
  addCollabMessage(m: Omit<CollabMessageRow, "id">) {
    this.write(() => this.db.query("INSERT INTO collab_messages(run_id,ts,from_agent,to_agent,type,body,step) VALUES(?,?,?,?,?,?,?)").run(m.runId, m.ts, m.from, m.to, m.type, m.body, m.step))
  }
  collabMessages(runId: string): CollabMessageRow[] {
    return (this.db.query("SELECT * FROM collab_messages WHERE run_id = ? ORDER BY id").all(runId) as any[]).map(r => ({
      id: r.id, runId: r.run_id, ts: r.ts, from: r.from_agent, to: r.to_agent, type: r.type, body: r.body, step: r.step,
    }))
  }

  // ── prompt history ──────────────────────────────────────────────────────
  addPrompt(text: string, cwd: string) {
    const last = this.db.query("SELECT text FROM prompt_history ORDER BY id DESC LIMIT 1").get() as { text: string } | null
    if (last?.text === text) return
    this.write(() => this.db.query("INSERT INTO prompt_history(ts,cwd,text) VALUES(?,?,?)").run(Date.now(), cwd, text))
  }
  prompts(limit = 200): string[] {
    return (this.db.query("SELECT text FROM prompt_history ORDER BY id DESC LIMIT ?").all(limit) as { text: string }[]).map(r => r.text)
  }
}
