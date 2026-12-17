/**
 * `roguescientist score` command: atomic, locked, schema-validated appends to roguescientist-score.jsonl
 * and quick factual reading of the current score ledger.
 */
import { readScoreFile } from "../board/judge"
import { bestSteps, rowLabels } from "../board/score"
import { appendScoreRow, type ScoreRowInput } from "../board/score-write"
import { shareOf } from "../compute/share"
import { precise, preciseAll } from "../core/format"
import { SCORE_FILE } from "../core/name"
import { Store } from "../store/db"
import { directory, type Flags } from "./args"
import { Stop } from "./errors"
import { out, say } from "./output"

function parseScoreVal(raw: string): ScoreRowInput["score"] {
  const s = raw.trim().toLowerCase()
  if (s === "nan") return "nan"
  if (s === "inf" || s === "+inf" || s === "infinity" || s === "+infinity") return "inf"
  if (s === "-inf" || s === "-infinity") return "-inf"
  const n = Number(raw)
  if (!Number.isFinite(n)) throw new Stop(`--score must be a finite number (or nan, inf, -inf), not "${raw}".`, 2)
  return n
}

function parseNum(raw: string, name: string): number {
  const n = Number(raw)
  if (!Number.isFinite(n)) throw new Stop(`--${name} must be a finite number, not "${raw}".`, 2)
  return n
}

function strFlag(flags: Flags, name: string): string | undefined {
  return typeof flags[name] === "string" ? flags[name] : undefined
}

export async function scoreCommand(rest: string[], flags: Flags, json: boolean): Promise<number> {
  const cwd = directory(flags.cwd)
  const sub = rest[0]
  if (!sub || sub === "status") {
    if (rest.length > 1) throw new Stop(`roguescientist score takes "add" or "status", not "${rest.join(" ")}".`, 2)
    const read = readScoreFile(cwd)
    if (!read) {
      if (json) out(JSON.stringify({ exists: false, file: SCORE_FILE }) + "\n")
      else say(`No ${SCORE_FILE} in ${cwd}.`)
      return 0
    }
    const summary = {
      exists: true,
      file: SCORE_FILE,
      name: read.name,
      goal: read.goal,
      baseline: read.baseline,
      noise: read.noise,
      tried: read.tried,
      failed: read.failed,
      unscored: read.unscored,
      best: read.best ? { n: read.best.n, score: read.best.score, path: read.best.row.path, outside: read.best.outside } : undefined,
      own: read.own ? { n: read.own.n, score: read.own.score, path: read.own.row.path } : undefined,
    }
    if (json) { out(JSON.stringify(summary, null, 2) + "\n"); return 0 }
    const [score, own] = preciseAll([read.best?.score, read.own?.score])
    const best = read.best ? `best ${score} (row ${read.best.n}${read.best.row.path ? `, path ${read.best.row.path}` : ""}${rowLabels(read.best)})` : "no finite score yet"
    const meta = [read.name, read.goal ? `${read.goal} is better` : "", read.noise !== undefined ? `noise ${precise(read.noise)}` : ""].filter(Boolean)
    if (read.best?.outside) meta.push(`best made here: ${own || "none yet"}`)
    say(`${SCORE_FILE}: ${read.tried} ${read.tried === 1 ? "attempt" : "attempts"}, ${best}${meta.length ? ` (${meta.join(", ")})` : ""}.`)
    return 0
  }
  if (sub !== "add") throw new Stop(`roguescientist score takes "add" or "status", not "${sub}".`, 2)
  if (rest.length > 1) throw new Stop(`roguescientist score add takes options only (use --note "..." for text), got extra argument "${rest.slice(1).join(" ")}".`, 2)

  const scoreRaw = strFlag(flags, "score")
  const goalRaw = strFlag(flags, "goal")
  const baselineRaw = strFlag(flags, "baseline")
  const noiseRaw = strFlag(flags, "noise")
  const retractsRaw = strFlag(flags, "retracts")
  const extraRaw = strFlag(flags, "extra")
  const originRaw = strFlag(flags, "origin")

  let extra: Record<string, unknown> | undefined
  if (extraRaw !== undefined) {
    let parsed: unknown
    try { parsed = JSON.parse(extraRaw) } catch { throw new Stop("--extra must be valid JSON (an object).", 2) }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Stop("--extra must be a JSON object.", 2)
    extra = parsed as Record<string, unknown>
  }

  // Automatically infer `path` when invoked from inside a research path session unless explicitly provided.
  let pathVal = strFlag(flags, "path")
  if (pathVal === undefined) {
    const me = strFlag(flags, "as") ?? process.env.ROGUESCIENTIST_SESSION_ID
    if (me) {
      try {
        const store = new Store()
        try { pathVal = shareOf(store, me)?.share.path } finally { store.close() }
      } catch { /* standalone invocation without store */ }
    }
  }

  let retracts: number | undefined
  if (retractsRaw !== undefined) {
    const n = Number(retractsRaw)
    if (!Number.isInteger(n) || n < 1) throw new Stop(`--retracts must be a positive whole row number, not "${retractsRaw}".`, 2)
    retracts = n
  }

  const input: ScoreRowInput = {
    ...(scoreRaw !== undefined ? { score: parseScoreVal(scoreRaw) } : {}),
    ...(goalRaw !== undefined ? { goal: goalRaw as "min" | "max" } : {}),
    ...(strFlag(flags, "name") !== undefined ? { name: strFlag(flags, "name") } : {}),
    ...(baselineRaw !== undefined ? { baseline: parseNum(baselineRaw, "baseline") } : {}),
    ...(noiseRaw !== undefined ? { noise: parseNum(noiseRaw, "noise") } : {}),
    ...(pathVal !== undefined ? { path: pathVal } : {}),
    ...(strFlag(flags, "note") !== undefined ? { note: strFlag(flags, "note") } : {}),
    ...(originRaw !== undefined ? { origin: originRaw as "own" | "outside" | "reference" } : {}),
    ...(strFlag(flags, "source") !== undefined ? { source: strFlag(flags, "source") } : {}),
    ...(strFlag(flags, "breaks") !== undefined ? { breaks: strFlag(flags, "breaks") } : {}),
    ...(strFlag(flags, "job") !== undefined ? { job: strFlag(flags, "job") } : {}),
    ...(retracts !== undefined ? { retracts } : {}),
    ...(extra !== undefined ? { extra } : {}),
  }

  let added
  try { added = await appendScoreRow(cwd, input) }
  catch (e) { throw new Stop((e as Error).message, 2) }

  const read = readScoreFile(cwd)
  const steps = read ? bestSteps(read) : undefined
  const isBest = !!steps?.real.has(added.n)
  const nearMark = steps?.near.get(added.n)
  if (json) {
    out(JSON.stringify({
      n: added.n,
      row: added.row,
      isBest,
      withinNoise: !!nearMark,
      best: read?.best ? { n: read.best.n, score: read.best.score, outside: read.best.outside } : undefined,
      tried: read?.tried ?? 0,
    }, null, 2) + "\n")
    return 0
  }
  if (retracts !== undefined) {
    say(`Appended row ${added.n} to ${SCORE_FILE}: retracted row ${retracts}.`)
    return 0
  }
  if (typeof added.row.score === "number") {
    const current = read?.rows.find(row => row.n === added.n)
    const bestNote = isBest
      ? ` (new best${current ? rowLabels(current) : ""})`
      : nearMark
        ? ` (within the noise of the best ${precise(nearMark.score)} at row ${nearMark.n})`
        : read?.best
          ? ` (best is ${precise(read.best.score)} at row ${read.best.n}${rowLabels(read.best)})`
          : ""
    say(`Appended row ${added.n} to ${SCORE_FILE}: score ${precise(added.row.score)}${added.row.path ? `, path ${added.row.path}` : ""}${bestNote}.`)
    return 0
  }
  say(`Appended row ${added.n} to ${SCORE_FILE}.`)
  return 0
}
