/**
 * What a quit is asked about of the jobs, and what is said of them on the way out. A job is a worker of its own that
 * outlives the window, so that closing and opening again loses no work. Until 2026-12-16 a quit said nothing of them
 * and left them all: seven jobs of a window that was quit ran on for 14 minutes on about two cores each, beside
 * another run on the same computer. Whether they go on is the person's to say at the quit.
 */
import { PLACES } from "./acts"

/** What is asked of a conversation here: whether this window has it open, and what it is a sub agent of. */
export interface OpenHere { openHere(id: string): boolean; store: { session(id: string): { parentId?: string } | undefined } }
/**
 * Whether a conversation is this window's: it, or one it is a sub agent of, is open here and run by no other window.
 * A job a sub agent started is the window's when the conversation that leads it is. A job no conversation started
 * (a command typed in a shell) is nobody's here, and is left alone.
 */
export const ownedHere = (lab: OpenHere) => (sessionId: string): boolean => {
  const seen = new Set<string>()
  for (let at: string | undefined = sessionId; at && !seen.has(at); at = lab.store.session(at)?.parentId ?? undefined) { if (lab.openHere(at)) return true; seen.add(at) }
  return false
}
/** The jobs still at work that a conversation of this window started. */
export const jobsAtQuit = <J extends { status: string; sessionId?: string }>(jobs: readonly J[], mine: (sessionId: string) => boolean): J[] =>
  jobs.filter(j => (j.status === "running" || j.status === "queued") && !!j.sessionId && mine(j.sessionId))

const many = (n: number) => `${n} ${n === 1 ? "job" : "jobs"}`
const place = (provider: string) => (PLACES as Record<string, string>)[provider]?.replace(/^This/, "this") ?? provider
/** The sentence of the question: how many, where they run, and what the quit can do. "" where none runs. */
export function jobsQuitSaid(jobs: ReadonlyArray<{ provider: string }>): string {
  if (!jobs.length) return ""
  const by = new Map<string, number>()
  for (const j of jobs) by.set(j.provider, (by.get(j.provider) ?? 0) + 1)
  const one = jobs.length === 1
  const where = by.size === 1 ? ` on ${place(jobs[0]!.provider)}` : `: ${[...by].map(([p, n]) => `${n} on ${place(p)}`).join(", ")}`
  return `${many(jobs.length)} started from here ${one ? "is" : "are"} still running${where}. Quit can stop ${one ? "it" : "them"}, or let ${one ? "it" : "them"} go on without the window.`
}
/** On the way out, where the person had them stopped: how many ended, and how many were asked and had not confirmed it. */
export function jobsStoppedSaid(stopped: number, pending: number): string {
  const asked = pending ? `${stopped ? `${pending} more` : many(pending)} ${pending === 1 ? "was" : "were"} asked to stop and had not confirmed it yet: roguescientist compute jobs says how ${pending === 1 && !stopped ? "it stands" : "they stand"}.` : ""
  return [stopped ? `${many(stopped)} ${stopped === 1 ? "was" : "were"} stopped.` : "", asked].filter(Boolean).join(" ")
}
/** On the way out, where they go on: how many, and the commands that list and end them. */
export const jobsLeftSaid = (left: number): string =>
  left ? `${many(left)} ${left === 1 ? "goes" : "go"} on without the window: roguescientist compute jobs lists ${left === 1 ? "it" : "them"}, and roguescientist compute stop ID ends ${left === 1 ? "it" : "one"}.` : ""
