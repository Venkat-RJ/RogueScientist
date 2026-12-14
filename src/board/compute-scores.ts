import { existsSync, statSync } from "node:fs"
import { join } from "node:path"
import { settledJob, type ComputeService } from "../compute/service"
import type { ComputeJob } from "../compute/types"
import { folderMark, seenState } from "../compute/state"
import { lastLocalScore } from "../compute/metrics"
import type { Item } from "../core/types"
import { keptFor } from "../core/kept"
import { verifiedScores } from "../research/evidence"
import type { Panel } from "../ui/kit/blocks"
import type { Row, SourceData } from "./feed"

import { choosePacking, type PackingPair } from "./packing-comparison"

import { checkedClassification, type Classification } from "./classification"

export interface ComputeCharts {
  classification?: Classification
  packing?: PackingPair
  activity: string[]
  panels: Panel[]
  data: Map<string, SourceData>
  key: string
}

/** The jobs a command of the conversation submitted, read once from the command as it stands (keptFor): the Board asks once a second, of every command of the conversation. */
const submittedBy = keptFor((item: Extract<Item, { kind: "tool" }>): string[] => {
  if (!item.output) return []
  const command = item.command ?? JSON.stringify(item.input ?? item.title)
  if (!/\bcompute\s+submit\b/.test(command)) return []
  const ids: string[] = []
  for (const match of item.output.matchAll(/^(job-[a-f0-9]{16})\tqueued\t/gm)) ids.push(match[1]!)
  // A JSON submission result can be surrounded by other output from the same command.
  for (const match of item.output.matchAll(/"id"\s*:\s*"(job-[a-f0-9]{16})"[^{}]*"provider"[^{}]*"runtimeId"/g)) ids.push(match[1]!)
  return ids
})
/** Older standalone jobs have no lead ID. A submit result identifies them in the transcript. */
function submittedHere(items: Item[]) {
  const ids = new Set<string>()
  for (const item of items) if (item.kind === "tool") for (const id of submittedBy(item)) ids.add(id)
  return ids
}

/**
 * What the charts read of one job: whether a check confirmed it, the score it printed, what its checker said and the
 * last line it logged. The Board asks once a second, of every job of its conversation, and of a job that has ended
 * all four were read from disk again each time: in a run of 4,368 jobs that was most of what a window at rest did.
 *
 * A job that has ended is read again when its own folder changed (its check and its checker's result are written
 * there, each as a new file put in place of the old one, which changes the folder), when the folder of the job it
 * was set against did, and in any case once in `ROUND` looks, so that a result file changed by a hand is still
 * found. A job that still runs, or can be taken up again, is read at every look as before.
 */
const ROUND = 16
interface JobRead { stamp: string; verified?: ReturnType<typeof verifiedScores>; local?: { score?: number; threw: boolean }; check?: { status: string; reason?: string } | null; tail?: string | null }
const jobReads = new Map<string, JobRead>()
let looks = 0
function readsOf(service: ComputeService, jobs: ComputeJob[]) {
  const look = looks++, byId = new Map(jobs.map(j => [j.id, j])), now = new Map<string, JobRead>()
  // whether something was read of a job that can still write it with no mark of the writing (heldCharts)
  let loose = false
  const open = (job: ComputeJob) => { const base = job.decision ? byId.get(job.decision.baseline.job) : undefined; return !settledJob(job) || (!!job.decision && !(base && settledJob(base))) }
  const folder = (id: string) => { try { const st = statSync(join(service.root, "jobs", id)); return Date.now() - st.mtimeMs < 2000 ? undefined : `${st.ino}:${st.mtimeMs}` } catch { return undefined } }
  const turnOf = (id: string) => { let n = 0; for (let i = 0; i < id.length; i++) n = (n * 31 + id.charCodeAt(i)) >>> 0; return n % ROUND }
  const of = (job: ComputeJob): JobRead => {
    let read = now.get(job.id)
    if (read) return read
    const base = job.decision ? byId.get(job.decision.baseline.job) : undefined
    const stands = settledJob(job) && (!job.decision || (!!base && settledJob(base))) && turnOf(job.id) !== look % ROUND
    const own = stands ? folder(job.id) : undefined, beside = stands && base ? folder(base.id) : ""
    const stamp = own !== undefined && beside !== undefined ? `${job.status}:${job.endedAt ?? ""}:${own}:${beside}` : ""
    const key = service.root + "\n" + job.id, had = stamp ? jobReads.get(key) : undefined
    read = had?.stamp === stamp ? had : { stamp }
    if (stamp) jobReads.set(key, read); else jobReads.delete(key)
    now.set(job.id, read)
    return read
  }
  return {
    /** A check set against the files of a job as they are now: of a job that has not ended, or was set against one that has not, those files can still be written. */
    verified: (job: ComputeJob) => { const got = (of(job).verified ??= verifiedScores(service, job)); if ((got.verification || got.stale) && open(job)) loose = true; return got },
    /** The score a job printed last. `threw` where its file could not be read, which the charts pass over. */
    local: (job: ComputeJob) => { const r = of(job); if (!settledJob(job)) loose = true; if (!r.local) { try { r.local = { score: lastLocalScore(job.metricsPath), threw: false } } catch { r.local = { threw: true } } } return r.local },
    check: (job: ComputeJob) => { const r = of(job); if (r.check === undefined) r.check = seenState<{ status: string; reason?: string }>(join(service.root, "jobs", job.id, "check-result.json")) ?? null; return r.check ?? undefined },
    /** The last line a job logged that says something, apart from its own error and the line that only gives the exit code. */
    tail: (job: ComputeJob) => {
      const r = of(job)
      if (!settledJob(job)) loose = true
      if (r.tail === undefined) r.tail = Bun.stripANSI(service.logs(job.id)).trim().split("\n").map(line => line.trim()).filter(line => /[\p{L}\p{N}]/u.test(line) && line !== job.error && !/^Command exited with code \d+\.?$/.test(line)).at(-1) ?? null
      return r.tail ?? undefined
    },
    /** Says that the files of these jobs were read directly. */
    files: (...of: Array<ComputeJob | undefined>) => { if (of.some(job => !job || !settledJob(job))) loose = true },
    loose: () => loose,
  }
}

/**
 * The charts of a conversation as they were last made, with the mark of what they were made from: the list of the
 * jobs (listMark: their records, and which of those that run have a worker), the folder of jobs (folderMark: a
 * check or a checker's result written), and the jobs the conversation's own commands submitted. While the mark
 * stands the charts are the ones held, and nothing is read.
 *
 * One thing has no mark: a job that has not ended can still write its log, the score it prints and its artifacts.
 * The charts read those of few jobs (the log of one whose check was refused, the artifacts of one a check was set
 * against), and where they did read them of a job that has not ended, they are not held at all (`loose`).
 *
 * They are made anew in any case once in `ROUND` looks, as each job is read anew once in `ROUND` of those (readsOf):
 * what something other than Rogue Scientist changed is found then.
 */
const heldCharts = new Map<string, { mark: string; looks: number; charts: ComputeCharts | undefined }>()
export function computeCharts(service: ComputeService, cwd: string, session: string, items: Item[]): ComputeCharts | undefined {
  if (!existsSync(join(cwd, ".roguescientist-compute"))) return
  const key = service.root + "\n" + cwd + "\n" + session
  // with no mark to go by (a folder just written, a list that cannot be read), the charts are made as they always were
  let mark: string | undefined
  try { const folder = folderMark(join(service.root, "jobs")); mark = folder === undefined ? undefined : `${service.listMark()}:${folder}:${[...submittedHere(items)].join()}` } catch { mark = undefined }
  const had = heldCharts.get(key)
  if (mark !== undefined && had && had.mark === mark && had.looks < ROUND) { had.looks++; return had.charts }
  const made = chartsNow(service, cwd, session, items)
  if (mark !== undefined && !made.loose) heldCharts.set(key, { mark, looks: 1, charts: made.charts }); else heldCharts.delete(key)
  return made.charts
}
/** The charts read from the jobs as they stand, and whether something was read that a job can still write with no mark of it (heldCharts). */
function chartsNow(service: ComputeService, cwd: string, session: string, items: Item[]): { charts: ComputeCharts | undefined; loose: boolean } {
  const jobs = service.listJobs(cwd).reverse()
  const read = readsOf(service, jobs)
  const owned = submittedHere(items)
  for (const job of jobs) if (job.sessionId === session) owned.add(job.id)
  const participants = new Set(owned)
  const groups = new Map<string, ComputeJob[]>()
  for (const job of jobs) {
    const plan = job.decision
    if (plan?.lead.session !== session) continue
    participants.add(job.id)
    participants.add(plan.baseline.job)
    const key = plan.baseline.job + "/" + plan.direction
    const group = groups.get(key) ?? []
    group.push(job)
    groups.set(key, group)
    owned.delete(job.id)
    owned.delete(plan.baseline.job)
  }

  const data = new Map<string, SourceData>(), panels: Panel[] = []
  let updated = 0
  // the layouts drawn are those of the best checked experiment that wrote them, and of two alike the later
  let packing: PackingPair | undefined, packingTime = -1, packingScore: number | undefined
  function add(panel: Panel, rows: Row[], mtime: number) {
    if (!rows.length) return
    panels.push(panel)
    data.set(panel.source, { more: 0, runs: [{ name: panel.title ?? "Score", table: {
      columns: Object.keys(rows[0]!), rows, files: 0, total: rows.length, cut: false, mtime,
    } }] })
  }
  // One chart for each way of counting (lower or higher is better), of every job a check confirmed, in the order the
  // jobs ended: the record goes on as one, whichever baseline a job was set against. A chart for each baseline was
  // 36 charts on the Board of one run, 14 of them of a single job (the ShareChat run, 2026-12-10).
  const drawn = new Map<"min" | "max", { rows: Array<{ at: number; score: number; note: string }>; seen: Set<string>; first?: { at: number; score: number; note: string }; mtime: number }>()
  const baselines = new Set([...groups.values()].map(trials => trials[0]!.decision!.baseline.job))
  for (const trials of groups.values()) {
    const id = trials[0]!.decision!.baseline.job
    const base = jobs.find(j => j.id === id)
    if (!base) continue
    const plan = trials[0]!.decision!
    const chart = drawn.get(plan.direction) ?? { rows: [], seen: new Set<string>(), mtime: 0 }
    drawn.set(plan.direction, chart)
    const baseAt = base.endedAt ?? base.createdAt
    chart.mtime = Math.max(chart.mtime, baseAt)
    if (!chart.seen.has(base.id)) {
      const baselineReceipt = read.verified(base).verification
      if (baselineReceipt && Number.isFinite(baselineReceipt.score)) { chart.seen.add(base.id); chart.rows.push({ at: baseAt, score: baselineReceipt.score, note: "Verified baseline: " + base.name }) }
      // the number the first baseline printed stands where no check has confirmed it yet: the chart begins with it
      else if (!chart.first || baseAt < chart.first.at) chart.first = { at: baseAt, score: plan.baseline.score, note: "Local baseline: " + base.name }
    }
    for (const trial of trials) {
      const at = trial.endedAt ?? trial.createdAt
      chart.mtime = Math.max(chart.mtime, at)
      if (trial.status !== "completed") continue
      const receipt = read.verified(trial).verification
      if (receipt && Number.isFinite(receipt.score)) {
        const best = packingScore === undefined || (plan.direction === "min" ? receipt.score < packingScore : receipt.score > packingScore)
          || (receipt.score === packingScore && trial.createdAt > packingTime)
        if (best && Object.keys(receipt.evidence).some(file => /\.csv$/i.test(file))) {
          read.files(trial, base)
          const candidate = service.artifacts(trial.id).filter(f => Object.hasOwn(receipt.evidence, f.path))
          const choice = choosePacking(service.artifacts(base.id), candidate, base.name, trial.name)
          if (choice) { packing = choice; packingTime = trial.createdAt; packingScore = receipt.score }
        }
        if (!chart.seen.has(trial.id)) { chart.seen.add(trial.id); chart.rows.push({ at, score: receipt.score, note: (baselines.has(trial.id) ? "Verified baseline: " : "Verified: ") + trial.name }) }
      }
    }
  }
  for (const [direction, chart] of drawn) {
    const ordered = [...chart.rows].sort((a, b) => a.at - b.at)
    // the first baseline's printed number is drawn only while no confirmed row is older than it
    if (chart.first && !ordered.some(row => row.at <= chart.first!.at)) ordered.unshift(chart.first)
    if (!ordered.length) continue
    updated = Math.max(updated, chart.mtime)
    add({ type: "score", title: "Verified scores of the jobs" + (drawn.size > 1 ? (direction === "min" ? " · lower is better" : " · higher is better") : ""),
      source: "compute:verified:" + direction, column: "score", goal: direction, baseline: ordered[0]!.score, x: "attempt", note: "note" },
      ordered.map((row, i) => ({ attempt: i + 1, score: row.score, note: row.note })), chart.mtime)
  }
  for (const job of jobs) {
    if (!owned.has(job.id) || job.decision || job.status !== "completed") continue
    const local = read.local(job)
    if (local.threw || local.score === undefined) continue // Checker metrics are attached to their subject instead.
    const receipt = read.verified(job).verification
    updated = Math.max(updated, job.endedAt ?? job.createdAt)
    if (receipt) {
      add({ type: "bars", title: "Verified score · " + job.name, source: "compute:" + job.id, value: "score", by: "job" },
        [{ job: job.name, score: receipt.score }], updated)
    }
  }
  // A score a job printed that no check confirmed is not drawn: a card of such numbers ("Local scores without
  // verification") stood on the Board beside the attempts and was asked about as of no value (2026-12-10). The job
  // is a row of the jobs, and its number counts once it is a row of the score file.
  const activity: string[] = []
  let classification: Classification | undefined
  for (const job of [...jobs].reverse()) {
    if (!participants.has(job.id)) continue
    const { verification, stale } = read.verified(job)
    const check = read.check(job)
    if (stale) activity.push(job.name + " · Needs verification again: checked artifact changed or is missing.")
    else if (verification) {
      if (!classification) {
        const base = job.decision ? jobs.find(b => b.id === job.decision!.baseline.job) : undefined
        read.files(job, ...(job.decision ? [base] : []))
        classification = checkedClassification(service.root, job, base, verification)
      }
      const scope = verification.coverage
      activity.push(job.name + " · Verified score " + verification.score + (scope
        ? "\n  " + scope.accepted + " of " + scope.total + " " + scope.unit + " accepted" + (scope.fallback === undefined ? "" : " · " + scope.fallback + " fallback")
        : "\n  Coverage not reported by checker"))
    } else if (job.status === "failed" || check?.status === "rejected") {
      const tail = read.tail(job)
      const reason = [...new Set([tail, check?.reason, job.error].filter(Boolean))].join(" · ").slice(0, 340)
      activity.push(job.name + " · Failed" + (reason ? ": " + reason : ""))
    } else activity.push(job.name + " · " + job.status + (check?.status === "verified" ? " · checker passed" : ""))
  }
  if (!panels.length && !activity.length) return { charts: undefined, loose: read.loose() }
  return { charts: { panels, data, activity, packing, classification, key: JSON.stringify([[...data], activity, packing?.key, classification]) }, loose: read.loose() }
}
