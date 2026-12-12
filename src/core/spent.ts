/**
 * What a conversation used before its tokens were summed as numbers (Usage.spent, kept by Lab.count): read from
 * what its record holds. A service that says a running sum left its last sum in the record. Claude said the count
 * of each reply in a sentence of the activity log and nowhere else (claudeSent in providers/claude-model.ts): 588
 * million tokens of a run of a day stood in 4,589 such sentences and in no number (a live run, 2026-12-12). What
 * came back is in neither for Claude: it is not known of those replies.
 */
import type { SessionRecord, Spent } from "./types"

const SENT = /The whole conversation was sent: ([\d,]+) input tokens, ([\d,]+) of them read from cache(?:, ([\d,]+) written to it)?/
const num = (text: string | undefined) => (text ? Number(text.replace(/,/g, "")) || 0 : 0)
const count = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0)

/** The sentences of the log, summed: each is one reply. */
export function loggedSpent(lines: string[]): Spent & { replies: number } {
  const sum = { input: 0, cached: 0, written: 0, output: 0, replies: 0 }
  for (const line of lines) {
    const m = SENT.exec(line)
    if (!m) continue
    sum.input += num(m[1]); sum.cached += num(m[2]); sum.written += num(m[3]); sum.replies++
  }
  return sum
}
/**
 * What the record of a conversation holds of its tokens, where no sum was kept yet: the running sum its service
 * last said, and only where it said none the sentences of the log (a service that says a sum writes such a
 * sentence too, once, for its first reply).
 */
export function spentBefore(store: { summaries(sessionId: string, type: string): string[] }, r: SessionRecord): Spent {
  if (count(r.usage?.inputTokens)) return { input: count(r.usage?.inputTokens), cached: count(r.usage?.cachedTokens), written: 0, output: count(r.usage?.outputTokens) }
  let logged: ReturnType<typeof loggedSpent> | undefined
  try { logged = loggedSpent(store.summaries(r.id, "raw.in")) } catch { logged = undefined }
  return { input: logged?.input ?? 0, cached: logged?.cached ?? 0, written: logged?.written ?? 0, output: count(r.usage?.outputTokens) }
}
