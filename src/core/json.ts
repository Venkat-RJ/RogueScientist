/**
 * Values read from the JSON of other programs: a string, a number, an object or a list, or nothing.
 */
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
