import { existsSync, readFileSync, statSync } from "node:fs"

export function metricRows(path: string, allowIncompleteTail = true): Record<string, unknown>[] {
  if (!existsSync(path)) return []
  const lines = readFileSync(path, "utf8").split("\n")
  return lines.flatMap((line, index) => {
    if (!line.trim()) return []
    try {
      const value = JSON.parse(line)
      return value && typeof value === "object" && !Array.isArray(value) ? [value] : []
    } catch {
      if (allowIncompleteTail && index === lines.length - 1) return [] // A running job may still be appending this row.
      throw new Error("Invalid metrics JSON on line " + (index + 1) + " of " + path)
    }
  })
}
/**
 * The last local score a metrics file holds. Kept for a file as it stands (its number, time and size): the Board
 * asks for the score of every job of its conversation once a second, and the file of a job that has ended is not
 * written again. A file that cannot be read is said again each time it is asked for.
 */
const lastScores = new Map<string, { ino: number; mtimeMs: number; size: number; score: number | undefined }>()
export function lastLocalScore(path: string, allowIncompleteTail = false): number | undefined {
  const key = allowIncompleteTail ? path + "\0tail" : path
  let at: { ino: number; mtimeMs: number; size: number } | undefined
  try { at = statSync(path, { throwIfNoEntry: false }) } catch { at = undefined }
  if (!at) { lastScores.delete(key); return metricScore(path, allowIncompleteTail) }
  const held = lastScores.get(key)
  if (held && held.ino === at.ino && held.mtimeMs === at.mtimeMs && held.size === at.size) return held.score
  const score = metricScore(path, allowIncompleteTail)
  // a file written within the last two seconds is read again at the next look: on a disk that counts time in whole
  // seconds a second write could carry the same time and size as the first
  if (Date.now() - at.mtimeMs > 2000) lastScores.set(key, { ino: at.ino, mtimeMs: at.mtimeMs, size: at.size, score })
  else lastScores.delete(key)
  return score
}
function metricScore(path: string, allowIncompleteTail: boolean): number | undefined {
  const row = metricRows(path, allowIncompleteTail).findLast(m =>
    (m.scoreKind === undefined || m.scoreKind === "local") && typeof m.score === "number" && Number.isFinite(m.score))
  return row?.score as number | undefined
}
