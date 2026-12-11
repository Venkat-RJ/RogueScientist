/**
 * How much of an agent's usage allowance is spent, as the agent itself reports it. Codex sends its windows together,
 * each with the percent used and its length in minutes (`account/rateLimits/updated`, and the answer to
 * `account/rateLimits/read`); Claude Code sends one window at a time, with the share used and its kind
 * (`rate_limit_event`). Both become named windows here, so what Rogue Scientist keeps and shows does not depend on the agent.
 */
import type { LimitWindow, Limits } from "../core/types"

type Update = { windows: LimitWindow[]; reached?: string | null }
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v)
const numOf = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined)
/** Seconds since 1970 as Codex and Claude Code send them, in milliseconds; a value already in milliseconds stays. */
const millis = (v: unknown) => { const n = numOf(v); return n === undefined ? undefined : n < 1e12 ? n * 1000 : n }

/** A window's length in words: 300 minutes is "5 h", a week is "week". */
export function windowName(minutes?: number): string | undefined {
  if (minutes === undefined || minutes <= 0) return undefined
  if (minutes === 10080) return "week"
  if (minutes === 1440) return "day"
  if (minutes % 1440 === 0) return `${minutes / 1440} days`
  if (minutes % 60 === 0) return `${minutes / 60} h`
  return `${minutes} min`
}

/** Codex's snapshot: a primary and a secondary window, and the kind of limit reached, if one is. */
export function codexLimits(snapshot: unknown): Update | undefined {
  if (!isObj(snapshot)) return undefined
  const windows: LimitWindow[] = []
  for (const [key, fallback] of [["primary", "short window"], ["secondary", "long window"]] as const) {
    const w = snapshot[key]
    if (!isObj(w)) continue
    const used = numOf(w.usedPercent)
    if (used === undefined) continue
    const resetsAt = millis(w.resetsAt)
    windows.push({ name: windowName(numOf(w.windowDurationMins)) ?? fallback, usedPercent: used, ...(resetsAt !== undefined ? { resetsAt } : {}) })
  }
  // an update is sparse: a kind it leaves out says nothing, unless every window it names is below its limit
  const kind = typeof snapshot.rateLimitReachedType === "string" ? snapshot.rateLimitReachedType : undefined
  const reached = kind ? kind.replace(/_/g, " ") : windows.length && windows.every(w => w.usedPercent < 100) ? null : undefined
  if (!windows.length && reached === undefined) return undefined
  return { windows, ...(reached !== undefined ? { reached } : {}) }
}

const CLAUDE: Record<string, string> = { five_hour: "5 h", seven_day: "week", seven_day_opus: "week (Opus)", seven_day_sonnet: "week (Sonnet)" }
/** Claude Code's report of one window: its kind, the share used (0 to 1), when it starts afresh, and whether the request was refused. */
export function claudeLimits(info: unknown): Update | undefined {
  if (!isObj(info)) return undefined
  const type = typeof info.rateLimitType === "string" ? info.rateLimitType : undefined
  const name = type ? CLAUDE[type] ?? type.replace(/_/g, " ") : undefined
  const share = numOf(info.utilization), resetsAt = millis(info.resetsAt)
  const windows: LimitWindow[] = name && share !== undefined ? [{ name, usedPercent: share * 100, ...(resetsAt !== undefined ? { resetsAt } : {}) }] : []
  const reached = info.status === "rejected" ? (name ? `${name} limit` : "usage limit") : info.status === "allowed" || info.status === "allowed_warning" ? null : undefined
  if (!windows.length && reached === undefined) return undefined
  return { windows, ...(reached !== undefined ? { reached } : {}) }
}

/**
 * Antigravity has no message for a used-up allowance. It writes one as an ordinary reply ("⚠ Individual quota
 * reached. Please upgrade your subscription to increase your limits. Resets in 142h41m40s.") and ends the turn as it
 * ends an answered one. Read as a reply, that line went back to the asking agent as a finished report (seen
 * 2026-12-07). So the last message of a turn is read here: a short one that says a quota or limit is reached, and
 * nothing else, is the program's notice and no answer. The reset it names becomes a window that is used up.
 */
export function antigravityLimit(text: string | undefined, now: number): (Update & { reached: string; said: string }) | undefined {
  const said = (text ?? "").trim().replace(/^[^\p{L}\p{N}]+/u, "").replace(/\s+/g, " ")
  if (!said || said.length > 300) return undefined
  const m = /^((?:[a-z]+ ){0,3}(?:quota|limit)) (?:is |was |has been )?(?:reached|exceeded|exhausted)\b/i.exec(said)
  if (!m) return undefined
  const r = /\bresets? in ((?:\d+\s*[dhms]\s*)+)/i.exec(said)
  let ms = 0
  for (const part of r?.[1]?.matchAll(/(\d+)\s*([dhms])/gi) ?? []) ms += Number(part[1]) * ({ d: 86_400_000, h: 3_600_000, m: 60_000, s: 1000 }[part[2]!.toLowerCase()] ?? 0)
  return { windows: ms > 0 ? [{ name: "quota", usedPercent: 100, resetsAt: now + ms }] : [], reached: m[1]!.toLowerCase(), said }
}

/**
 * Whether a limit an agent said is reached still holds. It does not when every window that was used up has passed
 * its reset: an agent that sends no word when its allowance is back (Antigravity) would stay "reached" for ever.
 */
export function stillReached(l: Limits | undefined, now: number): boolean {
  if (!l?.reached) return false
  const full = l.windows.filter(w => w.usedPercent >= 100 && w.resetsAt !== undefined)
  return !full.length || full.some(w => w.resetsAt! > now)
}

/** Whether a limit that holds named a time at which it passes. */
export const namedATime = (l: Limits, now: number) => l.windows.some(w => w.usedPercent >= 100 && w.resetsAt !== undefined && w.resetsAt > now)

/** How long ago, in words an agent reads: "40 s", "12 min", "4 h 12 min", "2 days". */
export function agoWords(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000))
  if (s < 60) return `${s} s`
  if (s < 3600) return `${Math.floor(s / 60)} min`
  if (s < 172_800) return `${Math.floor(s / 3600)} h${Math.floor((s % 3600) / 60) ? ` ${Math.floor((s % 3600) / 60)} min` : ""}`
  return `${Math.floor(s / 86_400)} days`
}

/**
 * A limit that holds, as it is said to an agent that chooses whom to give a path. One that names a time is said as it
 * was. One that names none is a thing an agent's service said once: when it was said is the fact, and whether it
 * holds now is not known. Said without that, three services that had each answered "too many requests" once stood
 * as "usage limit reached" for the rest of a run, four hours and more, and no path was given to them again (a live
 * run, 2026-12-09).
 */
export function limitWords(l: Limits, now: number): string {
  if (namedATime(l, now)) return `it said its usage limit is reached: ${l.reached}`
  return `${agoWords(now - l.at)} ago it said a limit was reached (${l.reached}) and named no time: whether that holds now is not known`
}

/** What is known after an update: its windows replace those of the same name, and a window whose reset has passed is dropped. */
export function mergeLimits(old: Limits | undefined, update: Update, at: number): Limits {
  // an agent that says no limit holds takes back every window it had as used up and does not name again
  const windows = (old?.windows ?? []).filter(w => update.reached !== null || w.usedPercent < 100 || update.windows.some(u => u.name === w.name))
  for (const w of update.windows) { const i = windows.findIndex(x => x.name === w.name); if (i >= 0) windows[i] = w; else windows.push(w) }
  const reached = update.reached === undefined ? old?.reached : update.reached ?? undefined
  return { windows: windows.filter(w => w.resetsAt === undefined || w.resetsAt > at), ...(reached ? { reached } : {}), at }
}

/**
 * What the status line says of an agent's allowance: every window it reported, the reset time when one is nearly
 * used up, and that a limit is reached. Urgent from 80 percent on. Nothing when nothing is known.
 */
export function limitsLine(agent: string, l: Limits | undefined, now: number, clock: (ms: number) => string): { text: string; urgent: boolean } | undefined {
  if (!l) return undefined
  const live = l.windows.filter(w => w.resetsAt === undefined || w.resetsAt > now)
  if (stillReached(l, now)) {
    const next = live.filter(w => w.usedPercent >= 100 && w.resetsAt).map(w => w.resetsAt!).sort((a, b) => a - b)[0]
    return { text: `${agent} limit reached${next ? `, resets ${clock(next)}` : ""}`, urgent: true }
  }
  if (!live.length) return undefined
  const top = live.reduce((a, b) => (b.usedPercent > a.usedPercent ? b : a))
  const urgent = top.usedPercent >= 80
  return { text: `${agent} ${live.map(w => `${Math.round(w.usedPercent)}% of ${w.name}`).join(", ")}${urgent && top.resetsAt ? ` (resets ${clock(top.resetsAt)})` : ""}`, urgent }
}
