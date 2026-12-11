import { existsSync, readFileSync } from "node:fs"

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
export function lastLocalScore(path: string, allowIncompleteTail = false): number | undefined {
  const row = metricRows(path, allowIncompleteTail).findLast(m =>
    (m.scoreKind === undefined || m.scoreKind === "local") && typeof m.score === "number" && Number.isFinite(m.score))
  return row?.score as number | undefined
}
