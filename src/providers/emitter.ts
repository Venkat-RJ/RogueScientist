import { statSync } from "node:fs"
import { join } from "node:path"
import pkg from "../../package.json"
import type { AgentEvent } from "../core/types"

/** How Rogue Scientist names itself to the agents it starts. The version is the one in package.json, read here and nowhere else in the adapters. */
export const CLIENT_INFO: { name: string; title: string; version: string } = { name: "roguescientist", title: "Rogue Scientist", version: pkg.version }

/** Minimal typed fan-out used by every adapter. A throwing listener never breaks the adapter. */
export class Emitter {
  private listeners = new Set<(e: AgentEvent) => void>()
  subscribe = (listener: (e: AgentEvent) => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }
  emit(event: AgentEvent) {
    for (const l of [...this.listeners]) {
      try { l(event) } catch (err) { console.error("listener failed", err) }
    }
  }
}

// What an agent program prints is JSON that it, or a model, wrote: any field can be missing or of another type.
// These take a field only if it is what it has to be, so that nothing else is passed on as if it were.
export const str = (v: unknown): string | undefined => (typeof v === "string" && v ? v : undefined)
export const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined)
export const obj = (v: unknown): Record<string, any> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, any>) : {})
export const list = (v: unknown): any[] => (Array.isArray(v) ? v : [])
/** Any JSON value as text. String() is not safe for this: it throws on a mapping whose "toString" is not a function. */
export const asText = (v: unknown): string => {
  if (typeof v === "string") return v
  if (v == null) return ""
  try { return typeof v === "object" ? JSON.stringify(v) : String(v) } catch { return "" }
}

/**
 * A message that could not be used is left out and said so, once per kind of message: `seen` holds the kinds already
 * reported. `unlogged` is the line itself when it was not put into the execution log yet (streamed pieces are not).
 */
/**
 * A command on one line, for the title of its row. Where the command had a line break the title has a mark:
 * two commands that run one after the other must not read as one command with odd arguments.
 */
export const commandLine = (command: unknown, n = 120): string => {
  const lines = asText(command).trim().split(/\s*\n\s*/).filter(Boolean).map(l => l.replace(/\s+/g, " "))
  // a line that ends in a backslash goes on in the next one: that is one command, and no break is marked
  const t = lines.reduce((all, line, i) => all + (i === 0 ? "" : lines[i - 1]!.endsWith("\\") ? " " : " ↵ ") + line, "")
  return t.length > n ? t.slice(0, n - 1) + "…" : t
}

export function reportUnread(em: Emitter, seen: Set<string>, agent: string, kind: string, unlogged?: string) {
  if (unlogged !== undefined) em.emit({ type: "raw", direction: "in", data: unlogged })
  if (seen.has(kind)) return
  seen.add(kind)
  em.emit({ type: "notice", level: "warn", text: `Rogue Scientist could not read a message from ${agent} (${kind}) and left it out. The line is in the execution log. If more of this kind cannot be read, they are left out without another notice.` })
}

/** Environment for child agent processes: never leak Rogue Scientist's (or a parent agent's) session variables into them. */
/** The directory of this Rogue Scientist's own launcher. */
export const OWN_BIN = join(import.meta.dir, "../../bin")

/**
 * A search path on which "roguescientist" is this Rogue Scientist. An agent types the name and not a full path, and what it reaches
 * was whatever stood first on the person's own path: with Rogue Scientist run from another copy of the code (a trial's
 * snapshot, a test) that was a different Rogue Scientist, and in one run every such command hung for two minutes while the
 * ones written with the full path worked (2026-12-08).
 */
export function ownFirst(path: string | undefined): string {
  return [OWN_BIN, ...(path ?? "").split(":").filter(part => part && part !== OWN_BIN)].join(":")
}

export function childEnv(extra: Record<string, string> = {}): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) {
    if (v === undefined) continue
    // Session variables of a parent Claude Code must not reach a child; what decides where the child signs in must:
    // its token, the backend it talks to and the client certificate it presents. The parent's variables are not a
    // fixed list (they change between versions of Claude Code), so the ones to keep are named, not the ones to drop.
    if (/^CLAUDE(CODE$|_CODE_|_PID$|_EFFORT$)/.test(k) && !/^CLAUDE_CODE_(OAUTH_TOKEN|USE_\w+|SKIP_\w+_AUTH|CLIENT_(CERT|KEY|KEY_PASSPHRASE))$/.test(k)) continue
    env[k] = v
  }
  env.PATH = ownFirst(env.PATH)
  return { ...env, ...extra }
}

/** Environment for commands a model runs through Rogue Scientist's own tools: the same, minus anything that looks like a credential. */
export function toolEnv(): Record<string, string> {
  const env = childEnv()
  for (const k of Object.keys(env)) if (/(API_?KEY|AUTH_TOKEN|OAUTH_TOKEN|ACCESS_TOKEN|SECRET|PASSWORD|PASSWD|PASSPHRASE|CLIENT_KEY|CREDENTIALS)/i.test(k)) delete env[k]
  return env
}

/** Split a byte stream into lines, tolerating chunks that end mid-line. */
export async function readLines(stream: ReadableStream<Uint8Array> | null | undefined, onLine: (line: string) => void) {
  if (!stream) return
  // A handler that throws must not end the reading: every later line of the program would be lost with it.
  const handle = (line: string) => { try { onLine(line) } catch (err) { console.error("line handler failed", err) } }
  const decoder = new TextDecoder()
  let buffer = ""
  for await (const chunk of stream as any as AsyncIterable<Uint8Array>) {
    buffer += decoder.decode(chunk, { stream: true })
    let nl: number
    while ((nl = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, nl)
      buffer = buffer.slice(nl + 1)
      if (line.trim()) handle(line)
    }
  }
  if (buffer.trim()) handle(buffer)
}

/** What stands in the execution log for a value that is kept out of it. */
export const REMOVED = "[removed]"
/**
 * The settings of MCP servers as the execution log may keep them. An MCP server is given its keys through its
 * environment, so every value there is left out: the log says which names were set, not what they hold.
 */
export function withoutEnvValues<T extends { env?: Record<string, string> }>(servers: Record<string, T>): Record<string, T> {
  return Object.fromEntries(Object.entries(servers).map(([name, m]) => [name, m.env ? { ...m, env: Object.fromEntries(Object.keys(m.env).map(k => [k, REMOVED])) } : m]))
}

/**
 * End a child program and wait until it is gone: close its input, ask it to stop a moment later, and stop it
 * outright if it is still there some seconds after that. A program that ignores the request cannot keep a caller
 * waiting for ever. The request is made early so that it is always made before Rogue Scientist itself exits.
 */
export async function endChild(proc: Child, askAfterMs = 300, forceAfterMs = 3000) {
  try { (proc.stdin as any)?.end?.() } catch { /* already closed */ }
  const signal = (name?: NodeJS.Signals) => { try { proc.kill(name) } catch { /* already gone */ } }
  const ask = setTimeout(() => signal(), askAfterMs)
  const force = setTimeout(() => signal("SIGKILL"), askAfterMs + forceAfterMs)
  ending.add(proc)
  try { await proc.exited } finally { clearTimeout(ask); clearTimeout(force); ending.delete(proc) }
}
type Child = { stdin?: unknown; exited: Promise<number>; kill(signal?: number | NodeJS.Signals): void }
/** Children that were asked to stop and have not gone yet. */
const ending = new Set<Child>()
/**
 * For the moment Rogue Scientist itself leaves. The timer that would stop a child outright goes with Rogue Scientist, so a child
 * that ignores the request to stop would stay behind for good, with nobody watching what it does. Each one still
 * there gets a little longer to finish on its own and is then stopped outright. Resolves with how many had to be.
 */
export async function endStragglers(graceMs = 800): Promise<number> {
  if (!ending.size) return 0
  let timer: ReturnType<typeof setTimeout> | undefined
  await Promise.race([Promise.all([...ending].map(p => p.exited.catch(() => {}))), new Promise(resolve => { timer = setTimeout(resolve, graceMs) })])
  clearTimeout(timer)
  await Promise.resolve() // those that have just left take themselves off the list first
  const left = [...ending]
  for (const proc of left) { try { proc.kill("SIGKILL") } catch { /* already gone */ } }
  return left.length
}

/**
 * Starting a program in a directory that is not there fails with "no such file", which reads as if the program
 * itself were missing. Checked before the start, so that the error names what is really gone.
 */
export function requireCwd(cwd: string) {
  let directory: boolean
  try { directory = statSync(cwd).isDirectory() }
  catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    if (code !== "ENOENT" && code !== "ENOTDIR") return // not known to be missing: the start itself will say what is wrong
    throw new Error(`The working directory ${cwd} does not exist. Create it again, or start a session in a directory that exists.`)
  }
  if (!directory) throw new Error(`The working directory ${cwd} is a file, not a directory. Start a session in a directory.`)
}

export async function which(command: string): Promise<string | undefined> {
  if (command.includes("/")) return (await Bun.file(command).exists()) ? command : undefined
  return Bun.which(command) ?? undefined
}

/** Run a short command and capture stdout; never throws. */
export async function capture(cmd: string[], timeoutMs = 5000, opts: { rawOutput?: boolean; exitCodes?: number[] } = {}): Promise<{ ok: boolean; out: string; err: string }> {
  try {
    const p = Bun.spawn(cmd, { stdout: "pipe", stderr: "pipe", stdin: "ignore", env: childEnv() })
    const timer = setTimeout(() => p.kill(), timeoutMs)
    const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited])
    clearTimeout(timer)
    return { ok: (opts.exitCodes ?? [0]).includes(code), out: opts.rawOutput ? out : out.trim(), err: err.trim() }
  } catch (e) {
    return { ok: false, out: "", err: (e as Error).message }
  }
}
