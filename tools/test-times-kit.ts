/**
 * How long the tests take, read from the report file Bun writes of a run (`bun test --reporter=junit`), and what a run
 * is read against: the earlier runs of the same machine. Plain functions, held by tests/test-times.test.ts; the
 * tool that runs the tests and prints this is tools/test-times.ts.
 *
 * Nothing here says a run failed for its time. A file is said to be slower only against its own earlier runs on the
 * same machine, and where those are too few to tell, that is what is said.
 */
import { span } from "../src/core/format"

export interface FileTime { file: string; seconds: number; tests: number; failed: number }
export interface TestTime { file: string; name: string; seconds: number }
export interface Report {
  /** The whole run by Bun's clock, which is more than its files added up: loading them, and what runs between tests. */
  seconds: number
  tests: number; failed: number; skipped: number
  files: FileTime[]
  cases: TestTime[]
}
/** One run as it is kept: a line of `.test-times/record.jsonl`. */
export interface Kept {
  at: string; commit: string; changed: boolean
  /** What the times of a run depend on beside the code: they are read only against runs with the same. */
  machine: string
  bun: string
  seconds: number; tests: number; failed: number
  files: Record<string, number>
}

const plain = (text: string) => text.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&")
const attrs = (text: string) => Object.fromEntries([...text.matchAll(/([\w:-]+)="([^"]*)"/g)].map(m => [m[1]!, plain(m[2]!)]))
const num = (v: string | undefined) => { const n = Number(v); return Number.isFinite(n) ? n : 0 }

/**
 * Bun's report: a suite for each file, suites inside it for each `describe`, and a case for each test. A file is a
 * suite directly under the top; its time is Bun's own figure for it.
 */
export function readReport(xml: string): Report {
  const out: Report = { seconds: 0, tests: 0, failed: 0, skipped: 0, files: [], cases: [] }
  let depth = 0, file: FileTime | undefined, open = false, counted = false
  for (const m of xml.matchAll(/<(\/?)(testsuites|testsuite|testcase|failure|error|skipped)\b([^>]*?)(\/?)>/g)) {
    const [, closing, tag, rest, self] = m, a = closing ? {} : attrs(rest!)
    if (tag === "testsuites") { if (!closing) out.seconds = num(a.time); continue }
    if (tag === "testsuite") {
      if (closing) { depth--; if (depth === 0) file = undefined; continue }
      if (depth === 0) { file = { file: a.file || a.name || "", seconds: num(a.time), tests: 0, failed: 0 }; out.files.push(file) }
      if (!self) depth++
      continue
    }
    if (tag === "testcase") {
      if (closing) { open = false; continue }
      out.cases.push({ file: file?.file ?? a.file ?? "", name: [a.classname, a.name].filter(Boolean).join(" > "), seconds: num(a.time) })
      out.tests++; if (file) file.tests++
      open = !self; counted = false
      continue
    }
    if (closing || !open) continue
    // a test that failed is counted once, also where its report holds a failure and an error
    if (counted) continue
    counted = true
    if (tag === "skipped") out.skipped++
    else { out.failed++; if (file) file.failed++ }
  }
  return out
}

/** What is kept of a run. */
export function keptOf(r: Report, about: { at: string; commit: string; changed: boolean; machine: string; bun: string }): Kept {
  return { ...about, seconds: r.seconds, tests: r.tests, failed: r.failed, files: Object.fromEntries(r.files.map(f => [f.file, f.seconds])) }
}

/** The lines of a record that can be read: a line that is cut or is something else is left out. */
export function readKept(text: string): Kept[] {
  return text.split("\n").flatMap(line => {
    if (!line.trim()) return []
    try {
      const k = JSON.parse(line) as Kept
      return k && typeof k.machine === "string" && typeof k.seconds === "number" && k.files && typeof k.files === "object" ? [k] : []
    } catch { return [] }
  })
}

/**
 * How many earlier runs of a file there have to be before it is called slower or faster. With one earlier run every
 * second file lies above it by chance, with two every third: no word is said on so little. From three on the count
 * is given with every file, so that the reader weighs it.
 *
 * And above every earlier run is not enough: with three earlier runs a file in four lies there by chance, by a
 * hundredth of a second. A file is slower where it lies above all of them by more than they differ among
 * themselves, which is the file's own measure of what an ordinary difference is, and no fixed number.
 */
export const ENOUGH = 3

export interface Against {
  /** Earlier runs of this machine. */
  runs: number
  /** Earlier runs of this machine that ran exactly these files: the whole is read against those. */
  whole: number[]
  /** A file above, or below, every earlier run of it by more than those differ among themselves, where they are enough to tell. */
  slower: Array<{ file: string; seconds: number; least: number; most: number; runs: number }>
  faster: Array<{ file: string; seconds: number; least: number; most: number; runs: number }>
  /** Where the record is too short for that: the differences against the last run that ran the file. */
  last: Array<{ file: string; seconds: number; before: number }>
  /** Files with an earlier run, and how many of them have enough earlier runs. */
  known: number; enough: number
}

/** A run read against the earlier runs of the same machine. */
export function against(now: Kept, earlier: Kept[]): Against {
  const same = earlier.filter(k => k.machine === now.machine), names = Object.keys(now.files).sort()
  const out: Against = { runs: same.length, whole: same.filter(k => Object.keys(k.files).sort().join("\n") === names.join("\n")).map(k => k.seconds), slower: [], faster: [], last: [], known: 0, enough: 0 }
  for (const file of names) {
    const seconds = now.files[file]!, before = same.flatMap(k => (typeof k.files[file] === "number" ? [k.files[file]!] : []))
    if (!before.length) continue
    out.known++
    if (before.length < ENOUGH) { out.last.push({ file, seconds, before: before.at(-1)! }); continue }
    out.enough++
    const least = Math.min(...before), most = Math.max(...before), row = { file, seconds, least, most, runs: before.length }
    if (seconds - most > most - least) out.slower.push(row); else if (least - seconds > most - least) out.faster.push(row)
  }
  out.slower.sort((a, b) => (b.seconds - b.most) - (a.seconds - a.most)); out.faster.sort((a, b) => (b.least - b.seconds) - (a.least - a.seconds))
  out.last.sort((a, b) => Math.abs(b.seconds - b.before) - Math.abs(a.seconds - a.before))
  return out
}

/** Seconds as they are read in a row: tenths under a minute, minutes and seconds above. */
export const secs = (s: number) => (s < 60 ? `${s.toFixed(1)}s` : span(Math.round(s) * 1000))
const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`
const share = (part: number, whole: number) => (whole > 0 ? `${Math.round((100 * part) / whole)}%` : "")
const range = (v: number[], as = secs) => { const a = Math.min(...v), b = Math.max(...v); return as(a) === as(b) ? as(a) : `${as(a)} to ${as(b)}` }
/** Hundredths, for a row whose figures read the same in tenths. */
const fine = (s: number) => (s < 60 ? `${s.toFixed(2)}s` : secs(s))

export interface Shown { files: number; cases: number; changes: number }
export const SHOWN: Shown = { files: 15, cases: 10, changes: 10 }

/** The headline, and what a run is read against, in sentences: the same for the terminal and for GitHub. */
export function headline(r: Report, machine: string): string {
  return `Test time: ${secs(r.seconds)} for ${count(r.tests, "test")} in ${count(r.files.length, "file")} on this machine (${machine}). ${r.failed ? `${count(r.failed, "test")} failed` : "None failed"}${r.skipped ? `, ${r.skipped} skipped` : ""}.`
}
export function againstSaid(now: Report, a: Against | undefined, shown = SHOWN): string[] {
  if (!a) return []
  if (!a.runs) return ["No earlier run is kept for this machine: there is nothing to read this one against."]
  const out: string[] = []
  out.push(a.whole.length
    ? `The whole took ${secs(now.seconds)}. The ${count(a.whole.length, "earlier run")} of the same files on this machine took ${range(a.whole)}.`
    : `No earlier run on this machine ran the same files, so the whole is read against nothing: each file is read against its own earlier runs.`)
  const row = (x: Against["slower"][number], word: string) => { const as = secs(x.seconds) === secs(word === "above" ? x.most : x.least) ? fine : secs; return `  ${x.file}: ${as(x.seconds)}, ${word} all ${x.runs} earlier runs (${range([x.least, x.most], as)})` }
  const by = "by more than those runs differ among themselves"
  if (a.slower.length) out.push(`Slower than in every earlier run, ${by}, ${count(a.slower.length, "file")}${a.slower.length > shown.changes ? `, the ${shown.changes} furthest above` : ""}:`, ...a.slower.slice(0, shown.changes).map(x => row(x, "above")))
  if (a.faster.length) out.push(`Faster than in every earlier run, ${by}, ${count(a.faster.length, "file")}${a.faster.length > shown.changes ? `, the ${shown.changes} furthest below` : ""}:`, ...a.faster.slice(0, shown.changes).map(x => row(x, "below")))
  if (a.enough && !a.slower.length && !a.faster.length) out.push(`No file lies outside its earlier runs ${by} (${count(a.enough, "file")} with ${ENOUGH} earlier runs or more).`)
  if (a.last.length) {
    out.push(`${a.enough ? `${count(a.last.length, "file")} ${a.last.length === 1 ? "has" : "have"}` : "Every file has"} fewer than ${ENOUGH} earlier runs on this machine, too few to tell a slower file from an ordinary one. The largest differences against the last run:`)
    out.push(...a.last.slice(0, shown.changes).map(x => `  ${x.file}: ${secs(x.seconds)}, was ${secs(x.before)}`))
  }
  return out
}

/** The rows of a run, as plain text for the terminal. */
export function said(r: Report, machine: string, a?: Against, shown = SHOWN): string[] {
  const files = [...r.files].sort((x, y) => y.seconds - x.seconds), cases = [...r.cases].sort((x, y) => y.seconds - x.seconds)
  const inFiles = files.reduce((n, f) => n + f.seconds, 0), rest = files.slice(shown.files)
  const out = [headline(r, machine), "", `The time of each file, longest first${rest.length ? ` (the ${shown.files} longest; --all gives every file)` : ""}:`]
  for (const f of files.slice(0, shown.files)) out.push(`  ${secs(f.seconds).padStart(8)}  ${share(f.seconds, r.seconds).padStart(4)}  ${f.file} (${count(f.tests, "test")}${f.failed ? `, ${f.failed} failed` : ""})`)
  if (rest.length) out.push(`  ${secs(rest.reduce((n, f) => n + f.seconds, 0)).padStart(8)}  ${share(rest.reduce((n, f) => n + f.seconds, 0), r.seconds).padStart(4)}  the other ${count(rest.length, "file")} together`)
  if (r.seconds - inFiles >= 0.05) out.push(`  ${secs(r.seconds - inFiles).padStart(8)}  ${share(r.seconds - inFiles, r.seconds).padStart(4)}  loading the files, and what runs between tests`)
  out.push("", `The tests that took longest${cases.length > shown.cases ? ` (${shown.cases} of ${cases.length.toLocaleString("en-US")})` : ""}:`)
  for (const c of cases.slice(0, shown.cases)) out.push(`  ${secs(c.seconds).padStart(8)}  ${c.file}: ${c.name}`)
  const read = againstSaid(r, a, shown)
  if (read.length) out.push("", "Against the earlier runs on this machine:", ...read)
  return out
}

/** The same rows as GitHub shows them on the page of a run. */
export function markdown(r: Report, machine: string, a?: Against, shown = SHOWN): string {
  const files = [...r.files].sort((x, y) => y.seconds - x.seconds), cases = [...r.cases].sort((x, y) => y.seconds - x.seconds)
  const inFiles = files.reduce((n, f) => n + f.seconds, 0), rest = files.slice(shown.files), cell = (t: string) => t.replace(/\|/g, "\\|")
  const out = ["## How long the tests took", "", headline(r, machine), "", "| File | Time | Share | Tests |", "|---|---:|---:|---:|"]
  for (const f of files.slice(0, shown.files)) out.push(`| \`${f.file}\` | ${secs(f.seconds)} | ${share(f.seconds, r.seconds)} | ${f.tests}${f.failed ? `, ${f.failed} failed` : ""} |`)
  if (rest.length) out.push(`| the other ${count(rest.length, "file")} together | ${secs(rest.reduce((n, f) => n + f.seconds, 0))} | ${share(rest.reduce((n, f) => n + f.seconds, 0), r.seconds)} | ${rest.reduce((n, f) => n + f.tests, 0)} |`)
  if (r.seconds - inFiles >= 0.05) out.push(`| loading the files, and what runs between tests | ${secs(r.seconds - inFiles)} | ${share(r.seconds - inFiles, r.seconds)} | |`)
  out.push("", "| The tests that took longest | Time |", "|---|---:|")
  for (const c of cases.slice(0, shown.cases)) out.push(`| \`${c.file}\`: ${cell(c.name)} | ${secs(c.seconds)} |`)
  const read = againstSaid(r, a, shown)
  if (read.length) out.push("", ...read.map(line => (line.startsWith("  ") ? `- ${line.trim()}` : `\n${line}`)))
  return out.join("\n") + "\n"
}

/** How long a run on GitHub waited for a machine: from when it was asked for to when its job began. */
export function waitedSaid(asked: string, began: string): string {
  const a = Date.parse(asked), b = Date.parse(began)
  if (!Number.isFinite(a) || !Number.isFinite(b) || b < a) return "How long this run waited for a machine could not be read."
  return `This run waited ${span(b - a)} for a machine before its job began.`
}

// Bun's options whose next word is their value, not a test to run (`--timeout 30000` in macos-checks.yml).
const TAKES_VALUE = new Set(["-t", "--test-name-pattern", "--timeout", "--preload", "--rerun-each", "--concurrency", "--max-concurrency", "--seed", "--path-ignore-patterns", "--reporter", "--reporter-outfile", "--coverage-dir", "--coverage-reporter"])

/**
 * Whether the words given to Bun name tests to run (a file or a folder), past its options and their values. `--bail`
 * takes a number only where one follows it: as a word with a value always, it hid the test file after a bare
 * `--bail`, and the run of one file was shown as dots (a review, 2026-12-17).
 */
export function namesTargets(args: readonly string[]): boolean {
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!
    if (TAKES_VALUE.has(a)) { i++; continue }
    if (a === "--bail") { if (/^\d+$/.test(args[i + 1] ?? "")) i++; continue }
    if (!a.startsWith("-")) return true
  }
  return false
}
