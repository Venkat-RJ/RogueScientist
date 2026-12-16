import { realpathSync, statSync } from "node:fs"
import { join } from "node:path"
import { ComputeService } from "../compute/service"
import { entries, readState, stateId } from "../compute/state"
import { precise } from "../core/format"

type Target = "kaggle" | "model" | "dataset"
export interface Release {
  id: string; project: string; jobId: string; kind: Target; destination: string; artifact: string
  remotePath: string; visibility: string; parent?: string; sha256: string; bytes: number
  validation?: {sample: string; sha256: string; archiveSha256: string; rows: number; columns: string[]}
  status: "withdrawn" | "pending" | "sending" | "sent" | "unknown"; remote?: Record<string, unknown>; error?: string
  /**
   * One request waits for a destination, the newest: a request that is prepared takes the place of those that
   * waited for the same competition, or the same file of a model or a dataset (`waitsFor`). `replaces` is how many
   * it took the place of, and `replacedBy`,
   * on one of those, the request that did. Fifteen requests stood pending in one project, each prepared when the
   * score had improved, and the person could not tell which one was asked of them (the Santa run, 2026-12-12).
   */
  replaces?: number; replacedBy?: string
  /** What the file is, in a few words of the agent that prepared it, for the person who is asked (`--note`). */
  note?: string
  /** When the provider took it, where the person sent it. */
  sentAt?: number
  /**
   * The noise of the measure of the project's score file when the file was prepared, where the file said one. What
   * a provider later makes of the file is held against this, and not against whatever the best row says when the
   * provider's score comes: that may be another row, another model or another measure by then.
   */
  noise?: number
}
/**
 * What one waiting request stands for: a competition, or one file of a model or a dataset. A competition takes a
 * file whatever its name, so there the name plays no part: each file an agent prepared for one competition had a
 * name of its own, three requests waited side by side, and the agent told the person the newest had taken the place
 * of the others (the soil run, 2026-12-16).
 */
export const waitsFor = (r: Pick<Release, "kind" | "destination" | "remotePath">) =>
  (r.kind === "kaggle" ? [r.kind, r.destination] : [r.kind, r.destination, r.remotePath]).join("\0")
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

/**
 * What a request shows the person who is asked to send it: the score its file has here and what was checked of it,
 * when it was prepared and sent, the line the agent gave of it, and what the provider made of it. Read from what
 * was kept with the request when it was prepared, so that the card says of the file what was true of those bytes.
 */
export interface RequestFacts {
  job?: string; at?: number; note?: string
  /**
   * The score here, and what it is a score of (`scoreOf`). "check": a separate check gave it to these very bytes.
   * "job": the last score the job that made the file wrote, which is the job's number and of no file in particular.
   * A check of one file of a job is no score of another file of that job: a job wrote two files of opposite
   * predictions, a check gave the first 1, and the request for the second showed 1 as its score, where the same
   * check would have given it 0 (an outside review, 2026-12-15).
   */
  score?: number; scoreOf?: "check" | "job"
  /** How much of the file a check accepted, where one said: "1,000 of 1,000 puzzles". */
  checked?: { accepted: number; total: number; unit?: string }
  /** The rows of a competition file, as read against the competition's sample. */
  rows?: number
  sentAt?: number
  /** The provider's answer to a file that was sent: its scores once it is done with the file, or that it could not score it. */
  given?: { final: boolean; failed?: boolean; public?: string; private?: string }
}
export function requestFacts(r: Release): RequestFacts {
  type Row = { scoreKind?: unknown; score?: unknown; coverage?: unknown; evidence?: unknown }
  const proof = readState<{ job?: { name?: unknown }; verification?: Row | null; localMetrics?: Row[] }>(join(releaseDir(r.id), "evidence.json"))
  const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v)
  const rows = Array.isArray(proof?.localMetrics) ? proof.localMetrics : []
  // a check is of the bytes it was given, under whatever name: the same file under another name was checked, another file of the same job was not
  const hashes = proof?.verification?.evidence && typeof proof.verification.evidence === "object" ? Object.values(proof.verification.evidence as Record<string, unknown>) : []
  // and of one file: a check kept with several files that differ (made before 2026-12-16, when every staged file was
  // taken as checked) does not say which of them the score is of, and is the score of none
  const checked1 = proof?.verification && finite(proof.verification.score) && !!r.sha256 && new Set(hashes).size === 1 && hashes.includes(r.sha256) ? proof.verification : undefined
  const told = checked1 ?? rows.findLast(m => finite(m.score))
  const cover = (v: unknown) => { const c = v as { accepted?: unknown; total?: unknown; unit?: unknown } | undefined; return c && finite(c.accepted) && finite(c.total) && c.total > 0 ? { accepted: c.accepted, total: c.total, ...(typeof c.unit === "string" && c.unit.trim() ? { unit: c.unit.trim() } : {}) } : undefined }
  const checked = cover(told?.coverage) ?? cover(rows.findLast(m => cover(m.coverage))?.coverage)
  const scores = r.status === "sent" ? scoreReceipt(r.id) : null
  // a provider that has no score writes none, or the word for none in its own language ("None" from Kaggle's client)
  const num = (v: unknown) => (v === undefined || v === null || /^(|none|null|nan)$/i.test(String(v).trim()) ? undefined : String(v).trim())
  const status = String(scores?.status ?? "").toUpperCase()
  const note = typeof r.note === "string" && r.note.trim() ? r.note.replace(/\s+/g, " ").trim() : undefined
  return {
    ...releaseFacts(r.id), ...(note ? { note } : {}),
    ...(told && finite(told.score) ? { score: told.score, scoreOf: checked1 ? "check" as const : "job" as const } : {}), ...(checked ? { checked } : {}),
    ...(r.validation && finite(r.validation.rows) ? { rows: r.validation.rows } : {}),
    ...(finite(r.sentAt) ? { sentAt: r.sentAt } : {}),
    ...(scores ? { given: { final: scored(scores), ...(status.includes("ERROR") || status.includes("FAIL") ? { failed: true } : {}), ...(num(scores.publicScore) ? { public: num(scores.publicScore)! } : {}), ...(num(scores.privateScore) ? { private: num(scores.privateScore)! } : {}) } } : {}),
  }
}
/**
 * The requests of a project as the person is shown them: one that waits is shown only while it is the newest
 * request for what it waits for (`waitsFor`). Requests prepared before one took the place of another stand side by
 * side in the record until the next is prepared (fifteen in one run, 2026-12-12): the older of them are not what
 * is asked. That holds whatever became of the newest: the person sent the newest of sixteen, and the one before
 * it, with a worse score, then stood there as the next to send, and so would each of the others in turn.
 */
export function standing(all: Release[], at: (r: Release) => number | undefined = r => releaseFacts(r.id).at): Release[] {
  const newest = new Map<string, { r: Release; at: number }>()
  for (const r of all) {
    const t = at(r) ?? 0, had = newest.get(waitsFor(r))
    if (!had || t >= had.at) newest.set(waitsFor(r), { r, at: t })
  }
  return all.filter(r => r.status !== "pending" || newest.get(waitsFor(r))?.r === r)
}
/**
 * The requests of a project that the person is shown, each with the time it is listed by (when it was sent, or
 * else when it was prepared): the one that waits, and what was sent. One that was removed is not among them.
 */
export function shownOf(project: string): Array<{ r: Release; at: number }> {
  try { return standing(releases(project)).filter(r => r.status !== "withdrawn").map(r => ({ r, at: r.sentAt ?? releaseFacts(r.id).at ?? 0 })) } catch { return [] }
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

/**
 * Where the person approves a request: said with every request an agent prepares. It is the Inbox, under "Needs
 * you", where everything that waits for the person stands. For a time the requests stood in a window of their own
 * (the Research library) and this sentence had to say "not in the Inbox", since agents wrote "ready for approval in
 * the Inbox" by themselves; the person asked why a request was not there (the Santa run, 2026-12-12).
 */
export const APPROVAL = 'Nothing is sent until the person approves it. The request stands in the person\'s Inbox under "Needs you", where they send it or remove it. Rogue Scientist says the score to the one that leads when the provider has given it.'

/** What an agent is told with a request it prepared: where the person approves it, and what it took the place of. */
export const approvalSaid = (r: Pick<Release, "replaces" | "note">) =>
  APPROVAL + (r.note ? "" : ' The person is shown the score of the file, what was checked of it and one line of yours about what the file is: say that line with --note "..." when you prepare a request.') + (r.replaces ? ` One request waits for a destination, the newest: this one took the place of ${r.replaces === 1 ? "the request" : `the ${r.replaces} requests`} that waited before it, and ${r.replaces === 1 ? "that one is" : "those are"} withdrawn.` : "")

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

/** A score a provider gave that is news for the one that leads: the public score, the score here with what it is of (RequestFacts.scoreOf), and the noise kept with the request. */
export interface ScoreNews { id: string; text: string; given?: number; here?: number; hereOf?: "check" | "job"; noise?: number }
/**
 * One look at the submissions of a project that the person sent: which scores are news for the one that leads
 * (`say`), and which are still to be asked of the provider (`ask`). `said` tells of a request whether its score
 * was said already; that is kept with the home, so a score is said once and not again after a restart.
 */
export function scoreStep(project: string, said: (id: string) => boolean): { say: ScoreNews[]; ask: string[] } {
  const say: ScoreNews[] = [], ask: string[] = []
  for (const r of releases(project)) {
    if (r.kind !== "kaggle" || r.status !== "sent" || !r.remote?.ref || said(r.id)) continue
    const receipt = scoreReceipt(r.id), text = scoreSaid(r, receipt, releaseFacts(r.id).job)
    if (!text) { ask.push(r.id); continue }
    const given = Number(receipt?.publicScore), facts = requestFacts(r), here = facts.score
    say.push({ id: r.id, text, ...(receipt?.publicScore !== undefined && receipt.publicScore !== null && String(receipt.publicScore).trim() && Number.isFinite(given) ? { given } : {}), ...(here !== undefined ? { here, hereOf: facts.scoreOf ?? "job" } : {}), ...(typeof r.noise === "number" && Number.isFinite(r.noise) && r.noise >= 0 ? { noise: r.noise } : {}) })
  }
  return { say, ask }
}

/**
 * How far the score a provider gave a file is from the score it had here, with the noise of the measure here: a
 * fact, said with the score. A model trusts the measure it built: on Kaggle Titanic the agent's cross-validation said
 * 0.849 and Kaggle 0.799, and in a night on a benchmark task its holdout said 0.828 and the hidden year 0.807
 * (2026-12-15). Nothing here says what to do about it. The noise is the one kept with the request when the file
 * was prepared (Release.noise): where none was kept, none is said.
 */
export function gapSaid(given: number, here: number, noise?: number, of: "check" | "job" = "check"): string | undefined {
  const apart = Math.abs(given - here)
  if (!Number.isFinite(apart)) return undefined
  // the score of the job that made the file is the job's, and is said as that: only a check of these bytes is the file's
  const had = of === "check" ? `The file scored ${precise(here)} here when it was prepared` : `The job that made the file wrote ${precise(here)} as its score here`
  if (apart === 0) return `${had}, the same as Kaggle's public score.`
  const times = noise !== undefined && noise > 0 ? apart / noise : undefined
  return `${had}: Kaggle's public score is ${precise(apart)} ${given < here ? "below" : "above"} that${times !== undefined ? `, ${times >= 10 ? Math.round(times) : times.toFixed(1)} times the noise of the measure here when the file was prepared (${precise(noise!)})` : ""}.`
}
