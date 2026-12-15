
/** One line of plain words from any text. */
export const flat = (text: string) => text.replace(/\s+/g, " ").trim()
/**
 * Several texts as one line each, from where they stop saying the same thing. Tasks handed to several agents often
 * open with the same words, and a row has room for a few: these are the words that tell one from another. Every
 * word shown is the text's own; a mark says that the beginning was left out.
 */
export function distinct(texts: string[]): string[] {
  const words = texts.map(t => flat(t).split(" "))
  if (words.length < 2) return words.map(w => w.join(" "))
  let same = 0
  while (words.every(w => same < w.length - 1 && w[same] === words[0]![same])) same++
  // a few shared words are not worth a mark, and a text that is all shared has nothing else to show
  if (same < 6) return words.map(w => w.join(" "))
  return words.map(w => "… " + w.slice(same).join(" "))
}
/** How long something took, as short as says it. Nothing for a time that is not known. */
export function span(ms: number | undefined): string {
  if (ms === undefined || !Number.isFinite(ms) || ms < 0) return ""
  const s = Math.round(ms / 1000)
  if (s < 60) return `${s}s`
  if (s < 3600) return `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`
  return `${Math.floor(s / 3600)}h ${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}m`
}
/** NaN, Infinity or -Infinity, written as the file wrote it: a run that diverged says NaN, and not nothing. */
export const oddText = (v: number) => (Number.isNaN(v) ? "NaN" : v > 0 ? "Infinity" : "-Infinity")
/**
 * A figure on a board: whole numbers whole, others to ten significant digits. A search that improves a value in
 * its eighth digit has improved it, and four digits would show two different results as the same number.
 */
export function precise(v: number): string {
  if (!Number.isFinite(v)) return typeof v === "number" ? oddText(v) : ""
  if (Number.isInteger(v) && Math.abs(v) < 1e15) return v.toLocaleString("en-US")
  const abs = Math.abs(v)
  return abs >= 1e12 || abs < 1e-6 ? v.toExponential(6).replace(/\.?0+e/, "e") : String(parseFloat(v.toPrecision(10)))
}
/**
 * Figures that stand under one another, written so that two that differ never read the same: ten digits to begin
 * with, and more for as long as two different values would be written alike. One of two runs is marked as the
 * better one, and the figures beside the mark have to show why.
 */
export function preciseAll(values: Array<number | undefined>): string[] {
  const write = (v: number, digits: number) => (Number.isInteger(v) || digits <= 10 ? precise(v) : String(parseFloat(v.toPrecision(digits))))
  const known = [...new Set(values.filter((v): v is number => v !== undefined && Number.isFinite(v)))]
  let digits = 10
  while (digits < 17 && new Set(known.map(v => write(v, digits))).size < known.length) digits++
  return values.map(v => (v === undefined ? "" : write(v, digits)))
}
/** A moment as a clock reads it here: with seconds over a few minutes, with the day over more than one. */
export function clock(ms: number, span: number): string {
  const d = new Date(ms), two = (n: number) => String(n).padStart(2, "0")
  const time = `${two(d.getHours())}:${two(d.getMinutes())}` + (span < 10 * 60_000 ? `:${two(d.getSeconds())}` : "")
  return span >= 24 * 3_600_000 ? `${d.getDate()} ${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getMonth()]} ${time}` : time
}
/** How long ago a file was written, in words. A file written in the last few seconds is being written now. */
export const written = (mtime: number, now: number) => (!mtime ? "" : now - mtime < 5000 ? "now" : `${span(now - mtime)} ago`)
/** Hours of work, as short as says them: "84.8 h", "457 h", "12 min" under an hour. */
export function hours(ms: number, unit = true): string {
  const h = ms / 3_600_000
  if (h > 0 && h < 1) return unit ? `${Math.max(1, Math.round(ms / 60_000))} min` : h.toFixed(1)
  const n = h >= 100 ? Math.round(h).toLocaleString("en-US") : h.toFixed(1)
  return unit ? `${n} h` : n
}
/** A count of tokens: "673M", "2.1M", "45K". */
export function tokens(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(n >= 1e10 ? 0 : 1)}B`
  if (n >= 1e6) return `${(n / 1e6).toFixed(n >= 1e8 ? 0 : 1)}M`
  if (n >= 1e3) return `${Math.round(n / 1e3)}K`
  return String(Math.round(n))
}
/** Dollars: cents under a thousand, whole above. */
export function dollars(n: number): string {
  return n >= 1000 ? `$${Math.round(n).toLocaleString("en-US")}` : `$${n.toFixed(2)}`
}

/** A time of day, "14:09". */
export const clockAt = (ms: number) => { const d = new Date(ms), two = (n: number) => String(n).padStart(2, "0"); return `${two(d.getHours())}:${two(d.getMinutes())}` }

/**
 * The time of a message, as the model it is sent to reads it: "Now: Tuesday 2026-12-15 14:09 (Asia/Kolkata)." No
 * model is told the time by anything else, and one kept at a goal "until 15:09" could only guess how much was left.
 * It goes in front of each message and never in the instructions, which stay the same at every turn so the cache
 * holds.
 */
export function clockLine(at: number): string {
  const d = new Date(at), two = (n: number) => String(n).padStart(2, "0")
  const day = d.toLocaleDateString("en-GB", { weekday: "long" })
  let zone: string | undefined
  try { zone = Intl.DateTimeFormat().resolvedOptions().timeZone } catch { /* said without it */ }
  return `Now: ${day} ${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}${zone ? ` (${zone})` : ""}.`
}
