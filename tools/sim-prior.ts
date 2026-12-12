#!/usr/bin/env bun
/**
 * The Prior work page on a screen in about half a minute, with no real agent, no search of the web and no plan use.
 *
 *   bun tools/sim-prior.ts
 *   bun tools/sim-prior.ts --size 200x57
 *   bun tools/sim-prior.ts --state started     the survey still at work (default: ended)
 *
 * Rogue Scientist runs in a pseudo-terminal on a throwaway home with its simulated agents, and one of them is given a
 * task in the Laboratory. This script then writes a record of prior work into the project's folder as a literature
 * survey would have left it (searches, pages read, a note of each work with its authors, its year and its line of
 * work, and the survey as written; every work and every address is made up) and opens the page. It prints the
 * screen as it opens, with two lines of work shut and a list opened, with a work opened, and at two smaller sizes.
 *
 * What to look for: every row inside its width; what is established first; each line of work with the survey's
 * words above its works, the earliest work first; the opened work with its note, its address and where it is
 * kept; the lists of the record shut at the foot until a click.
 */
import { Database } from "bun:sqlite"
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { AGENTS_FOUND, buildFixtureHome } from "../tests/fixture-home"
const root = join(import.meta.dir, ".."), args = process.argv.slice(2)
const opt = (name: string) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined }
const home = realpathSync(mkdtempSync(join(tmpdir(), "roguescientist-simprior-")))
const { projects } = buildFixtureHome(home), cwd = projects.webshop!
appendFileSync(join(home, ".roguescientist/config.yaml"), "\ndefault_mode: laboratory\n")
const env: Record<string, string> = { HOME: home, ROGUESCIENTIST_HOME: join(home, ".roguescientist"), ROGUESCIENTIST_SIM_STANDINS: "1", ROGUESCIENTIST_SIM_SPEED: "2", ROGUESCIENTIST_SEARCH: "sim", SHELL: "/bin/dash" }
const out = mkdtempSync(join(tmpdir(), "roguescientist-simprior-out-"))
const size = opt("size") ?? "170x48", state = opt("state") === "started" ? "started" : "ended"
const steps = [
  { waitFor: AGENTS_FOUND }, { type: "find tighter packings of squares" }, { key: "enter" }, { wait: 9000 },
  { clickText: "Prior work", dx: 2 }, { waitFor: "pages read", timeout: 8000 }, { wait: 4000 }, { shot: "page" },
  // two lines of work shut and a list opened: the rows they free are the rows the list is seen in
  { clickText: "Packings built by hand", dx: 2 }, { wait: 500 }, { clickText: "Bounds and proofs", dx: 2 }, { wait: 500 }, { clickText: "All works by year", dx: 2 }, { wait: 800 }, { shot: "lists" },
  { type: "j" }, { wait: 800 }, { shot: "open" },
  { resize: [110, 36] }, { wait: 1500 }, { shot: "110x36" },
  { resize: [80, 30] }, { wait: 1500 }, { shot: "80x30" },
]
const shot = Bun.spawn(["bun", join(root, "tools/shot.ts"), "--size", size, "--out", out, "--cwd", cwd, "--quiet", "--script", JSON.stringify(steps), ...Object.entries(env).flatMap(([k, v]) => ["--env", `${k}=${v}`])], { stdout: "pipe", stderr: "pipe" })

let lead: string | undefined
for (let i = 0; i < 300 && !lead; i++) {
  await Bun.sleep(200)
  try { const db = new Database(join(env.ROGUESCIENTIST_HOME!, "roguescientist.db"), { readonly: true }); lead = (db.query("SELECT id FROM sessions WHERE parent_id IS NULL AND space = 'laboratory' ORDER BY created_at DESC LIMIT 1").get() as any)?.id; db.close() } catch { /* not there yet */ }
}
console.log("lead:", lead)
if (lead) {
  process.env.ROGUESCIENTIST_HOME = env.ROGUESCIENTIST_HOME
  const { Store } = await import("../src/store/db")
  const store = new Store(join(env.ROGUESCIENTIST_HOME!, "roguescientist.db"))
  const t0 = Date.now() - 24 * 60_000, at = (m: number) => t0 + Math.round(m * 60_000), survey = "ssimsurvey0001", path = "ssimpath00001"
  store.saveSession({ id: survey, title: "↳ prior-work · A literature survey", provider: "codex-cli", cwd, origin: "roguescientist", status: state === "started" ? "working" : "idle", createdAt: at(0), updatedAt: at(19), parentId: lead, space: "laboratory" })
  store.saveSession({ id: path, title: "↳ anneal-gaps · Run simulated annealing on the counts whose gap is widest", provider: "codex-cli", cwd, origin: "roguescientist", status: "idle", createdAt: at(21), updatedAt: at(23), parentId: lead, space: "laboratory" })
  store.close()
  const u = (p: string) => `https://example.org/${p}`
  const found = (names: Array<[string, string]>) => names.map(([title, p]) => ({ title, url: u(p) }))
  const all: Array<[string, string]> = [
    ["Packing unit squares in squares: a survey and new results", "survey/packing-unit-squares"], ["Improved packings of n unit squares for n = 37, 41, 50", "papers/improved-37-41-50"],
    ["Table of the best known packings, n = 1 to 324", "tables/best-known"], ["squarepack: annealing with rigid sub-blocks", "code/squarepack"],
    ["A lower bound for the wasted area in square packings", "papers/lower-bound-waste"], ["Notebook: tilted bands beat axis parallel rows from n = 50", "notebooks/tilted-bands"],
    ["Forum: has anyone reproduced the n = 41 record?", "forum/reproduce-41"], ["Efficient packing of unit squares in a large square", "papers/efficient-large"],
    ["Lecture notes on geometric packing", "notes/geometric-packing"], ["Square packing (encyclopedia entry)", "wiki/square-packing"],
    ["Blog: what I learned packing 17 squares", "blog/seventeen"], ["Benchmark set for rectangle packing solvers", "bench/rectangles"],
    ["Eleven unit squares in a square of side 3.8771", "papers/eleven-squares"], ["Optimality of the packings of 5 to 10 squares", "papers/optimal-5-to-10"],
  ]
  const kept = (name: string, ext = "txt") => `.roguescientist-research/prior-work/pages/example.org-${name}.${ext}`
  const hand = "Packings built by hand", bounds = "Bounds and proofs", search = "Search by computer", code = "Code that can be run"
  const rows: unknown[] = [
    { kind: "survey", at: at(0), by: survey, lead, state: "started", ends: at(60) },
    { kind: "search", at: at(0.4), by: survey, query: "packing unit squares in a square best known", through: "Simulated search", seconds: 6, found: found(all.slice(0, 6)), said: "A simulated search." },
    { kind: "page", at: at(1.1), by: survey, url: u("survey/packing-unit-squares"), title: all[0]![0], type: "text/html", chars: 151_835, links: 212, file: kept("survey-packing-unit-squares-1a2b3c4d") },
    { kind: "note", at: at(2.6), by: survey, url: u("survey/packing-unit-squares"), title: all[0]![0], authors: "Fielding", year: 2009, what: "survey", line: hand, does: "Collects the best known side for every n up to 100 with a figure of each packing, and says which are proved optimal: n = 1 to 10, 14 to 16, 24, 35 and the square numbers.", relates: "Takes the packing of 11 squares from Marsh 1979 and the proofs from Okafor and Lindqvist 2003.", claim: "Side 3.8771 for n = 11, found in 1979 and not improved since; not proved optimal.", score: 3.8771 },
    { kind: "page", at: at(3), by: survey, url: u("papers/eleven-squares"), title: all[12]![0], type: "text/html", chars: 12_404, links: 9, file: kept("papers-eleven-squares-0f1e2d3c") },
    { kind: "note", at: at(3.4), by: survey, url: u("papers/eleven-squares"), title: all[12]![0], authors: "Marsh", year: 1979, what: "paper", line: hand, does: "The packing of 11 squares that still stands: six squares straight and five tilted by about 40.18 degrees.", claim: "Side 3.877084 for n = 11.", score: 3.877084 },
    { kind: "search", at: at(3.6), by: survey, query: "unit squares packing simulated annealing code", through: "Simulated search", seconds: 5, found: found([all[3]!, all[5]!, all[10]!, all[11]!]), said: "A simulated search." },
    { kind: "page", at: at(3.8), by: survey, url: u("tables/best-known"), title: all[2]![0], type: "text/html", chars: 48_210, links: 330, file: kept("tables-best-known-5e6f7a8b") },
    { kind: "note", at: at(4.9), by: survey, url: u("tables/best-known"), title: all[2]![0], authors: "Ellery", year: 2026, what: "table of results", line: hand, does: "One row for each n with the side, who found it and when. Updated this year.", relates: "Continues the lists of Fielding 2009.", claim: "Side 3.8771 for n = 11; the latest change to any row below n = 60 is from 2019.", score: 3.8771 },
    { kind: "page", at: at(5.5), by: survey, url: u("code/squarepack"), title: all[3]![0], type: "text/html", chars: 9_412, links: 41, file: kept("code-squarepack-9c0d1e2f") },
    { kind: "note", at: at(6.7), by: survey, url: u("code/squarepack"), title: all[3]![0], authors: "squarepack contributors", year: 2024, what: "code", line: code, does: "Annealing that moves rigid blocks of squares and not single squares; restarts from the published layouts. The readme gives its side for n = 11 after one hour on a laptop.", relates: "Implements the moves of Tanaka and Brandt 2005.", claim: "Side 3.8790 for n = 11 after one hour.", score: 3.879 },
    { kind: "search", at: at(7.2), by: survey, query: "square packing lower bound wasted area", through: "Simulated search", seconds: 7, found: found([all[4]!, all[7]!, all[8]!, all[9]!, all[13]!]), said: "A simulated search." },
    { kind: "page", at: at(8), by: survey, url: u("papers/lower-bound-waste"), title: all[4]![0], type: "application/pdf", bytes: 412_233, file: kept("papers-lower-bound-waste-3a4b5c6d", "pdf") },
    { kind: "note", at: at(9.4), by: survey, url: u("papers/lower-bound-waste"), title: all[4]![0], authors: "Roth and Vaughan", year: 1978, what: "paper", line: bounds, does: "Proves that the wasted area grows at least like the square root of the side. Gives no packing." },
    { kind: "note", at: at(9.9), by: survey, url: u("papers/optimal-5-to-10"), title: all[13]![0], authors: "Okafor and Lindqvist", year: 2003, what: "paper", line: bounds, does: "Proves the known packings optimal for n = 5 to 10 and gives a lower bound of 3.789 for n = 11.", relates: "Leaves a gap of 0.088 to the packing of Marsh 1979.", claim: "Lower bound 3.789 for the side at n = 11." },
    { kind: "page", at: at(10.2), by: survey, url: u("notebooks/tilted-bands"), title: all[5]![0], type: "text/html", chars: 0, links: 0 },
    { kind: "search", at: at(11), by: survey, query: "n = 41 unit squares record reproduce fail", found: [], failed: "The simulated search failed, as asked." },
    { kind: "search", at: at(11.5), by: survey, query: "n = 41 unit squares record reproduced", through: "Simulated search", seconds: 5, found: found([all[6]!, all[1]!]), said: "A simulated search." },
    { kind: "page", at: at(12.3), by: survey, url: u("papers/improved-37-41-50"), title: all[1]![0], type: "text/html", chars: 83_079, links: 58, file: kept("papers-improved-37-41-50-7e8f9a0b") },
    { kind: "note", at: at(14), by: survey, url: u("papers/improved-37-41-50"), title: all[1]![0], authors: "Tanaka, Brandt and Osei", year: 2005, what: "paper", line: search, does: "Three new packings found by a search over tilted sub-blocks of 2 by 3 squares. The coordinates are in an appendix.", relates: "The first search by computer to beat a packing built by hand.", claim: "No result for n = 11: the paper is about n = 37, 41 and 50." },
    { kind: "page", at: at(15), by: survey, url: u("forum/reproduce-41"), title: all[6]![0], type: "text/html", chars: 6_120, links: 12, file: kept("forum-reproduce-41-2c3d4e5f") },
    ...(state === "ended" ? [{ kind: "survey", at: at(19), by: survey, lead, state: "ended", file: ".roguescientist-research/prior-work/survey.md" }] : []),
    ...(state === "ended" ? [
      { kind: "search", at: at(21.5), by: path, query: "rigid block annealing unit squares", through: "Simulated search", seconds: 5, found: found([all[3]!, all[11]!]), said: "A simulated search." },
      { kind: "note", at: at(23), by: path, url: u("code/squarepack"), replayed: "Ran it here for 20 minutes on 4 cores: side 3.8812 for n = 11, short of the 3.8790 its readme gives for an hour." },
    ] : []),
  ]
  const written = [
    "## What is established", "",
    "The smallest known side for 11 unit squares is **3.877084**, the packing of Marsh 1979 (read in the paper). Nobody has improved it in the years since (read in Fielding 2009 and in the table of Ellery 2026).",
    "It is not proved optimal: the best lower bound is 3.789 (Okafor and Lindqvist 2003, read in Fielding's account of it).", "",
    "## Lines of work", "",
    `### ${hand}`, "", "The oldest line. Marsh 1979 found the packing of 11 squares that still stands; Fielding 2009 collected the best packing for every count with a figure of each, and Ellery 2026 keeps that list current. No packing below n = 60 has changed since 2019.", "",
    `### ${bounds}`, "", "Roth and Vaughan 1978 bound the wasted area from below for large squares. Okafor and Lindqvist 2003 prove the packings of 5 to 10 squares optimal and leave a gap at 11.", "",
    `### ${search}`, "", "Tanaka, Brandt and Osei 2005 were the first to beat hand-built packings, at n = 37, 41 and 50, by moving tilted blocks of squares. They report nothing for n = 11.", "",
    `### ${code}`, "", "One repository implements the block moves and gives a side for n = 11 that is short of the known one.", "",
    "## Open in the literature", "", "- Whether 3.877084 is optimal for n = 11: the gap to the lower bound is 0.088.", "- Whether the n = 41 packing of 2005 holds: a forum thread reports a failed reproduction, with no reply from the authors.", "",
    "## Looked for and not found", "", "Machine learning on this problem (searched \"reinforcement learning unit squares packing\"), and any exact solver run for n = 11.", "",
    "## Could not be read", "", "The notebook on tilted bands: its page is drawn by scripts and held no text.",
  ].join("\n")
  const dir = join(cwd, ".roguescientist-research/prior-work")
  mkdirSync(join(dir, "pages"), { recursive: true })
  writeFileSync(join(dir, "record.jsonl"), rows.map(r => JSON.stringify(r)).join("\n") + "\n")
  if (state === "ended") writeFileSync(join(dir, "survey.md"), written + "\n")
  appendFileSync(join(cwd, "roguescientist-score.jsonl"), [{ score: 4, goal: "min", name: "side", note: "the baseline", noise: 0 }, { score: 3.8812, path: "anneal-gaps", note: "squarepack, 20 minutes" }].map(r => JSON.stringify(r)).join("\n") + "\n")
  console.log(`wrote ${rows.length} rows of prior work`)
}
const [err, code] = await Promise.all([new Response(shot.stderr).text(), shot.exited])
console.log("capture exit", code, err.slice(0, 600))
for (const name of ["page", "lists", "open", "110x36", "80x30", "timeout"]) { try { console.log(`\n===== ${name}\n` + readFileSync(join(out, `${name}.txt`), "utf8")) } catch {} }
console.log("home", home, "out", out)
console.log("pictures:", ["page", "lists", "open", "110x36", "80x30"].map(n => join(out, n + ".png")).join(" "))
