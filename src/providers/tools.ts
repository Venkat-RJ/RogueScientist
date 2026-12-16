/**
 * The small tool set Rogue Scientist gives to models it runs directly. Reads are free;
 * anything that writes or executes goes through a permission request first.
 * Every path is confined to the session's working directory. The two tools of the web
 * (a search, a page) are reads: they change nothing but the project's record of prior work.
 */
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, realpathSync, statSync, writeFileSync } from "node:fs"
import { dirname, isAbsolute, join, relative, resolve } from "node:path"
import type { ToolKind } from "../core/types"
import { toolEnv } from "../core/process"
import { fenceSaid, sandboxed } from "../core/sandbox"
import { askNote, askPage, askSearch, PAGE_AT_ONCE } from "../prior/asked"

export interface ToolSpec {
  name: string
  kind: ToolKind
  description: string
  parameters: Record<string, unknown>
  /** Needs the user's approval before running. */
  gated: boolean
  title(args: any): string
  /** A diff to show before/after an edit. */
  preview?(args: any, cwd: string): string | undefined
  run(args: any, cwd: string, signal: AbortSignal, sessionId?: string): Promise<{ output: string; ok: boolean; exitCode?: number }>
}

/**
 * Where a path really leads once every symbolic link on the way is followed, also a link whose target does not
 * exist yet. realpath stops at such a link, but a write through it creates the file wherever the link points.
 */
function followLinks(path: string, asGiven: string): string {
  const todo = path.split("/").filter(Boolean)
  let at = "/"
  for (let hops = 0; todo.length;) {
    const name = todo.shift()!
    if (name === ".") continue
    if (name === "..") { at = dirname(at); continue }
    const next = join(at, name)
    let target: string | undefined
    try { if (lstatSync(next).isSymbolicLink()) target = readlinkSync(next) }
    catch (err) {
      // nothing is there (or its parent is a file): it is new, and nothing new can be a link. Any other failure
      // means the path cannot be checked, and a path that cannot be checked is refused.
      const code = (err as NodeJS.ErrnoException).code
      if (code !== "ENOENT" && code !== "ENOTDIR") throw err
    }
    if (target === undefined) { at = next; continue }
    if (++hops > 40) throw new Error(`${asGiven} goes through too many symbolic links`)
    if (isAbsolute(target)) at = "/"
    todo.unshift(...target.split("/").filter(Boolean))
  }
  return at
}
const present = (path: string) => { try { lstatSync(path); return true } catch { return false } }
const within = (root: string, path: string) => { const rel = relative(root, path); return !(rel === ".." || rel.startsWith("../") || isAbsolute(rel)) }

/** The real location of `path` if it is in the working directory; throws if it is not, or if that cannot be told. */
export function inside(cwd: string, path: unknown): string {
  if (typeof path !== "string" || !path) throw new Error("A path is required")
  const root = realpathSync(cwd)
  // ".." is taken as written first ("a/../b" is "b" whatever "a" is), then every link is followed
  const asWritten = isAbsolute(path) ? resolve(path) : resolve(root, path)
  const full = followLinks(asWritten, path)
  // the part that exists is spelled the way the file system spells it (letter case on macOS); the rest is new
  let probe = full
  while (!present(probe) && dirname(probe) !== probe) probe = dirname(probe)
  const real = join(realpathSync(probe), relative(probe, full))
  if (!within(root, real)) throw new Error(within(root, asWritten) ? `${path} goes through a link that leads outside the working directory` : `${path} is outside the working directory`)
  return real
}
const str = (description: string) => ({ type: "string", description })
const obj = (properties: Record<string, unknown>, required: string[]) => ({ type: "object", properties, required, additionalProperties: false })
const MAX_FILE_BYTES = 10 * 1024 * 1024
/** Keep both the beginning and end of long outputs so final scores, tracebacks, stderr, and sandbox notices survive. */
const cap = (s: string, n = 30_000) => {
  if (s.length <= n) return s
  const head = Math.floor(n * 0.3), tail = n - head
  return `${s.slice(0, head)}\n… ${s.length - n} more characters omitted …\n${s.slice(-tail)}`
}
function killGroup(pid: number | undefined, signal: NodeJS.Signals) {
  if (!pid || pid < 2) return
  try { process.kill(-pid, signal) } catch { try { process.kill(pid, signal) } catch { /* already gone */ } }
}
function readSmallText(full: string, display: string): string {
  const st = statSync(full)
  if (st.size > MAX_FILE_BYTES) throw new Error(`${display} is ${(st.size / (1024 * 1024)).toFixed(1)} MB, larger than the ${MAX_FILE_BYTES / (1024 * 1024)} MB limit for direct file reading. Use run_command (head, tail, sed, or python) to inspect slices.`)
  return readFileSync(full, "utf8")
}

function editDiff(path: string, before: string, after: string): string {
  const a = before.split("\n"), b = after.split("\n")
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start++
  let endA = a.length, endB = b.length
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA--; endB-- }
  const ctx = 2, from = Math.max(0, start - ctx)
  const lines = [...a.slice(from, start).map(l => " " + l), ...a.slice(start, endA).map(l => "-" + l), ...b.slice(start, endB).map(l => "+" + l), ...a.slice(endA, endA + ctx).map(l => " " + l)]
  return `--- a/${path}\n+++ b/${path}\n@@ -${from + 1},${endA - from + Math.min(ctx, a.length - endA)} +${from + 1},${endB - from + Math.min(ctx, a.length - endA)} @@\n${lines.join("\n")}\n`
}

export const TOOLS: ToolSpec[] = [
  {
    name: "read_file", kind: "read", gated: false,
    description: "Read a text file from the working directory. Returns up to 400 lines starting at `offset` (1-based).",
    parameters: obj({ path: str("File path relative to the working directory"), offset: { type: "integer" }, limit: { type: "integer" } }, ["path"]),
    title: a => `Read ${a?.path ?? ""}`,
    async run(a, cwd) {
      const full = inside(cwd, a.path)
      const lines = readSmallText(full, String(a.path)).split("\n")
      const offset = Math.max(1, Number(a.offset) || 1), limit = Math.max(1, Math.min(2000, Number(a.limit) || 400))
      const slice = lines.slice(offset - 1, offset - 1 + limit)
      return { ok: true, output: cap(slice.join("\n")) + (offset - 1 + limit < lines.length ? `\n… ${lines.length - (offset - 1 + limit)} more lines` : "") }
    },
  },
  {
    name: "list_dir", kind: "search", gated: false,
    description: "List the entries of a directory in the working directory.",
    parameters: obj({ path: str("Directory path, default '.'") }, []),
    title: a => `List ${a?.path ?? "."}`,
    async run(a, cwd) {
      const dir = inside(cwd, a.path || ".")
      const entries = readdirSync(dir, { withFileTypes: true }).filter(e => e.name !== ".git" && e.name !== "node_modules").slice(0, 500)
      return { ok: true, output: entries.map(e => (e.isDirectory() ? e.name + "/" : e.name)).sort().join("\n") || "(empty)" }
    },
  },
  {
    name: "search", kind: "search", gated: false,
    description: "Search file contents under the working directory for a regular expression. Returns matching lines as path:line:text.",
    parameters: obj({ pattern: str("Regular expression"), path: str("Subdirectory to search, default '.'") }, ["pattern"]),
    title: a => `Search ${a?.pattern ?? ""}`,
    async run(a, cwd, signal) {
      const dir = inside(cwd, a.path || ".")
      const rg = Bun.which("rg")
      const cmd = rg ? [rg, "-n", "--no-heading", "--max-count", "50", "--max-columns", "300", "-e", String(a.pattern), "."] : ["grep", "-rnE", "--exclude-dir=.git", "--exclude-dir=node_modules", "-e", String(a.pattern), "."]
      const p = Bun.spawn(sandboxed(cmd, [cwd]), { cwd: dir, stdout: "pipe", stderr: "ignore", env: toolEnv(), detached: true })
      let timedOut = false
      let force: ReturnType<typeof setTimeout> | undefined
      const stop = () => { killGroup(p.pid, "SIGTERM"); force ??= setTimeout(() => killGroup(p.pid, "SIGKILL"), 2000) }
      const timer = setTimeout(() => { timedOut = true; stop() }, 30_000)
      signal.addEventListener("abort", stop, { once: true })
      try {
        const out = await new Response(p.stdout).text()
        await p.exited
        signal.throwIfAborted()
        const trimmed = cap(out.split("\n").slice(0, 200).join("\n"))
        if (timedOut) return { ok: false, output: [trimmed, "Search timed out after 30 seconds."].filter(Boolean).join("\n") }
        return { ok: true, output: trimmed || "No matches" }
      } finally {
        clearTimeout(timer)
        if (force) clearTimeout(force)
        signal.removeEventListener("abort", stop)
      }
    },
  },
  // The web, for every agent whatever its own service can do. Both are kept in the project's record of prior work
  // at the moment they come back and answered from it where it holds them already (prior/asked.ts).
  {
    name: "web_search", kind: "fetch", gated: false,
    description: "Search the web. Returns the results as titles and addresses, and what the search service wrote of them. Every search is kept in the project's record of prior work, where every agent of the project reads it: words searched before are answered from that record with the time they were searched, unless `again` is true.",
    parameters: obj({ query: str("The words to search for"), again: { type: "boolean", description: "Search anew, also when these words were searched before in this project" } }, ["query"]),
    title: a => `Search the web: ${String(a?.query ?? "").replace(/\s+/g, " ").slice(0, 100)}`,
    run: (a, cwd, signal, sessionId) => askSearch(cwd, a, signal, sessionId),
  },
  {
    name: "open_page", kind: "fetch", gated: false,
    description: `Open an address of the web (http or https) and read it as text. Returns up to ${PAGE_AT_ONCE.toLocaleString("en-US")} characters starting at \`offset\` (1-based). The whole page is kept as a file in the project's record of prior work, with the page's links at its end, and a page read before is given from that file unless \`again\` is true. What is no text (a PDF) is kept as it came and its path is returned.`,
    parameters: obj({ url: str("The address, beginning with https:// or http://"), offset: { type: "integer", description: "The first character to return, default 1" }, again: { type: "boolean", description: "Fetch the page anew, also when it was read before in this project" } }, ["url"]),
    title: a => `Open ${String(a?.url ?? "").slice(0, 110)}`,
    run: (a, cwd, signal, sessionId) => askPage(cwd, a, signal, sessionId),
  },
  {
    name: "note_source", kind: "fetch", gated: false,
    description: "Write into the project's record of prior work what a source of the web holds, once you have read it: what it is, who wrote it and when, the line of work it belongs to, what it adds, how it stands to other works, and the best it claims. A search keeps addresses and a page keeps text; this keeps what you read there, so that every other agent of the project, the one that leads and the person have it without reading the page again. A later note of the same address adds to the earlier one: what it leaves out stays as it was.",
    parameters: obj({
      url: str("The address of the source"),
      title: str("Its title"),
      authors: str("Who wrote it, by family name as a survey cites a work: Trump; Gensane and Ryckelynck; Berthold and others. A group or a project by its own name"),
      year: { type: "integer", description: "The year it was published" },
      what: str("What it is, in a word or two: paper, code, notebook, discussion, table of results, documentation"),
      line: str("The line of work it belongs to, in a few words (an approach or a question several works share). Use the same words for every work of one line: the answer to a note lists the lines the record has"),
      does: str("What it adds, in a sentence or two: what it showed or built that was not there before"),
      relates: str("How it stands to other works: what it builds on, improves, contradicts, or what replaced it"),
      claim: str("The best result it claims, in words: the number, on what, by whom, when. Leave out where it claims none"),
      score: { type: "number", description: "That result as a number, only where it is on the measure of this work and can be set beside the work's own scores" },
      replayed: str("Only where it was run here: what came of it, with the number reached"),
    }, ["url"]),
    title: a => `Note ${String(a?.title ?? a?.url ?? "").replace(/\s+/g, " ").slice(0, 110)}`,
    run: (a, cwd, signal, sessionId) => askNote(cwd, a, signal, sessionId),
  },
  {
    name: "write_file", kind: "edit", gated: true,
    description: "Create or overwrite a text file in the working directory.",
    parameters: obj({ path: str("File path"), content: str("Full file content") }, ["path", "content"]),
    title: a => `Write ${a?.path ?? ""}`,
    preview(a, cwd) {
      try { const full = inside(cwd, a.path); return editDiff(String(a.path), existsSync(full) ? readSmallText(full, String(a.path)) : "", String(a.content ?? "")) } catch { return undefined }
    },
    async run(a, cwd) {
      const full = inside(cwd, a.path)
      mkdirSync(dirname(full), { recursive: true })
      writeFileSync(full, String(a.content ?? ""))
      return { ok: true, output: `Wrote ${String(a.content ?? "").length} characters to ${a.path}` }
    },
  },
  {
    name: "edit_file", kind: "edit", gated: true,
    description: "Replace one exact occurrence of `old_text` with `new_text` in a file. `old_text` must match exactly once.",
    parameters: obj({ path: str("File path"), old_text: str("Exact text to replace"), new_text: str("Replacement") }, ["path", "old_text", "new_text"]),
    title: a => `Edit ${a?.path ?? ""}`,
    preview(a, cwd) {
      try {
        if (typeof a.old_text !== "string" || !a.old_text) return undefined
        const before = readSmallText(inside(cwd, a.path), String(a.path))
        return editDiff(String(a.path), before, before.replace(a.old_text, () => String(a.new_text ?? "")))
      } catch { return undefined }
    },
    async run(a, cwd) {
      const full = inside(cwd, a.path)
      if (typeof a.old_text !== "string" || !a.old_text) return { ok: false, output: "old_text must be a non-empty string" }
      const before = readSmallText(full, String(a.path))
      const count = before.split(a.old_text).length - 1
      if (count !== 1) return { ok: false, output: count === 0 ? "old_text was not found in the file" : `old_text matches ${count} times; include more context so it matches once` }
      writeFileSync(full, before.replace(a.old_text, () => String(a.new_text ?? "")))
      return { ok: true, output: `Edited ${a.path}` }
    },
  },
  {
    name: "run_command", kind: "exec", gated: true,
    description: "Run a shell command in the working directory and return its combined output. Times out after 120 seconds.",
    parameters: obj({ command: str("Shell command") }, ["command"]),
    title: a => String(a?.command ?? "Run command").replace(/\s+/g, " ").slice(0, 120),
    async run(a, cwd, signal, sessionId) {
      const env = toolEnv()
      if (sessionId) env.ROGUESCIENTIST_SESSION_ID = sessionId
      // inside the fence of core/sandbox.ts: writes in the project, Rogue Scientist's home, the temporary folders and the caches
      const p = Bun.spawn(sandboxed(["/bin/sh", "-c", String(a.command)], [cwd]), { cwd, stdout: "pipe", stderr: "pipe", stdin: "ignore", env, detached: true })
      let timedOut = false
      let force: ReturnType<typeof setTimeout> | undefined
      const stop = () => { killGroup(p.pid, "SIGTERM"); force ??= setTimeout(() => killGroup(p.pid, "SIGKILL"), 2000) }
      const timer = setTimeout(() => { timedOut = true; stop() }, 120_000)
      signal.addEventListener("abort", stop, { once: true })
      // A command can leave a background child holding the pipes open (`server &`). Read until the shell
      // itself exits, allow a moment for the last output, then stop: the tool must always return.
      const drain = (stream: ReadableStream<Uint8Array>) => {
        const reader = stream.getReader(), dec = new TextDecoder()
        let text = ""
        const done = (async () => { try { for (;;) { const r = await reader.read(); if (r.done) break; if (text.length < 1_000_000) text += dec.decode(r.value, { stream: true }) } } catch { /* cancelled */ } })()
        return { done, stop: () => reader.cancel().catch(() => {}), text: () => text }
      }
      const so = drain(p.stdout as ReadableStream<Uint8Array>), se = drain(p.stderr as ReadableStream<Uint8Array>)
      try {
        const code = await p.exited
        await Promise.race([Promise.all([so.done, se.done]), new Promise(r => setTimeout(r, 300))])
        void so.stop(); void se.stop()
        signal.throwIfAborted()
        const out = so.text(), err = se.text()
        const fence = code === 0 ? undefined : fenceSaid(err || out, cwd)
        const note = timedOut ? "Command timed out after 120 seconds." : undefined
        return { ok: !timedOut && code === 0, exitCode: code, output: cap([out, err, note, fence].filter(Boolean).join("\n")) || "(no output)" }
      } finally {
        clearTimeout(timer)
        if (force) clearTimeout(force)
        signal.removeEventListener("abort", stop)
        void so.stop(); void se.stop()
      }
    },
  },
]
export const isDir = (p: string) => { try { return statSync(p).isDirectory() } catch { return false } }
