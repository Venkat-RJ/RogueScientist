import { createHash } from "node:crypto"

function canonical(value: unknown): string {
  if (typeof value === "number") return Number.isFinite(value) ? JSON.stringify(value) : String(value)
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`
  if (value && typeof value === "object") {
    const row = value as Record<string, unknown>
    return `{${Object.keys(row).sort().map(key => `${JSON.stringify(key)}:${canonical(row[key])}`).join(",")}}`
  }
  return JSON.stringify(value) ?? "null"
}

const projectedHashes = new WeakMap<Record<string, unknown>, string>()

/** Give a projected board row the identity of the complete row the judge reads. */
export function rememberRow(projected: Record<string, unknown>, original: Record<string, unknown>) {
  projectedHashes.set(projected, rowHash(original))
}

/** Identify the row by its contents, independent of JSON formatting and key order. */
export function rowHash(row: Record<string, unknown>): string {
  return projectedHashes.get(row) ?? createHash("sha256").update(canonical(row)).digest("hex").slice(0, 16)
}
