#!/usr/bin/env bun
/**
 * Live view of a benchmark run:  bun bench/watch.ts [jobs-dir] [job ...]
 * Shows the score so far and, for each task that is running now, what the agent is doing.
 * With no job named it shows one job, the newest whose name contains "roguescientist". A run made in several jobs is
 * added up by naming them: each task then counts once, as the newest of those jobs had it.
 * Read-only: it only reads the result and transcript files Harbor and Rogue Scientist write.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { basename, join } from "node:path"

const [root = "/tmp/harbor-jobs", ...rest] = process.argv.slice(2).filter(a => !a.startsWith("--"))
const named = rest.map(a => basename(a)) // a job goes by its directory's name: a path to it, or the slash completion adds, is fine
const c = { dim: "\x1b[2m", bold: "\x1b[1m", green: "\x1b[32m", red: "\x1b[31m", yellow: "\x1b[33m", cyan: "\x1b[36m", off: "\x1b[0m" }
const cols = () => process.stdout.columns ?? 120
const cut = (s: string, n: number) => (s.length > n ? s.slice(0, Math.max(0, n - 1)) + "…" : s)
const width = (s: string) => s.replace(/\x1b\[[0-9;]*m/g, "").length // as shown: colour codes take no room
const json = (p: string) => { try { return JSON.parse(readFileSync(p, "utf8")) } catch { return undefined } }
const age = (ms: number) => { const s = Math.round(ms / 1000); return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m${String(s % 60).padStart(2, "0")}s` }

function tailLines(path: string, n: number): any[] {
  if (!existsSync(path)) return []
  const text = readFileSync(path, "utf8").trimEnd()
  return text.split("\n").slice(-n).flatMap(l => { try { return [JSON.parse(l)] } catch { return [] } })
}
function describe(e: any): string {
  if (e.type === "tool") return `${e.status === "ok" ? c.dim + "✓" : e.status === "error" ? c.red + "✗" : c.yellow + "…"}${c.off} ${e.title ?? e.tool}`
  if (e.type === "assistant") return `${c.cyan}says${c.off} ${String(e.text ?? "").replace(/\s+/g, " ")}`
  if (e.type === "notice") return `${c.yellow}note${c.off} ${e.text}`
  if (e.type === "result") return `${c.bold}turn ${e.reason}${c.off}`
  if (e.type === "user") return `${c.dim}task${c.off} ${String(e.text ?? "").replace(/\s+/g, " ")}`
  return e.type
}

function frame(): string {
  const out: string[] = []
  // every job in the directory by name, the one whose directory changed last (it does when a trial starts) at the end
  const jobs = existsSync(root) ? readdirSync(root).filter(d => existsSync(join(root, d, "config.json"))).sort((a, b) => statSync(join(root, a)).mtimeMs - statSync(join(root, b)).mtimeMs) : []
  // The job's own name says whether it is a Rogue Scientist job, never the path that leads to it. Unasked, only the newest
  // one is shown: older jobs can be parts of the same run or earlier runs, and adding them up gave a score no run had.
  const shown = named.length ? jobs.filter(j => named.includes(j)) : jobs.filter(j => /roguescientist/i.test(j)).slice(-1)
  // a trial's directory is "<task>__<id>"; only the id Harbor adds at the end is cut, the task's name can hold "__" too
  const trials = shown.flatMap((job, at) => readdirSync(join(root, job)).filter(d => d.includes("__")).map(d => ({ at, name: d.replace(/__[A-Za-z0-9]+$/, ""), dir: join(root, job, d) })))
  // a task that ran in more than one of the shown jobs counts once: as the newest of them had it, with every attempt made there
  const newest = new Map<string, number>()
  for (const t of trials) newest.set(t.name, Math.max(newest.get(t.name) ?? 0, t.at))
  const counted = trials.filter(t => newest.get(t.name) === t.at)
  let pass = 0, fail = 0, errored = 0
  const running: { name: string; dir: string }[] = []
  const finished: string[] = []
  for (const { name, dir } of counted) {
    const r = json(join(dir, "result.json"))
    if (!r || (!r.verifier_result && !r.exception_info && !r.finished_at)) { running.push({ name, dir }); continue }
    // The reward decides, as it does in Harbor's score: a task can pass although the agent ran into its time limit.
    // What went wrong is shown beside it. It is an error only when it left no reward, or one Harbor does not count.
    const reward = r.verifier_result?.rewards?.reward, graded = typeof reward === "number" && r.reward_valid !== false
    const why = r.exception_info ? ` ${c.dim}${r.exception_info.exception_type}${c.off}` : ""
    if (graded && reward >= 1) { pass++; finished.push(`${c.green}✓${c.off} ${name}${why}`) }
    else if (graded || !r.exception_info) { fail++; finished.push(`${c.red}✗${c.off} ${name}${why}`) }
    else { errored++; finished.push(`${c.yellow}!${c.off} ${name}${why}`) }
  }
  const total = pass + fail + errored, repeats = trials.length - counted.length
  const missing = named.filter(n => !jobs.includes(n)), others = named.length ? [] : jobs.filter(j => !shown.includes(j))
  const nothing = named.length ? "none of the jobs named is here" : others.length ? "no job here has roguescientist in its name" : "no runs yet"
  out.push(`${c.bold}${shown.every(j => /roguescientist/i.test(j)) ? "Rogue Scientist benchmark" : "Benchmark"}${c.off}  ${c.dim}${shown.join(", ") || nothing}${c.off}`)
  out.push(`${c.green}${pass} passed${c.off}  ${c.red}${fail} failed${c.off}  ${c.yellow}${errored} errors${c.off}  ${c.dim}of ${total} finished${total ? ` · ${Math.round((pass / total) * 100)}% so far` : ""} · ${running.length} running${c.off}`)
  // nothing is left out without saying so
  if (repeats) out.push(`${c.dim}${repeats} earlier ${repeats === 1 ? "trial is" : "trials are"} not counted: the same task ran again in a later job${c.off}`)
  if (missing.length) out.push(`${c.yellow}not found in ${root}: ${missing.join(", ")}${c.off}`)
  if (others.length) out.push(`${c.dim}${others.length} ${shown.length ? "other " : ""}${others.length === 1 ? "job here is" : "jobs here are"} not counted: ${others.slice(-4).reverse().join(", ")}${others.length > 4 ? ` and ${others.length - 4} older` : ""}. To show another job, or add several up as one run: bun bench/watch.ts ${root} <job> [<job> ...]${c.off}`)
  out.push("")
  for (const r of running) {
    const log = join(r.dir, "agent/roguescientist.jsonl")
    const started = statSync(r.dir).mtimeMs
    out.push(`${c.bold}▶ ${r.name}${c.off}  ${c.dim}${age(Date.now() - started)}${existsSync(log) ? ` · last activity ${age(Date.now() - statSync(log).mtimeMs)} ago` : " · setting up the container"}${c.off}`)
    for (const e of tailLines(log, 6)) out.push("   " + cut(describe(e), cols() - 4 + 9))
    out.push("")
  }
  out.push(`${c.dim}finished:${c.off}`)
  const per = Math.max(1, Math.floor(cols() / 34))
  for (let i = 0; i < finished.length; i += per) out.push("  " + finished.slice(i, i + per).map(f => f + " ".repeat(Math.max(2, 34 - width(f)))).join(""))
  out.push("", `${c.dim}refreshes every 2s · Ctrl+C to leave (the benchmark keeps running)${c.off}`)
  return out.join("\n")
}

const once = process.argv.includes("--once")
if (once) { console.log(frame()); process.exit(0) }
process.stdout.write("\x1b[?25l")
process.on("SIGINT", () => { process.stdout.write("\x1b[?25h\n"); process.exit(0) })
for (;;) { process.stdout.write("\x1b[H\x1b[2J" + frame()); await new Promise(r => setTimeout(r, 2000)) }
