/**
 * Whether the exploration space places what was tried by what it tried, on a real run's record (src/board/space-check.ts).
 *
 *   bun tools/space-check.ts --db COPY/roguescientist.db --project FOLDER --lead SESSION [--embed]
 *
 * --db is a copy of the run's database (it is opened to write), --project the folder with its score file, --lead the
 * session of the agent that led it. By words alone nothing leaves the computer. --embed also asks the embedding
 * service the settings name (src/providers/embed.ts), and so sends every note, idea and task to it: only with the
 * owner's yes.
 *
 * Prints, for the tries and for the ideas of the research paths, how many lie nearest their own path's task.
 */
import { readScoreFile } from "../src/board/judge"
import { rowWriters } from "../src/board/provenance"
import { checkList, checkSpace, hybridSimilarity, ownParts, vectorSimilarity, withoutNames, wordsSimilarity, type CheckText, type SpaceCheck } from "../src/board/space-check"
import { spaceOf, spaceSummaryLines } from "../src/board/space"
import { collectSpacePoints } from "../src/collab/space"
import { Store } from "../src/store/db"

const arg = (name: string) => { const k = process.argv.indexOf(`--${name}`); return k > 0 ? process.argv[k + 1] : undefined }
const db = arg("db"), project = arg("project"), lead = arg("lead")
if (!db || !project || !lead) { console.error("bun tools/space-check.ts --db COPY/roguescientist.db --project FOLDER --lead SESSION [--embed]"); process.exit(2) }
const embed = process.argv.includes("--embed")

const store = new Store(db)
const tasks = new Map<string, string>()
const record = readScoreFile(project)
const { points } = collectSpacePoints(store, lead, record, { tasks, writers: rowWriters(project) })
const ofPaths = points.filter(p => p.sessionId && p.sessionId !== lead && p.path)
// the names of the research paths; the lead's own rows name no path of its own
const names = [...new Set(ofPaths.map(p => p.path))]
const plain = new Map([...tasks].filter(([, t]) => t.trim()).map(([s, t]) => [s, withoutNames(t, names)] as const))
const own = ownParts(plain)

/** The clauses of three words or more that stand in the texts of three paths or more: the words of a rule, not of an idea. */
const clausesOf = (text: string) => text.split(/(?<=[.;:])\s+/)
const keyOf = (c: string) => c.trim().toLowerCase().replace(/[.;:]+$/, "")
function withoutStock(texts: CheckText[]): CheckText[] {
  const seen = new Map<string, Set<string>>()
  for (const t of texts) for (const c of clausesOf(t.text)) if (keyOf(c).split(/\s+/).length >= 3) { const s = seen.get(keyOf(c)) ?? new Set(); s.add(t.sessionId); seen.set(keyOf(c), s) }
  return texts.map(t => ({ ...t, text: clausesOf(t.text).filter(c => (seen.get(keyOf(c))?.size ?? 0) < 3).join(" ") }))
}

const pct = (v: number) => `${(100 * v).toFixed(0)}%`.padStart(5)
const row = (label: string, c: SpaceCheck) => console.log(`  ${label.padEnd(48)} ${pct(c.first)} ${pct(c.three)}   ${c.mrr.toFixed(2)}`)
const { embedTexts } = embed ? await import("../src/providers/embed") : { embedTexts: undefined }
const { loadConfig } = embed ? await import("../src/config/config") : { loadConfig: undefined }

for (const kind of ["attempt", "idea"] as const) {
  const pts = ofPaths.filter(p => p.kind === kind && (kind === "idea" || p.rawNote?.trim()))
  if (!pts.length) continue
  const written: CheckText[] = pts.map(p => ({ sessionId: p.sessionId!, text: kind === "attempt" ? p.rawNote! : p.text }))
  const off = written.map(t => ({ ...t, text: withoutNames(t.text, names) }))
  const head = checkSpace(off, plain, all => wordsSimilarity(all))
  console.log(`\n${kind === "attempt" ? "Tries" : "Ideas"} of research paths, ${head.texts} of ${head.paths} paths (a guess finds its own task ${pct(head.chance).trim()})`)
  console.log(`  ${"".padEnd(48)} first  in 3   mean of 1/place`)
  row("words, notes as written (a name finds its task)", checkSpace(written, tasks, all => wordsSimilarity(all)))
  row("words, names off", head)
  const frequencies = new Map<string, number>()
  for (const t of plain.values()) frequencies.set(t, (frequencies.get(t) ?? 0) + 1)
  const unique = off.filter(t => plain.get(t.sessionId)?.trim() && frequencies.get(plain.get(t.sessionId)!) === 1)
  console.log(`  ${head.texts - unique.length} queries have a repeated task after removing names.`)
  if (unique.length && unique.length < head.texts) row("words, unambiguous queries, all tasks", checkSpace(unique, plain, wordsSimilarity))
  row("words, names off, against the task's own part", checkSpace(off, own, all => wordsSimilarity(all)))
  if (embed && embedTexts && loadConfig) {
    const bare = withoutStock(off)
    for (const [label, texts, key] of [["names off", off, plain], ["names off, against the task's own part", off, own], ["names and clauses of rules off", bare, plain]] as const) {
      const { all } = checkList(texts, key)
      const res = await embedTexts(all, { config: loadConfig().config, store })
      if (!res) { console.log("  no embedding service answered"); break }
      row(`${res.label}, ${label}`, checkSpace(texts, key, () => vectorSimilarity(res.vectors)))
      row(`hybrid(${res.label}), ${label}`, checkSpace(texts, key, a => hybridSimilarity(a, res.vectors)))
    }
  }
}
const t0 = performance.now()
const sp = spaceOf(points, { goal: record?.goal ?? "max" })
console.log(`\nLive space (${(performance.now() - t0).toFixed(0)} ms):`)
for (const line of spaceSummaryLines(sp)) console.log(`  ${line}`)
store.close()
