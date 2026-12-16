import { realpathSync } from "node:fs"
import { join } from "node:path"
import { metricRows, lastLocalScore } from "../compute/metrics"
import { compareScores } from "../compute/trial"
import type { ComputeJob } from "../compute/types"
import { projectReceipts } from "./release-state"
import { ComputeService } from "../compute/service"
import { fileDigest } from "../compute/input-manifest"
import { readState, seenState, touchFolder, writeState } from "../compute/state"

import { checkedCoverage, artifactsStillMatch, type Coverage } from "./verification-status"

interface Verification { coverage?: Coverage; verifier: string; score: number; evidence: Record<string, string> }
const compute = () => new ComputeService()
export function verifiedScores(service: ComputeService, job: ComputeJob) {
  // read from disk only when it was written anew (seenState): the Board asks of every job of its conversation once a second. For reading only.
  const read = (id: string) => seenState<Verification>(join(service.root, "jobs", id, "verification.json")) ?? null
  const issued = read(job.id)
  const stale = !!issued && !artifactsStillMatch(job.outputDir, issued.evidence)
  const verification = stale ? null : issued
  const base = job.decision && verification ? service.job(job.decision.baseline.job) : null
  const baselineReceipt = base && read(base.id)
  const baseline = base && baselineReceipt && artifactsStillMatch(base.outputDir, baselineReceipt.evidence) ? baselineReceipt : null
  if (!job.decision || !baseline || !verification) return { verification, stale }
  return { verification, verifiedComparison: {
    baselineScore: baseline.score, baselineVerifier: baseline.verifier, candidateVerifier: verification.verifier,
    ...compareScores(baseline.score, verification.score, job.decision.direction),
  } }
}

export async function evidence(id: string) {
  const service = compute(), job = service.job(id)
  const directory = join(service.root, "jobs", job.id)
  const artifacts: Record<string, string> = Object.create(null)
  for (const file of service.artifacts(id)) artifacts[file.path] = await fileDigest(file.absolutePath)
  return { job, inputs: readState<Record<string, string>>(join(directory, "inputs.json")) ?? null, artifacts,
    releases: projectReceipts(job.project).filter(r => r.jobId === id),
    localMetrics: metricRows(job.metricsPath), ...verifiedScores(service, job) }
}

export async function verifyRun(id: string, verifier: string) {
  const service = compute(), subject = service.job(id), checker = service.job(verifier)
  if (subject.project !== checker.project || id === verifier) throw new Error("Choose a separate checker from the same project.")
  const resultPath = join(service.root, "jobs", checker.id, "check-result.json")
  // what the Board draws of the jobs is drawn again when the folder of jobs says something was written (touchFolder)
  try {
    const receipt = await attachVerification(id, verifier)
    writeState(resultPath, { subject: id, status: "verified" })
    return receipt
  } catch (error) {
    writeState(resultPath, { subject: id, status: "rejected", reason: error instanceof Error ? error.message : String(error) })
    throw error
  } finally { touchFolder(join(service.root, "jobs")) }
}

/**
 * Which of the subject's files a check is of, among those the checker staged (`staged`: name and hash). That a file
 * was staged does not say it was read: a checker that staged a.csv and b.csv and scored a.csv gave b.csv, which
 * scores 0 by the same calculation, a.csv's score of 1 in a request to send it out (a review, 2026-12-16).
 *
 * One file, or several that hold the same bytes, is the file checked. Of several that differ, the one the checker's
 * metric names in "subjectFile" is, with its copies, where it is among those staged. Where it names none, nothing is
 * verified, and that is said.
 */
export function checkedOf(staged: Record<string, string>, subjectFile: unknown): Record<string, string> {
  const names = Object.keys(staged).sort(), differ = new Set(Object.values(staged)).size
  if (differ <= 1) return staged
  const named = typeof subjectFile === "string" ? subjectFile.trim() : ""
  if (!named) throw new Error(`${AMBIGUOUS_CHECK} The bytes the checker staged are those of ${names.length} files of the subject (${names.join(", ")}), which hold ${differ} different contents, and its metric names none of them. Stage the one file that was checked, or name it in the metric as "subjectFile".`)
  const hash = staged[named]
  if (hash === undefined) throw new Error(`${AMBIGUOUS_CHECK} The checker's metric names "${named}" as the file it checked, and that is none of the subject's files it staged (${names.join(", ")}).`)
  return Object.fromEntries(Object.entries(staged).filter(([, h]) => h === hash))
}
/** How a check that cannot be given to one file is refused. */
export const AMBIGUOUS_CHECK = "Nothing was verified: which file the score is of cannot be told."

async function attachVerification(id: string, verifier: string) {
  if (id === verifier) throw new Error("Choose a separate verification job.")
  const [subject, proof] = await Promise.all([evidence(id), evidence(verifier)])
  if (subject.job.project !== proof.job.project || [subject, proof].some(s => s.job.status !== "completed")) throw new Error("Choose two completed jobs from the same project.")
  const metric = proof.localMetrics.find(r => r.subjectJob === id && r.scoreKind === "verified_local" && typeof r.score === "number" && Number.isFinite(r.score))
  if (!metric || !proof.inputs) throw new Error("The verification job must emit a verified_local metric naming the subjectJob and stage the artifact it checked.")
  const staged = Object.fromEntries(Object.entries(subject.artifacts).filter(([, hash]) => Object.values(proof.inputs!).includes(hash)))
  if (!Object.keys(staged).length) throw new Error("No subject artifact matches the bytes staged by the verifier.")
  const matches = checkedOf(staged, metric.subjectFile)
  const coverage = checkedCoverage(metric.coverage)
  if (metric.coverage !== undefined && !coverage) throw new Error("Invalid verified coverage. Check accepted, total, fallback and unit.")
  const record = { verifier, ...(coverage ? { coverage } : {}), score: Number(metric.score), evidence: matches }
  const root = compute().root
  writeState(join(root, "jobs", id, "verification.json"), record)
  touchFolder(join(root, "jobs"))
  return record
}
export function experiments(cwd: string) {
  const service = compute()
  const receipts = projectReceipts(cwd)
  return service.listJobs(realpathSync(cwd)).map(job => ({
    id: job.id, name: job.name, provider: job.provider, status: job.status, error: job.error,
    ...(job.decision ? { decision: job.decision, outcome: job.outcome ?? null } : {}),
    local: lastLocalScore(job.metricsPath, true) ?? null,
    ...verifiedScores(service, job),
    releases: receipts.filter(r => r.jobId === job.id),
    artifacts: service.artifacts(job.id).map(f => f.path),
  }))
}
