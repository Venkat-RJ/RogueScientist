import { Database } from "bun:sqlite"
import { realpathSync } from "node:fs"
import { lastLocalScore } from "./metrics"
import { dbPath } from "../store/paths"
import type { ComputeJob, ComputeResource, TrialDecision, TrialOutcome } from "./types"

export interface TrialPlan {
  session: string
  helpers: string[]
  modelReason: string
  machineReason: string
  baseline: string
  direction: "min" | "max"
}

/** Resolve identities and the baseline before the candidate runs. */
export function trialDecision(plan: TrialPlan, project: string, baseline: ComputeJob, machine: ComputeResource): TrialDecision {
  if (!plan || !["min", "max"].includes(plan.direction) || !Array.isArray(plan.helpers) ||
      typeof plan.session !== "string" || !plan.helpers.every(id => typeof id === "string" && id.length > 0) ||
      typeof plan.modelReason !== "string" || !plan.modelReason.trim() || typeof plan.machineReason !== "string" || !plan.machineReason.trim())
    throw new Error("A trial needs a min/max direction, helper session IDs (or []), modelReason and machineReason.")
  if (baseline.id !== plan.baseline || baseline.project !== project || baseline.status !== "completed") throw new Error("Choose a completed baseline job from this project.")
  const score = lastLocalScore(baseline.metricsPath)
  // Said with what counts and what does not: a lead named its checker job, whose score is of the kind verified_local,
  // and read Rogue Scientist's source for four steps to find out why it was refused (a live run, 2026-12-08).
  if (score === undefined) throw new Error(`The baseline job ${baseline.id} wrote no local score: a row with a finite "score" in its ROGUESCIENTIST_METRICS_FILE, with no scoreKind or scoreKind "local". The verified_local score of a checker does not count here. Name the job that produced the baseline itself.`)
  if (machine.status !== "available") throw new Error("The selected machine is unavailable.")
  const db = new Database(dbPath(), { readonly: true })
  try {
    const lookup = db.query("SELECT id, provider, model, cwd, parent_id FROM sessions WHERE id = ?")
    const identity = (id: string, parent: string | null) => {
      const row = lookup.get(id) as {id: string; provider: string; model: string | null; cwd: string; parent_id: string | null} | null
      if (!row || row.parent_id !== parent || realpathSync(row.cwd) !== project) throw new Error("The trial must identify its lead and that lead's helper sessions in this project.")
      return { session: row.id, provider: row.provider, model: row.model }
    }
    const lead = identity(plan.session, null)
    return { recordedAt: Date.now(), lead, helpers: [...new Set(plan.helpers)].map(id => identity(id, lead.session)), modelReason: plan.modelReason.trim(),
      machineReason: plan.machineReason.trim(), machine, baseline: { job: baseline.id, score }, direction: plan.direction }
  } finally { db.close() }
}

export function trialOutcome(job: ComputeJob, decision: TrialDecision): TrialOutcome {
  if (job.status !== "completed") return { status: "unscored", reason: job.error ?? job.status }
  try {
    const score = lastLocalScore(job.metricsPath)
    if (score === undefined) return { status: "unscored", reason: "No finite local score was reported." }
    return compareScores(decision.baseline.score, score, decision.direction)
  } catch { return { status: "unscored", reason: "Invalid metrics file." } }
}

export function compareScores(baseline: number, score: number, direction: "min" | "max"): Exclude<TrialOutcome, { status: "unscored" }> {
  const improvement = direction === "min" ? baseline - score : score - baseline
  return { status: improvement > 0 ? "improved" : improvement < 0 ? "worse" : "tied", score, improvement }
}
