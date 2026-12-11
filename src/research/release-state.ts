import { realpathSync, statSync } from "node:fs"
import { join } from "node:path"
import { ComputeService } from "../compute/service"
import { entries, readState, stateId } from "../compute/state"

type Target = "kaggle" | "model" | "dataset"
export interface Release {
  id: string; project: string; jobId: string; kind: Target; destination: string; artifact: string
  remotePath: string; visibility: string; parent?: string; sha256: string; bytes: number
  validation?: {sample: string; sha256: string; archiveSha256: string; rows: number; columns: string[]}
  status: "withdrawn" | "pending" | "sending" | "sent" | "unknown"; remote?: Record<string, unknown>; error?: string
}
export const releaseRoot = () => join(new ComputeService().root, "releases")
export const releaseDir = (id: string) => join(releaseRoot(), stateId(id))
export const releaseRecord = (id: string) => join(releaseDir(id), "request.json")

export function releases(project: string): Release[] {
  const cwd = realpathSync(project)
  return entries(releaseRoot()).flatMap(id => readState<Release>(releaseRecord(id)) ?? []).filter(r => r.project === cwd)
}

export function scoreReceipt(id: string) {
  return readState<Record<string, unknown>>(join(releaseDir(id), "scores.json")) ?? null
}

export function projectReceipts(project: string) {
  return releases(project).map(request => ({ ...request, scores: scoreReceipt(request.id) }))
}

/**
 * What tells one request from another on the screen: the name of the job its file came from, and when it was
 * prepared. Six requests stood pending in one project, five of them prepared in the night at the agent's own
 * exports, and each row read "sharechat · predictions.csv · pending" with the last six letters of its id to tell
 * it by (the ShareChat run, 2026-12-11).
 */
export function releaseFacts(id: string): { job?: string; at?: number } {
  const proof = readState<{ job?: { name?: unknown } }>(join(releaseDir(id), "evidence.json"))
  const job = typeof proof?.job?.name === "string" && proof.job.name.trim() ? proof.job.name.trim() : undefined
  let at: number | undefined
  try { const made = statSync(join(releaseDir(id), "evidence.json")); at = made.birthtimeMs || made.mtimeMs } catch { /* said without the time */ }
  return { ...(job ? { job } : {}), ...(at ? { at } : {}) }
}

/** When a request was prepared, as a row says it: the time of day, and the day where it was not today. */
export function preparedAt(at: number, now = Date.now()): string {
  const d = new Date(at), two = (n: number) => String(n).padStart(2, "0")
  const time = `${two(d.getHours())}:${two(d.getMinutes())}`
  return new Date(now).toDateString() === d.toDateString() ? time : `${d.getDate()} ${d.toLocaleString("en", { month: "short" })} ${time}`
}
/** A request's second row: the job its file came from, when it was prepared, and the letters its buttons name it by. */
export function requestRow(id: string, now = Date.now()): string {
  const f = releaseFacts(id)
  return [f.job, f.at ? `prepared ${preparedAt(f.at, now)}` : "", id.slice(-6)].filter(Boolean).join(" · ")
}

/** Where the person approves a request: said with every request an agent prepares, which had written "ready for approval in the Inbox". */
export const APPROVAL = 'Nothing is sent until the person approves it. The person does that in the Research library under "Review requests" (the command "Review submission and publication requests"), not in the Inbox. Rogue Scientist says the score to the one that leads when the provider has given it.'

/** A score is final when the provider says it is done with the file, one way or the other. */
export const scored = (scores: Record<string, unknown> | null | undefined) => {
  const status = String(scores?.status ?? "").toUpperCase()
  return status.includes("COMPLETE") || status.includes("ERROR") || status.includes("FAIL")
}

/**
 * What a provider made of a submission the person sent, as a fact for the one that leads: nothing while the score
 * is not final. Twice in one run the score came back through `roguescientist research scores` and nothing said it
 * to the agent that had prepared the file: it was typed to it by hand, and the second time it had already written
 * "No Kaggle score was known at packaging" into what it was preparing (the ShareChat run, 2026-12-11).
 */
export function scoreSaid(r: Release, scores: Record<string, unknown> | null | undefined, job?: string): string | undefined {
  if (r.kind !== "kaggle" || !scored(scores)) return undefined
  const what = `the submission the person sent to ${r.destination} (request ${r.id.slice(-6)}, ${r.artifact}${job ? ` of the job "${job}"` : ""})`
  const num = (v: unknown) => (v === undefined || v === null || String(v).trim() === "" ? undefined : String(v).trim())
  const pub = num(scores!.publicScore), priv = num(scores!.privateScore)
  if (!String(scores!.status).toUpperCase().includes("COMPLETE") || (!pub && !priv)) return `Kaggle has not scored ${what}: it says "${String(scores!.status)}".`
  return `Kaggle has scored ${what}: ${[pub ? `public ${pub}` : "", priv ? `private ${priv}` : ""].filter(Boolean).join(", ")}${priv ? "" : ". Kaggle shows no private score of it yet"}. These are scores Kaggle gave that file, not local scores.`
}

/**
 * One look at the submissions of a project that the person sent: which scores are news for the one that leads
 * (`say`), and which are still to be asked of the provider (`ask`). `said` tells of a request whether its score
 * was said already; that is kept with the home, so a score is said once and not again after a restart.
 */
export function scoreStep(project: string, said: (id: string) => boolean): { say: Array<{ id: string; text: string }>; ask: string[] } {
  const say: Array<{ id: string; text: string }> = [], ask: string[] = []
  for (const r of releases(project)) {
    if (r.kind !== "kaggle" || r.status !== "sent" || !r.remote?.ref || said(r.id)) continue
    const text = scoreSaid(r, scoreReceipt(r.id), releaseFacts(r.id).job)
    if (text) say.push({ id: r.id, text }); else ask.push(r.id)
  }
  return { say, ask }
}
