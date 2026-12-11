import { readFileSync, realpathSync, statSync } from "node:fs"
import { basename, join } from "node:path"
import { artifactsStillMatch } from "../research/verification-status"
import { childPath, readState, stateId } from "../compute/state"
import type { ComputeJob } from "../compute/types"
import { splitDelimited } from "./feed"

export interface Classification {
  model: string
  target: string
  idColumn: string
  labels: string[]
  counts: number[][]
  correct: number
  total: number
  missed: string[]
  fixed?: number
  regressed?: number
}
type Receipt = { verifier: string; score: number; evidence: Record<string, string>; coverage?: { accepted: number } }
const cached = new Map<string, Classification | undefined>()
const limit = 2 * 1024 * 1024

// Input rows can contain quoted commas, escaped quotes and embedded newlines.
function csv(path: string) {
  const text = readFileSync(path, "utf8").replace(/^\uFEFF/, "")
  const rows: string[][] = []
  let start = 0, quoted = false
  for (let i = 0; i <= text.length; i++) {
    if (text[i] === '"') {
      if (quoted && text[i + 1] === '"') i++
      else quoted = !quoted
    }
    if (!quoted && (i === text.length || text[i] === "\n")) {
      const line = text.slice(start, i).replace(/\r$/, "")
      if (line) rows.push(splitDelimited(line, ","))
      start = i + 1
    }
  }
  const header = rows.shift()
  if (quoted || !header || new Set(header).size !== header.length || rows.some(r => r.length !== header.length)) return
  return { header, rows }
}

function labelsById(table: ReturnType<typeof csv>, id: string, target: string) {
  if (!table) return
  const i = table.header.indexOf(id), t = table.header.indexOf(target)
  if (i < 0 || t < 0) return
  const result = new Map<string, string>()
  for (const row of table.rows) {
    const key = row[i]!, value = row[t]!
    if (!key.trim() || !value.trim() || result.has(key)) return
    result.set(key, value)
  }
  return result
}

export function classificationCounts(predictionPath: string, truthPath: string, baselinePath: string | undefined, model: string, score: number, accepted: number): Classification | undefined {
  const predictions = csv(predictionPath), truth = csv(truthPath)
  if (!predictions || !truth) return
  const common = predictions.header.filter(name => truth.header.includes(name))
  const ids = common.filter(name => /(?:^id$|_id$|Id$|ID$)/.test(name))
  const targets = common.filter(name => !ids.includes(name) && !/^(fold|fallback|weight)$/i.test(name))
  if (ids.length !== 1 || targets.length !== 1) return
  const idColumn = ids[0]!, target = targets[0]!
  const actual = labelsById(truth, idColumn, target), predicted = labelsById(predictions, idColumn, target)
  if (!actual || !predicted || !predicted.size || predicted.size !== accepted) return
  const base = baselinePath ? labelsById(csv(baselinePath), idColumn, target) : undefined
  const paired = base?.size === predicted.size && [...predicted.keys()].every(id => base.has(id))
  const labels = new Set<string>()
  let correct = 0, fixed = 0, regressed = 0
  const missed: string[] = []
  for (const [id, prediction] of predicted) {
    const label = actual.get(id)
    if (label === undefined) return
    labels.add(label); labels.add(prediction)
    if (labels.size > 12) return
    if (prediction === label) correct++
    else missed.push(id)
    if (paired && base.get(id) !== label && prediction === label) fixed++
    if (paired && base.get(id) === label && prediction !== label) regressed++
  }
  if (Math.abs(correct / predicted.size - score) > 1e-9) return
  const names = [...labels].sort(), counts = names.map(() => names.map(() => 0))
  for (const [id, prediction] of predicted) counts[names.indexOf(actual.get(id)!)]![names.indexOf(prediction)]!++
  return { model, target, idColumn, labels: names, counts, correct, total: predicted.size, missed,
    ...(paired ? { fixed, regressed } : {}) }
}

/** Only interpret held-out predictions when the checker's pinned labels reproduce the receipt. */
export function checkedClassification(root: string, job: ComputeJob, baseline: ComputeJob | undefined, receipt: Receipt) {
  if (!receipt.coverage?.accepted) return
  const predictions = Object.keys(receipt.evidence).filter(p => /^(?:validation|holdout|oof)(?:[_-]predictions)?\.csv$/i.test(basename(p)))
  if (predictions.length !== 1) return
  try {
    const checker = join(root, "jobs", stateId(receipt.verifier))
    const inputs = readState<Record<string, string>>(join(checker, "inputs.json"))
    if (!inputs) return
    const sources = Object.keys(inputs).filter(p => /^(?:train|truth|labels|validation_labels)\.csv$/i.test(basename(p)) && !Object.values(receipt.evidence).includes(inputs[p]!))
    if (sources.length !== 1) return
    const file = childPath(predictions[0]!), truthFile = childPath(sources[0]!)
    const pred = join(job.outputDir, file)
    const readable = (p: string) => { try { const s = statSync(p); return s.isFile() && s.size <= limit && realpathSync(p) === p ? s : undefined } catch { return } }
    // The labels the checker was given: its own copy while it has one, and the project's file once the copy is
    // removed with the job's end. Either is read only when its bytes are those the checker's inputs.json names.
    const input = [join(checker, "input"), realpathSync(job.project)].find(dir => readable(join(dir, truthFile)) && artifactsStillMatch(dir, { [truthFile]: inputs[truthFile]! }))
    if (!input || !readable(pred)) return
    const truth = join(input, truthFile)
    const base = baseline && join(baseline.outputDir, file), stat = base && readable(base)
    const key = JSON.stringify([job.id, baseline?.id, receipt, inputs[truthFile], stat && [stat.ino, stat.size, stat.ctimeMs]])
    if (!cached.has(key)) {
      if (cached.size >= 12) cached.delete(cached.keys().next().value!)
      cached.set(key, classificationCounts(pred, truth, stat ? base : undefined, job.name, receipt.score, receipt.coverage.accepted))
    }
    return cached.get(key)
  } catch { return }
}

export function classificationSummary(c: Classification) {
  return [`Classification check · ${c.model} · ${c.correct}/${c.total} correct`,
    `Predicted ${c.target} columns: ${c.labels.join(", ")}`,
    ...c.counts.map((row, i) => `Actual ${c.labels[i]}: ${row.join(", ")}`),
    ...(c.fixed === undefined ? [] : [`Against baseline: ${c.fixed} corrected, ${c.regressed} regressed`])]
}
