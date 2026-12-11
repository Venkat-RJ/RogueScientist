/**
 * For the command line tests: the real launcher (bin/roguescientist) in a throwaway home with the scripted agents,
 * as a plain child process or inside a pseudo-terminal. Nothing here can reach a real agent or a real home.
 */
import { Database } from "bun:sqlite"
import { Terminal } from "@xterm/headless"
import { existsSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { buildFixtureHome } from "./fixture-home"

export const root = join(import.meta.dir, "..")
export const launcher = join(root, "bin/roguescientist")
export const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
export const until = async (fn: () => boolean, ms = 8000) => {
  const end = Date.now() + ms
  while (Date.now() < end) { if (fn()) return true; await sleep(20) }
  return fn()
}

export interface Fixture { home: string; cwd: string; projects: Record<string, string>; env: Record<string, string> }
/**
 * A throwaway home with sample projects and histories. The environment is built from nothing, so no setting of
 * the developer's own shell (ROGUESCIENTIST_SANDBOX, a time zone, a real agent on a config path) leaks into a test.
 */
export function fixture(config?: string): Fixture {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "roguescientist-cli-")))
  const { projects } = buildFixtureHome(home)
  if (config !== undefined) { mkdirSync(join(home, ".roguescientist"), { recursive: true }); writeFileSync(join(home, ".roguescientist/config.yaml"), config) }
  return { home, projects, cwd: projects.webshop!, env: { PATH: process.env.PATH ?? "", HOME: home, ROGUESCIENTIST_HOME: join(home, ".roguescientist"), ROGUESCIENTIST_SIM_STANDINS: "1", ROGUESCIENTIST_SIM_SPEED: "50", TERM: "xterm-256color", COLORTERM: "truecolor" } }
}

const started: Array<{ exitCode: number | null; kill(signal?: number | NodeJS.Signals): void }> = []
/** Ends whatever a test left running. Only processes started here, by their own handle. */
export function stopAll() { for (const p of started.splice(0)) if (p.exitCode === null) { try { p.kill("SIGKILL") } catch { /* gone */ } } }

export interface Run { stdout: string; stderr: string; code: number }
/** `via` is run in place of bin/roguescientist: a link to it, or a shell that starts it in a particular way. `stdin` is piped in and closed. */
export interface How { stdin?: string; env?: Record<string, string>; cwd?: string; via?: string }
/** Start the launcher without a terminal. Without `stdin` there is no input at all. */
export function spawn(fx: Fixture, args: string[], opts: How = {}) {
  const proc = Bun.spawn([opts.via ?? launcher, ...args], { cwd: opts.cwd ?? fx.cwd, env: { ...fx.env, ...opts.env }, stdin: opts.stdin === undefined ? "ignore" : "pipe", stdout: "pipe", stderr: "pipe" })
  started.push(proc)
  if (opts.stdin !== undefined) { const input = proc.stdin as unknown as { write(s: string): void; end(): void }; input.write(opts.stdin); input.end() }
  const done: Promise<Run> = Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]).then(([stdout, stderr, code]) => ({ stdout, stderr, code }))
  return { proc, done }
}
export const roguescientist = (fx: Fixture, args: string[], opts: How = {}): Promise<Run> => spawn(fx, args, opts).done

/** Start the launcher inside a pseudo-terminal, the way a person runs it, and read what it shows. */
export function terminal(fx: Fixture, args: string[] = [], opts: { env?: Record<string, string>; cwd?: string } = {}) {
  const cols = 110, rows = 32
  const term = new Terminal({ cols, rows, allowProposedApi: true, scrollback: 0 })
  const decoder = new TextDecoder()
  let exited = false, streamEnded = false, raw = ""
  const proc = Bun.spawn([launcher, ...args], {
    cwd: opts.cwd ?? fx.cwd, env: { ...fx.env, TERM_PROGRAM: "ghostty", ...opts.env },
    terminal: { cols, rows, data(_t: unknown, data: Uint8Array) { raw += decoder.decode(data, { stream: true }); term.write(data) }, exit() { streamEnded = true } },
    onExit() { exited = true },
  } as any)
  started.push(proc)
  const pty = (proc as any).terminal as { write(d: string): void; close(): void }
  term.onData(d => { if (!exited) pty.write(d) }) // answers the capability queries the interface sends
  const screen = () => { const b = term.buffer.active; const lines: string[] = []; for (let y = 0; y < rows; y++) lines.push(b.getLine(y)?.translateToString(true, 0, cols) ?? ""); return lines.join("\n") }
  return {
    proc, screen,
    /** Everything written to the terminal so far, escape sequences included. */
    raw: () => raw,
    write: (keys: string) => pty.write(keys),
    async type(text: string) { for (const ch of text) { pty.write(ch); await sleep(4) } },
    /** True once the text is on the screen. For the interface: what it has drawn is what counts. */
    shows: (text: string, ms = 15000) => until(() => screen().includes(text), ms),
    /** True once the text has been written to the terminal, wherever on it. For plain commands, whose lines wrap and scroll. */
    wrote: (text: string, ms = 15000) => until(() => raw.includes(text), ms),
    /**
     * How the process ended: its exit status, or the name of the signal that killed it. Undefined when it is still
     * running after `ms`. Everything it wrote has arrived by the time this returns.
     */
    async exit(ms = 8000): Promise<number | NodeJS.Signals | undefined> {
      if (!(await until(() => exited, ms))) return undefined
      await until(() => streamEnded, 2000) // the terminal's stream ends after the last of the output
      return proc.exitCode ?? proc.signalCode ?? undefined
    },
    close() { streamEnded = true; try { pty.close() } catch { /* already closed */ } },
  }
}

export interface Stored { sessions: Array<{ id: string; title: string; provider: string; model: string | null; cwd: string; status: string }>; notices: string[]; tools: string[]; layout: unknown }
/** What a home's database holds, read on a connection of its own. Empty when nothing was ever stored. */
export function stored(fx: Fixture): Stored {
  const path = join(fx.env.ROGUESCIENTIST_HOME!, "roguescientist.db")
  if (!existsSync(path)) return { sessions: [], notices: [], tools: [], layout: undefined }
  const db = new Database(path, { readonly: true })
  try {
    const items = (kind: string) => (db.query("SELECT data FROM items WHERE kind = ? ORDER BY rowid").all(kind) as Array<{ data: string }>).map(r => JSON.parse(r.data))
    const layout = db.query("SELECT value FROM kv WHERE key = 'workspace'").get() as { value: string } | null
    return {
      sessions: db.query("SELECT id, title, provider, model, cwd, status FROM sessions ORDER BY created_at").all() as any,
      notices: items("notice").map(i => i.text), tools: items("tool").map(i => i.status), layout: layout ? JSON.parse(layout.value) : undefined,
    }
  } finally { db.close() }
}
/** True once a turn is under way in that home. For use while Rogue Scientist is running: a database still being set up counts as not yet. */
export const turnRunning = (fx: Fixture) => { try { return stored(fx).sessions.some(s => s.status === "working" || s.status === "waiting") } catch { return false } }
