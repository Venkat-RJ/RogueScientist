/**
 * The result files of a best score, copied beside it: what the run wrote that is not a log or a temporary file,
 * within a budget, with the oldest copies removed first.
 */
// ── saving the results ──────────────────────────────────────────────────
/**
 * What is copied of what a best row's attempt wrote: each file, all of them, how many, and of how many bests it is
 * kept. The code alone does not bring a best back: the answer it wrote (a submission, a model) may have taken hours,
 * and the agent writes the next one over it. The answer of a live run was 33 MB, kept nowhere but in the file the
 * agent rewrites (2026-12-07). A best is never worse than the one before it, so the newest are the ones to keep.
 */

import { constants } from "node:fs"
import { lstat, mkdir, open, readdir, realpath, rm, stat, writeFile } from "node:fs/promises"
import { basename, dirname, extname, isAbsolute, join, normalize, sep } from "node:path"
import { SCORE_FILE } from "../core/name"
import { rogueScientistHome } from "../store/paths"
import { CODE_LIMITS, type ResultsSaved } from "./provenance"
import { codeUnder, isCode } from "./save-code"

export const RESULT_LIMITS = { file: 256 * 1024 * 1024, total: 512 * 1024 * 1024, files: 40, keep: 3 }
/** The folder of a best's result files, and the file that names them: written last, so a folder without it was not saved to its end. */
export const RESULTS_DIR = "results", RESULTS_FILE = "results.json"
const NOT_RESULT = new Set("log tmp temp lock part swp pyc pyo o obj class".split(" "))
/** Whether a file may be what an attempt wrote as its answer, by its name: not code, not hidden, not the score file, not what a program leaves behind. */
export const isResult = (path: string) => { const name = basename(path); return !name.startsWith(".") && name !== SCORE_FILE && !isCode(name) && !NOT_RESULT.has(extname(name).slice(1).toLowerCase()) }
const mb = (bytes: number) => `${Math.round(bytes / (1024 * 1024))} MB`
/** A size in words: "33.1 MB". */
export function sizeWords(bytes: number): string {
  if (bytes < 1024) return `${bytes} bytes`
  const units = ["KB", "MB", "GB"]
  let n = bytes / 1024, k = 0
  while (n >= 1024 && k < units.length - 1) { n /= 1024; k++ }
  return `${n >= 100 ? Math.round(n) : Math.round(n * 10) / 10} ${units[k]}`
}
/**
 * Copy a file to `to`, under the same care as readInside: only a plain file inside `root`, no link followed, no pipe
 * waited on. `steady` says whether it was the same file at the end of the copy as at its start: an answer is often
 * being written when its row is seen. Undefined when it is not copied.
 */
async function copyInside(abs: string, root: string, to: string, most: number): Promise<{ bytes: number; steady: boolean } | undefined> {
  const parent = await realpath(dirname(abs)).catch(() => "")
  if (!parent || (parent !== root && !parent.startsWith(root + sep))) return undefined
  const fh = await open(abs, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK).catch(() => undefined)
  if (!fh) return undefined
  try {
    const st = await fh.stat()
    if (!st.isFile() || st.size > most) return undefined
    const out = await open(to, "w")
    let at = 0
    try {
      const buf = Buffer.allocUnsafe(1 << 20)
      while (at < most) {
        const { bytesRead } = await fh.read(buf, 0, Math.min(buf.length, most - at), at)
        if (!bytesRead) break
        await out.write(buf, 0, bytesRead)
        at += bytesRead
      }
    } finally { await out.close() }
    const after = await fh.stat()
    return { bytes: at, steady: after.size === st.size && after.mtimeMs === st.mtimeMs && at === st.size }
  } finally { await fh.close().catch(() => { /* closed */ }) }
}
/** The result files of all but the newest bests are removed: their names stay in results.json, and a note says where they went. */
async function dropOldResults(dir: string) {
  const held: Array<{ name: string; at: number }> = []
  for (const name of await readdir(dir).catch(() => [] as string[])) {
    if (!/^row-\d+/.test(name)) continue
    const [folder, named] = await Promise.all([lstat(join(dir, name, RESULTS_DIR)).catch(() => undefined), stat(join(dir, name, RESULTS_FILE)).catch(() => undefined)])
    if (folder?.isDirectory() && named) held.push({ name, at: named.mtimeMs })
  }
  held.sort((a, b) => b.at - a.at)
  for (const old of held.slice(RESULT_LIMITS.keep)) {
    await rm(join(dir, old.name, RESULTS_DIR), { recursive: true, force: true })
    await writeFile(join(dir, old.name, "results-removed.txt"), `The result files saved here were removed when ${RESULT_LIMITS.keep} later bests had theirs saved. Their names are in ${RESULTS_FILE}.\n`).catch(() => { /* the folder is gone */ })
  }
}
/**
 * Save what an attempt wrote beside its code, into `into`/results: the files of the directory that are not code and
 * changed in the last hour, the newest first, within limits (256 MB a file, 512 MB in all, 40 files). A file still
 * being written is copied once more after `settle`, and left out when it is still changing then: half an answer is
 * not kept as an answer. What is left out is named in results.json. Only the newest bests keep theirs. Never throws.
 */
export async function saveResults(cwd: string, into: string, o: { now?: number; settle?: number } = {}): Promise<ResultsSaved> {
  const now = o.now ?? Date.now(), none: ResultsSaved = { files: 0, bytes: 0, left: 0 }
  try {
    const home = rogueScientistHome(), budget = { entries: CODE_LIMITS.entries, skip: new Set([home, await realpath(home).catch(() => home)]) }
    const found = (await codeUnder(cwd, cwd, mtime => now - mtime <= CODE_LIMITS.recent, budget, isResult)).sort((a, b) => b.mtime - a.mtime)
    if (!found.length) return none
    const root = await realpath(cwd), dir = join(into, RESULTS_DIR)
    const kept: Array<{ path: string; bytes: number }> = [], left: Array<{ path: string; why: string }> = []
    let total = 0
    for (const f of found) {
      const rel = normalize(f.rel)
      if (isAbsolute(rel) || rel.startsWith("..")) continue
      if (f.size > RESULT_LIMITS.file) { left.push({ path: rel, why: `larger than ${mb(RESULT_LIMITS.file)}` }); continue }
      if (kept.length >= RESULT_LIMITS.files) { left.push({ path: rel, why: `past the ${RESULT_LIMITS.files} files` }); continue }
      if (total + f.size > RESULT_LIMITS.total) { left.push({ path: rel, why: `past the ${mb(RESULT_LIMITS.total)} in all` }); continue }
      const to = join(dir, rel), most = Math.min(RESULT_LIMITS.file, RESULT_LIMITS.total - total)
      await mkdir(dirname(to), { recursive: true })
      let copy = await copyInside(f.abs, root, to, most)
      if (copy && !copy.steady) { await new Promise(r => setTimeout(r, o.settle ?? 1500)); copy = await copyInside(f.abs, root, to, most) }
      if (!copy?.steady) {
        await rm(to, { force: true })
        if (copy) left.push({ path: rel, why: "it was being written while it was copied" })
        continue
      }
      kept.push({ path: rel, bytes: copy.bytes }); total += copy.bytes
    }
    await mkdir(into, { recursive: true })
    await writeFile(join(into, RESULTS_FILE), JSON.stringify({
      directory: cwd, at: new Date(now).toISOString(), recent: `files that are not code, changed in the ${CODE_LIMITS.recent / 60_000} minutes before`,
      files: kept, left, limits: { file: RESULT_LIMITS.file, total: RESULT_LIMITS.total, files: RESULT_LIMITS.files, bests: RESULT_LIMITS.keep },
    }, null, 2) + "\n")
    await dropOldResults(dirname(into))
    return { files: kept.length, bytes: total, left: left.length }
  } catch (err) {
    return { ...none, failed: (err as Error).message }
  }
}
