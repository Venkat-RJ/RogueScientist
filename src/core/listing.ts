/**
 * The files a turn's commands wrote: a listing of a directory before and after, and what changed, in words.
 */
import type { Dirent } from "node:fs"
import { readdir, stat } from "node:fs/promises"
import { join } from "node:path"
import type { Item } from "./types"

// ── what a turn's commands wrote ──────────────────────────────────────────────────────────────────────────────
/** The files under a directory at one moment, by path from the directory, with their size and when each was last written. */
export interface Listing {
  files: Map<string, { size: number; mtime: number }>
  /** Every entry was read: the limits did not cut the listing short. */
  whole: boolean
}
/** How much of a directory is listed: entries read, and levels below it. */
export const LISTED = { most: 5000, depth: 8 }
/** Directories a listing does not go into, besides hidden ones: installed packages and caches, which are not a turn's work. */
const UNLISTED = new Set(["node_modules", "__pycache__", ".venv", "venv"])
/**
 * The files under a directory, without opening any and without following links. Hidden directories, installed
 * packages and caches are left out, and so are the directories in `skip` (by path from `root`). At most `most`
 * entries and `depth` levels: `whole` says whether the limits cut it short.
 */
export async function listDirectory(root: string, skip: string[] = [], limits = LISTED): Promise<Listing> {
  const files = new Map<string, { size: number; mtime: number }>()
  let read = 0, whole = true
  const walk = async (rel: string, level: number): Promise<void> => {
    let entries: Dirent[]
    try { entries = await readdir(rel ? join(root, rel) : root, { withFileTypes: true }) } catch { return }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    const dirs: string[] = [], here: string[] = []
    for (const e of entries) {
      if (++read > limits.most) { whole = false; break }
      const path = rel ? `${rel}/${e.name}` : e.name
      if (e.isFile()) here.push(path)
      else if (e.isDirectory() && !e.name.startsWith(".") && !UNLISTED.has(e.name) && !skip.includes(path)) dirs.push(path)
    }
    await Promise.all(here.map(async path => { try { const st = await stat(join(root, path)); files.set(path, { size: st.size, mtime: st.mtimeMs }) } catch { /* gone again */ } }))
    for (const path of dirs) {
      if (level >= limits.depth || read > limits.most) { whole = false; break }
      await walk(path, level + 1)
    }
  }
  await walk("", 1)
  return { files, whole }
}

export type WrittenFile = { path: string; size: number; change: "new" | "changed" | "removed" } 
/**
 * What changed between two listings of a directory, by path. A file the first listing may have missed, because the
 * limits cut it short, is new only when it was written after `since`; and what is missing from a listing that was cut
 * short may only lie beyond its limits, so nothing is said to be removed unless both listings are whole.
 */
export function listingChanges(before: Listing, now: Listing, since: number): WrittenFile[] {
  const out: WrittenFile[] = []
  for (const [path, f] of now.files) {
    const was = before.files.get(path)
    if (!was) { if (before.whole || f.mtime >= since - 2000) out.push({ path, size: f.size, change: "new" }) }
    else if (was.size !== f.size || was.mtime !== f.mtime) out.push({ path, size: f.size, change: "changed" })
  }
  if (before.whole && now.whole) for (const [path, f] of before.files) if (!now.files.has(path)) out.push({ path, size: f.size, change: "removed" })
  return out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
}
/**
 * What a turn's commands wrote, in one line: a file by its path and what happened to it, and a directory that holds
 * three or more of them as a count. "Written by commands: RESULT.md (new), timings.jsonl (new), 12 new files in runs/".
 */
export function writtenSummary(files: Array<Pick<WrittenFile, "path" | "change">>, most = 6): string {
  const groups = new Map<string, typeof files>()
  for (const f of files) { const cut = f.path.indexOf("/"), key = cut < 0 ? f.path : f.path.slice(0, cut + 1); groups.set(key, [...(groups.get(key) ?? []), f]) }
  const one: Array<{ text: string; n: number }> = [], many: Array<{ text: string; n: number }> = []
  for (const [key, list] of groups) {
    if (!key.endsWith("/") || list.length < 3) { for (const f of list) one.push({ text: `${f.path} (${f.change})`, n: 1 }); continue }
    const same = list.every(f => f.change === list[0]!.change) ? list[0]!.change : undefined, n = list.length
    many.push({ n, text: same === "new" ? `${n} new files in ${key}` : same === "changed" ? `${n} files changed in ${key}` : same === "removed" ? `${n} files removed from ${key}` : `${n} files in ${key}` })
  }
  const all = [...one, ...many], left = all.slice(most).reduce((n, p) => n + p.n, 0)
  return `Written by commands: ${all.slice(0, most).map(p => p.text).join(", ")}${left ? `, and ${left} more ${left === 1 ? "file" : "files"}` : ""}`
}
/** How many of a turn's written files its "files" entry lists by name; the rest are counted. */
export const FILES_KEPT = 200
/** The files the turn's edits name, by path from the directory: what the agent reported changing itself. */
export function editedPaths(items: Item[], dirs: string[]): Set<string> {
  const out = new Set<string>()
  const rel = (p: string) => {
    let x = p.replace(/\t.*$/, "").trim()
    for (const d of dirs) if (x.startsWith(d + "/")) { x = x.slice(d.length + 1); break }
    return x.replace(/^(?:[ab]\/|\.\/)/, "")
  }
  for (const it of items) {
    if (it.kind !== "tool" || it.toolKind !== "edit" || it.status === "denied" || it.status === "error" || it.status === "cancelled") continue
    for (const p of it.paths ?? []) out.add(rel(p))
    for (const m of (it.diff ?? "").matchAll(/^(?:---|\+\+\+) (.+)$/gm)) if (m[1]!.trim() !== "/dev/null") out.add(rel(m[1]!))
    const named = /^(?:Edit|Write|Create|Update|Delete)\s+(\S.*)$/.exec(it.title)?.[1]
    if (named) out.add(rel(named))
  }
  return out
}
