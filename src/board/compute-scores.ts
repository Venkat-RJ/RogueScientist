import { existsSync } from "node:fs"
import { join } from "node:path"
import type { ComputeService } from "../compute/service"
import type { ComputeJob } from "../compute/types"
import { readState } from "../compute/state"
import { lastLocalScore } from "../compute/metrics"
import type { Item } from "../core/types"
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

/** Older standalone jobs have no lead ID. A submit result identifies them in the transcript. */
function submittedHere(items: Item[]) {
  const ids = new Set<string>()
  for (const item of items) {
    if (item.kind !== "tool" || !item.output) continue
    const command = item.command ?? JSON.stringify(item.input ?? item.title)
    if (!/\bcompute\s+submit\b/.test(command)) continue
    for (const match of item.output.matchAll(/^(job-[a-f0-9]{16})\tqueued\t/gm)) ids.add(match[1]!)
    // A JSON submission result can be surrounded by other output from the same command.
    for (const match of item.output.matchAll(/"id"\s*:\s*"(job-[a-f0-9]{16})"[^{}]*"provider"[^{}]*"runtimeId"/g)) ids.add(match[1]!)
  }
  return ids
}

export function computeCharts(service: ComputeService, cwd: string, session: string, items: Item[]): ComputeCharts | undefined {
  if (!existsSync(join(cwd, ".roguescientist-compute"))) return
  const jobs = service.listJobs(cwd).reverse()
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
      const baselineReceipt = verifiedScores(service, base).verification
      if (baselineReceipt && Number.isFinite(baselineReceipt.score)) { chart.seen.add(base.id); chart.rows.push({ at: baseAt, score: baselineReceipt.score, note: "Verified baseline: " + base.name }) }
      // the number the first baseline printed stands where no check has confirmed it yet: the chart begins with it
      else if (!chart.first || baseAt < chart.first.at) chart.first = { at: baseAt, score: plan.baseline.score, note: "Local baseline: " + base.name }
    }
    for (const trial of trials) {
      const at = trial.endedAt ?? trial.createdAt
      chart.mtime = Math.max(chart.mtime, at)
      if (trial.status !== "completed") continue
      const receipt = verifiedScores(service, trial).verification
      if (receipt && Number.isFinite(receipt.score)) {
        const best = packingScore === undefined || (plan.direction === "min" ? receipt.score < packingScore : receipt.score > packingScore)
          || (receipt.score === packingScore && trial.createdAt > packingTime)
        if (best && Object.keys(receipt.evidence).some(file => /\.csv$/i.test(file))) {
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
    let score: number | undefined
    try { score = lastLocalScore(job.metricsPath) } catch { continue }
    if (score === undefined) continue // Checker metrics are attached to their subject instead.
    const receipt = verifiedScores(service, job).verification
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
    const { verification, stale } = verifiedScores(service, job)
    const check = readState<{ status: string; reason?: string }>(join(service.root, "jobs", job.id, "check-result.json"))
    if (stale) activity.push(job.name + " · Needs verification again: checked artifact changed or is missing.")
    else if (verification) {
      if (!classification) classification = checkedClassification(service.root, job, job.decision ? jobs.find(b => b.id === job.decision!.baseline.job) : undefined, verification)
      const scope = verification.coverage
      activity.push(job.name + " · Verified score " + verification.score + (scope
        ? "\n  " + scope.accepted + " of " + scope.total + " " + scope.unit + " accepted" + (scope.fallback === undefined ? "" : " · " + scope.fallback + " fallback")
        : "\n  Coverage not reported by checker"))
    } else if (job.status === "failed" || check?.status === "rejected") {
      const tail = Bun.stripANSI(service.logs(job.id)).trim().split("\n")
        .map(line => line.trim()).filter(line => /[\p{L}\p{N}]/u.test(line) && line !== job.error && !/^Command exited with code \d+\.?$/.test(line)).at(-1)
      const reason = [...new Set([tail, check?.reason, job.error].filter(Boolean))].join(" · ").slice(0, 340)
      activity.push(job.name + " · Failed" + (reason ? ": " + reason : ""))
    } else activity.push(job.name + " · " + job.status + (check?.status === "verified" ? " · checker passed" : ""))
  }
  if (!panels.length && !activity.length) return
  return { panels, data, activity, packing, classification, key: JSON.stringify([[...data], activity, packing?.key, classification]) }
}
