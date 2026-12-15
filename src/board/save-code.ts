/**
 * The code that made a best score, saved beside it: what git says changed, or else the code files written since the
 * work began, within a budget of files and bytes.
 */
import { constants } from "node:fs"
import { lstat, mkdir, open, readdir, realpath, writeFile } from "node:fs/promises"
import { basename, dirname, extname, isAbsolute, join, normalize, relative, sep } from "node:path"
import { rogueScientistHome } from "../store/paths"
import { CODE_LIMITS, digest, type CodeSaved } from "./provenance"

// ── saving the code ─────────────────────────────────────────────────────
const CODE = new Set("py pyi ipynb ts tsx js jsx mjs cjs sh bash zsh fish toml yaml yml json jsonc cfg ini conf r jl go rs c cc cpp cxx h hpp cu cuh java kt scala rb lua swift m sql mk cmake proto hs ml ex exs zig nim php pl".split(" "))
const CODE_NAMES = /^(makefile|dockerfile|justfile|procfile|pipfile|gemfile|cmakelists\.txt|requirements[\w.-]*\.txt)$/i
/** Whether a file looks like code, or a setting a program reads, by its name. */
export const isCode = (path: string) => { const name = basename(path); return CODE.has(extname(name).slice(1).toLowerCase()) || CODE_NAMES.test(name) }
/** Whether a file that counts as code is one a program reads or writes (a setting, or as often a result) and not a program. */
const DATA = new Set("json jsonc yaml yml toml cfg ini conf".split(" "))
export const isData = (path: string) => DATA.has(extname(basename(path)).slice(1).toLowerCase())
/** Folders that hold what a program made or fetched, not what was written: not searched. */
const SKIP = new Set(["node_modules", "__pycache__", "venv", "env", "dist", "build", "target", "wandb", "mlruns", "lightning_logs", "site-packages"])
/**
 * Git, kept from changing anything and from running anything the directory's own settings name. `--no-optional-locks`
 * keeps `git status` from writing the index. A repository's settings can name programs that git starts by itself
 * (a file system monitor, a filter for files of some kind, a program that draws diffs): an agent can write those
 * settings, and git runs here outside whatever box the agent works in, so each is turned off for these commands.
 */
async function git(cwd: string, args: string[], off: string[] = [], most = 4 * 1024 * 1024): Promise<{ code: number; out: string; cut: boolean; err: string }> {
  // none of the GIT_ settings of the environment Rogue Scientist was started from: one could point git at another repository or a diff program
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")))
  const proc = Bun.spawn(["git", "-c", "core.fsmonitor=false", "-c", "core.untrackedCache=false", "-c", "status.submoduleSummary=false", ...off, "--no-optional-locks", "--no-pager", ...args], {
    cwd, stdin: "ignore", stdout: "pipe", stderr: "pipe",
    env: { ...env, GIT_OPTIONAL_LOCKS: "0", GIT_TERMINAL_PROMPT: "0", GIT_NO_LAZY_FETCH: "1", GIT_PAGER: "cat", LC_ALL: "C" },
  })
  const timer = setTimeout(() => { try { proc.kill() } catch { /* gone */ } }, 20_000)
  try {
    const [out, err] = await Promise.all([upTo(proc.stdout, most), new Response(proc.stderr).text()])
    if (out.cut) { try { proc.kill() } catch { /* gone */ } }
    return { code: await proc.exited, out: out.text, cut: out.cut, err }
  } finally { clearTimeout(timer) }
}
async function upTo(stream: ReadableStream<Uint8Array>, most: number): Promise<{ text: string; cut: boolean }> {
  const reader = stream.getReader(), chunks: Uint8Array[] = []
  let size = 0, cut = false
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    if (size + value.length > most) { chunks.push(value.subarray(0, most - size)); cut = true; await reader.cancel().catch(() => {}); break }
    chunks.push(value); size += value.length
  }
  return { text: Buffer.concat(chunks).toString("utf8"), cut }
}
/** The filter programs the repository's settings name, each set to nothing: git then reads the files as they are. */
async function filtersOff(cwd: string): Promise<string[]> {
  const found = await git(cwd, ["config", "--get-regexp", "^filter\\."])
  const names = new Set(found.out.split("\n").flatMap(line => { const m = /^filter\.(.+)\.[^.\s]+(?:\s|$)/i.exec(line); return m ? [m[1]!] : [] }))
  return [...names].flatMap(n => ["-c", `filter.${n}.clean=`, "-c", `filter.${n}.smudge=`, "-c", `filter.${n}.process=`, "-c", `filter.${n}.required=false`])
}
/** `git status --porcelain -z`: each entry and its path. A renamed or copied file is followed by the path it came from. */
function statusEntries(out: string): Array<{ xy: string; path: string }> {
  const parts = out.split("\0"), list: Array<{ xy: string; path: string }> = []
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i]!
    if (p.length < 4) continue
    list.push({ xy: p.slice(0, 2), path: p.slice(3) })
    if (p[0] === "R" || p[0] === "C") i++
  }
  return list
}
interface Found { abs: string; rel: string; size: number; mtime: number } 
/**
 * A file's content, read only when what is opened is a plain file inside `root`. The agent can change the directory
 * between the look that found the file and its copy: a link put in its place is not followed, a folder above it
 * that became a link to elsewhere is not read through, and a pipe is not waited on.
 */
async function readInside(abs: string, root: string, most: number): Promise<Buffer | undefined> {
  const parent = await realpath(dirname(abs)).catch(() => "")
  if (!parent || (parent !== root && !parent.startsWith(root + sep))) return undefined
  const fh = await open(abs, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK).catch(() => undefined)
  if (!fh) return undefined
  try {
    const st = await fh.stat()
    if (!st.isFile()) return undefined
    const buf = Buffer.alloc(Math.min(st.size, most))
    const { bytesRead } = await fh.read(buf, 0, buf.length, 0)
    return buf.subarray(0, bytesRead)
  } finally { await fh.close() }
}
/** Code files under a folder, searched as far as the limits allow. A link is not followed: it may lead out of the directory. */
export async function codeUnder(root: string, base: string, keep: (mtime: number) => boolean, budget: { entries: number; skip: Set<string> }, wanted: (name: string) => boolean = isCode): Promise<Found[]> {
  const out: Found[] = [], queue = [{ dir: root, depth: 0 }]
  while (queue.length && budget.entries > 0) {
    const { dir, depth } = queue.shift()!
    // Rogue Scientist's own home, when it is inside the directory: what it keeps is not the experiment's code
    if (budget.skip.has(normalize(dir).replace(/\/+$/, ""))) continue
    let names
    try { names = await readdir(dir, { withFileTypes: true }) } catch { continue }
    for (const e of names) {
      if (--budget.entries <= 0) break
      const abs = join(dir, e.name)
      if (e.isDirectory()) { if (depth < CODE_LIMITS.depth && !e.name.startsWith(".") && !SKIP.has(e.name)) queue.push({ dir: abs, depth: depth + 1 }); continue }
      if (!e.isFile() || !wanted(e.name)) continue
      try { const st = await lstat(abs); if (st.isFile() && keep(st.mtimeMs)) out.push({ abs, rel: relative(base, abs), size: st.size, mtime: st.mtimeMs }) } catch { /* gone meanwhile */ }
    }
  }
  return out
}
/**
 * Save the code of a directory as it is now into `into`: in a git repository the commit, `git status` and `git diff
 * HEAD` (all of the repository), and copies of the new files that look like code; outside one, copies of the code
 * files changed in the last hour. Within limits: 200 KB a file and 2 MB in all, newest first, and what is left out is
 * named in snapshot.json. When everything is what was saved for the best before (a sweep that changes only its
 * settings), only snapshot.json is written, naming that folder. Never throws: what failed is in `failed`.
 */
export async function saveCode(cwd: string, into: string, o: { now?: number; row?: Record<string, unknown>; before?: CodeSaved } = {}): Promise<CodeSaved> {
  const now = o.now ?? Date.now(), base: CodeSaved = { dir: into, at: now, files: 0, bytes: 0, left: 0 }
  try {
    await mkdir(into, { recursive: true })
    let top: string | undefined
    try { const r = await git(cwd, ["rev-parse", "--show-toplevel"]); if (r.code === 0 && r.out.trim()) top = r.out.trim() } catch { /* no git here */ }
    const home = rogueScientistHome(), budget = { entries: CODE_LIMITS.entries, skip: new Set([home, await realpath(home).catch(() => home)]) }
    let found: Found[] = [], status = "", diff = "", gitInfo: CodeSaved["git"]
    if (top) {
      const off = await filtersOff(top)
      const head = (await git(top, ["rev-parse", "--verify", "-q", "HEAD^{commit}"], off)).out.trim() || undefined
      const branch = (await git(top, ["symbolic-ref", "-q", "--short", "HEAD"], off)).out.trim() || undefined
      const st = await git(top, ["status", "--porcelain=v1", "-z", "--ignore-submodules=all", "--untracked-files=normal"], off)
      if (st.code !== 0) throw new Error(`git status failed: ${st.err.trim().split("\n")[0] ?? ""}`)
      const entries = statusEntries(st.out)
      status = entries.map(e => `${e.xy} ${e.path}`).join("\n")
      const flags = ["--no-ext-diff", "--no-textconv", "--no-color", "--ignore-submodules=all"]
      // with no commit yet, what is staged and what is not, each against what came before it
      const parts = head ? [await git(top, ["diff", "HEAD", ...flags], off, CODE_LIMITS.diff)] : [await git(top, ["diff", "--cached", ...flags], off, CODE_LIMITS.diff), await git(top, ["diff", ...flags], off, CODE_LIMITS.diff)]
      diff = parts.map(p => p.out).join("")
      for (const e of entries.filter(e => e.xy === "??")) {
        const abs = join(top, e.path)
        if (e.path.endsWith("/")) found.push(...await codeUnder(abs, top, () => true, budget))
        else if (isCode(e.path)) { try { const s = await lstat(abs); if (s.isFile()) found.push({ abs, rel: e.path, size: s.size, mtime: s.mtimeMs }) } catch { /* gone meanwhile */ } }
      }
      gitInfo = { ...(head ? { head } : {}), ...(branch ? { branch } : {}), changed: entries.filter(e => e.xy !== "??" && e.xy !== "!!").length, added: found.length, ...(parts.some(p => p.cut) ? { cut: true } : {}) }
    } else found = await codeUnder(cwd, cwd, mtime => now - mtime <= CODE_LIMITS.recent, budget)
    const root = await realpath(top ?? cwd)
    // programs before the files a program reads or writes, and the newest first within each: what was written last is
    // the most likely to be what ran, but a sweep's results are JSON too and newer than the script that made them, and
    // 21 of the 26 files saved for one row were those (Experiment 032). Within the limits the script must not lose its place to them.
    found.sort((a, b) => Number(isData(a.rel)) - Number(isData(b.rel)) || b.mtime - a.mtime)
    const chosen: Array<Found & { data: Buffer }> = [], left: Array<{ path: string; why: string }> = []
    let total = 0
    for (const f of found) {
      const rel = normalize(f.rel)
      if (isAbsolute(rel) || rel.startsWith("..")) continue
      if (f.size > CODE_LIMITS.file) { left.push({ path: rel, why: "larger than 200 KB" }); continue }
      if (chosen.length >= CODE_LIMITS.files || total + f.size > CODE_LIMITS.total) { left.push({ path: rel, why: "past the 2 MB in all" }); continue }
      const data = await readInside(f.abs, root, Math.min(CODE_LIMITS.file, CODE_LIMITS.total - total)).catch(() => undefined)
      if (!data) continue
      chosen.push({ ...f, rel, data }); total += data.length
    }
    const sum = digest([gitInfo?.head ?? "", diff, ...chosen.map(f => `${f.rel}\u0000${digest(f.data.toString("latin1"))}`)].join("\u0001")).slice(0, 16)
    const same = o.before?.sum === sum ? basename(o.before.dir) : undefined
    if (!same) {
      if (top) await writeFile(join(into, "status.txt"), status ? status + "\n" : "")
      if (diff) await writeFile(join(into, "diff.patch"), diff)
      for (const f of chosen) { const to = join(into, "files", f.rel); await mkdir(dirname(to), { recursive: true }); await writeFile(to, f.data) }
    }
    const saved: CodeSaved = { ...base, ...(gitInfo ? { git: gitInfo } : {}), files: chosen.length, bytes: total, left: left.length, ...(same ? { same } : {}), sum }
    // written last: a folder without it was not saved to its end
    await writeFile(join(into, "snapshot.json"), JSON.stringify({
      directory: cwd, at: new Date(now).toISOString(), row: o.row ?? null,
      ...(top ? { git: { root: top, ...gitInfo, status: "status.txt", diff: diff ? "diff.patch" : null } } : { recent: `code files changed in the ${CODE_LIMITS.recent / 60_000} minutes before` }),
      ...(same ? { same: `the code is the same as in ${same}`, files: [] } : { files: chosen.map(f => ({ path: f.rel, bytes: f.data.length })) }),
      left, limits: { file: CODE_LIMITS.file, total: CODE_LIMITS.total },
    }, null, 2) + "\n")
    return saved
  } catch (err) {
    return { ...base, failed: (err as Error).message }
  }
}
