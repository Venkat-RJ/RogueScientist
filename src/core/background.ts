/**
 * Commands an agent left running in the background, and how they stand when its turn ends.
 */
import type { Item, JobState } from "./types"

export type Tool = Extract<Item, { kind: "tool" }>
// ── what runs on in the background ────────────────────────────────────────────────────────────────────────────
/** A length of time in its two largest units: "52s", "4m 10s", "1h 2m". */
export function lasted(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000)), min = Math.floor(sec / 60), h = Math.floor(min / 60)
  return sec < 60 ? `${sec}s` : min < 60 ? (sec % 60 ? `${min}m ${sec % 60}s` : `${min}m`) : min % 60 ? `${h}h ${min % 60}m` : `${h}h`
}
/** A background command as the person knows it: what the agent said it is for when it said (Claude Code does), otherwise the command. */
export function jobName(row: Tool): string {
  const input = row.input && typeof row.input === "object" ? (row.input as Record<string, unknown>) : {}
  return typeof input.description === "string" && input.description.trim() ? input.description.replace(/\s+/g, " ").trim() : row.title
}
/** A command an agent left running in the background, as its row last said. */
export interface RunningJob { sessionId: string; itemId: string; what: string; since: number; outputFile?: string } 
/** The ends of a background command that are news: it did not finish. */
// "stopped" is the agent's own doing (Claude Code's TaskStop or KillShell, as the adapter records it): its row says so,
// and it is not a failure for the Inbox. A kill from anywhere else, or a failure, is.
export const ENDED_BADLY = new Set<JobState["state"]>(["killed", "failed"])
/**
 * What runs on after its call (a subagent, a command left in the background) does not outlive the agent's process.
 * When that is gone, what its rows last said was running is recorded as stopped, so that nothing is shown as running
 * that is not. Returns the same array when nothing was running.
 */
export function settleBackground(items: Item[], now = Date.now()): Item[] {
  const runs = (i: Item) => i.kind === "tool" && (i.subagent?.state === "running" || i.job?.state === "running")
  if (!items.some(runs)) return items
  return items.map(i => (i.kind !== "tool" || !runs(i) ? i : {
    ...i,
    ...(i.subagent?.state === "running" ? { subagent: { ...i.subagent, state: "stopped" as const } } : {}),
    ...(i.job?.state === "running" ? { job: { ...i.job, state: "stopped" as const, endedAt: now } } : {}),
  }))
}
