/**
 * The commands agents run during research: ideas, paths, path end, lines, directions, think, survey, spent and goal.
 */
import { realpathSync } from "node:fs"
import { sep } from "node:path"
import { goalStands, type KeptSaved } from "../board/keep"
import { bestScore } from "../board/goal"
import { endless, goneOf, paceRound, paceWith } from "../board/plateau"
import { spentOf, spentSaid } from "../board/spent"
import { machineNow, standsIdle } from "../compute/now"
import { ComputeService } from "../compute/service"
import { limitWords, stillReached } from "../core/limits"
import { agentMark } from "../core/marks"
import { MANAGER_TITLE, OWN_START } from "../core/name"
import type { Provider } from "../core/types"
import { Store } from "../store/db"
import { Stop, start } from "./errors"
import { err, out, quoted, say } from "./output"

/**
 * What roguescientist goal says of jobs and machines to one that reads them (readsMachines in compute/share): how
 * many jobs run or wait and on which machines, and which machines stand idle.
 */
export function machineLines(running: Array<{ provider: string }>, idle?: string): string[] {
  const by = new Map<string, number>()
  for (const j of running) by.set(j.provider, (by.get(j.provider) ?? 0) + 1)
  return [running.length ? `Jobs running or waiting now: ${running.length} (${[...by].map(([p, n]) => `${p} ${n}`).join(", ")}).` : "No Rogue Scientist job runs now.", ...(idle ? [idle] : [])]
}

const two = (n: number) => String(n).padStart(2, "0")
/** A time as the person's own clock shows it. */
export const stamp = (ms: number) => { const d = new Date(ms); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}` }
/**
 * roguescientist goal: how the goal stands, for the agent that asks from a shell of its own. Read from what the keeper
 * wrote down (the "kept:" record) and from the files of compute, so it opens nothing but the database.
 */
/** roguescientist path end NAME: the one that leads ends a research path that would otherwise go on (collab/helpers.ts). */
/**
 * One question to an agent that only thinks, answered in this process and printed. The person saw, 2026-12-09, of
 * the services with a small free allowance, that models used only to carry out experiments do not bring all the
 * difference there is between them. A research path is hundreds of replies; this is one. The one that leads asks
 * when it wants a view, and gets it where it asked: nothing is sent to anyone.
 */
export async function think(words: string[], o: { as?: string; model?: string; cwd: string }): Promise<number> {
  const core = start({ cwd: o.cwd })
  const { lab } = core
  try {
    lab.store.writable()
    await lab.refreshProviders()
    const all = lab.modelChoices()
    const line = (p: Provider) => { const ids = lab.modelsFor(p.id, "think"); return `${p.id} (${p.name}${ids.length ? `; models: ${ids.join(", ")}` : ""})` }
    const thinkers = all.filter(p => lab.thinksOnly(p.id))
    const listed = thinkers.length ? `Kept for thinking here: ${thinkers.map(line).join(", ")}.` : "No agent is kept for thinking here (the settings thinks_only, research_roles and model_roles)."
    const name = (words[0] ?? "").trim().toLowerCase()
    if (!name) { say(listed); say('One question to one of them: roguescientist think AGENT "question"'); return 0 }
    const question = words.slice(1).join(" ").trim() || (process.stdin.isTTY ? "" : (await Bun.stdin.text()).trim())
    if (!question) throw new Stop('Say the question: roguescientist think AGENT "question"', 2)
    const p = all.find(x => x.id === name) ?? all.find(x => x.name.toLowerCase() === name)
    if (!p) { err(`No agent ${quoted(words[0]!)} can be asked here. ${listed}\n`); return 2 }
    // the person's setting: one that is given paths and no thinking, or is not used in research, is not asked
    if (!lab.mayThink(p.id)) { err(`${p.id} is not asked to think here, by the person's setting (${lab.standOf(p.id) === "off" ? "it is not used in research" : "it is given research paths only"}). ${listed}\n`); return 2 }
    const models = (lab.models.get(p.id) ?? [])
    if (o.model && models.length && !models.some(m => m.id === o.model)) { err(`${p.id} has no model ${quoted(o.model)}. Its models: ${models.map(m => m.id).join(", ")}.\n`); return 2 }
    // the person's setting for one model: asked on another of its models, the agent answers
    if (o.model && !lab.mayThink(p.id, o.model)) { err(`${p.id} is not asked to think on ${quoted(o.model)} here, by the person's setting (${lab.mayResearch(p.id, o.model) ? "that model is given research paths only" : "that model is not used in research"}). Its models that are asked: ${lab.modelsFor(p.id, "think").join(", ")}.\n`); return 2 }
    // with no model named: the first the person named for its thinking that may think, and else its usual model,
    // or the first that may think where the usual one may not
    const mine = lab.thinkModels(p.id).find(id => lab.mayThink(p.id, id) && (!models.length || models.some(m => m.id === id)))
    const model = o.model ?? mine ?? lab.usualFor(p.id, "think") ?? (models.find(m => m.default) ?? models[0])?.id
    // recorded under the conversation that asked, where there is one: it is seen there as what it is, and is no path
    const me = o.as ?? process.env.ROGUESCIENTIST_SESSION_ID
    const parent = me && lab.store.session(me) ? me : undefined
    const s = lab.createSession({
      target: { provider: p.id, ...(model ? { model } : {}) }, cwd: o.cwd, title: `↳ think-${p.id} · ${question.replace(/\s+/g, " ").slice(0, 60)}`,
      ...(parent ? { parentId: parent } : {}), role: "helper", permissionMode: "read-only", thinks: true,
    })
    // the question ends as every question to a mind from outside does, so that what it names, and what it thought of
    // and left out, are kept as rows: one that led asked three times for "one line", and answers of up to 20,000
    // characters were one row each (a live run, 2026-12-11)
    const { DIRECTION_FORM } = await import("../board/directions")
    const end = await lab.ask(s.record.id, `${question}\n\n${DIRECTION_FORM}`, { source: "collab", from: parent ? (lab.providers.get(lab.store.session(parent)?.provider ?? "")?.name ?? "the one that leads") : "you" })
    try { lab.flush() } catch { /* the answer is printed all the same */ }
    const answer = (end.output ?? "").trim()
    // what the service said of its allowance with this answer, as a fact beside the answer
    const used = (lab.limits.get(p.id)?.windows ?? []).filter(w => Number.isFinite(w.usedPercent)).map(w => `${Math.round(w.usedPercent)}% of its ${w.name} allowance`)
    if (end.reason === "completed" && answer) { out(answer + "\n"); if (used.length) err(`${p.name} says ${used.join(" and ")} is used.\n`); return 0 }
    err(`${p.name}${model ? ` (${model})` : ""} gave no answer${end.error ? `: ${end.error.replace(/[.\s]+$/, "")}` : end.reason !== "completed" ? `: the turn ended as ${end.reason}` : ""}.\n`)
    return 1
  } finally { await core.shutdown().catch(() => {}) }
}
export async function pathEnd(words: string[], as: string | undefined): Promise<number> {
  const { pathEndedKey, pathNamed, sharesOf, standing } = await import("../compute/share")
  if (words[0] !== "end" || !words[1]) throw new Stop('Say which path: roguescientist path end NAME "why".', 1)
  const store = new Store()
  try {
    const me = as ?? process.env.ROGUESCIENTIST_SESSION_ID
    const leads = standing(store, me).leads
    if (!leads) throw new Stop(me ? "Only the conversation that leads work in the Laboratory ends its paths." : "Rogue Scientist cannot tell which conversation this is. Add --as with your conversation's id.", 1)
    const found = pathNamed(store, leads, words[1])
    if (!found) throw new Stop(`No path named "${words[1]}" was started by this conversation. Its paths: ${sharesOf(store, leads).map(x => x.share.path).join(", ") || "none yet"}.`, 1)
    const why = words.slice(2).join(" ").replace(/\s+/g, " ").trim().slice(0, 300)
    store.set(pathEndedKey(found.sessionId), { at: Date.now(), ...(why ? { why } : {}) })
    const row = store.sessions(1000).find(r => r.id === found.sessionId)
    const atWork = row?.status === "working" || row?.status === "waiting"
    say(atWork ? `"${found.share.path}" ends with the turn it is in: it reports and is asked for nothing further.` : `"${found.share.path}" is not at work now, and is asked for nothing further.`)
    return 0
  } finally { store.close() }
}
/**
 * roguescientist survey ["what to look for"]: the one that leads asks for a literature survey (prior/survey.ts) when it
 * judges that it needs one, and says what it wants looked at. The ask is written where the window reads it
 * (surveyAsked in src/boot.ts), and the window starts the survey. Alone, it says how the survey of this project stands.
 */
export async function survey(words: string[], as: string | undefined): Promise<number> {
  const { standing } = await import("../compute/share")
  const { readRows, surveyOf, SURVEY_FILE } = await import("../prior/store")
  const { recordHas, surveyWantedKey } = await import("../prior/survey")
  const { PATH_MINUTES } = await import("../core/handoff")
  const { clockAt } = await import("../core/format")
  const store = new Store()
  try {
    const me = as ?? process.env.ROGUESCIENTIST_SESSION_ID
    const leads = standing(store, me).leads
    const cwd = (leads ? store.sessions(1000).find(r => r.id === leads)?.cwd : undefined) ?? process.cwd()
    let rows: ReturnType<typeof readRows> = []
    try { rows = readRows(cwd) } catch { /* no record yet */ }
    const now = surveyOf(rows)
    const stands = !now ? "No literature survey has been made in this project."
      : now.state === "started" ? `A literature survey is at work since ${clockAt(now.began)}${now.ends ? `, until ${clockAt(now.ends)} at the latest` : ""}: its report reaches the agent that leads when it ends.`
      : now.state === "ended" ? `The literature survey started at ${clockAt(now.began)} ended at ${clockAt(now.at)}. It is kept at ${SURVEY_FILE}.`
      : `The literature survey started at ${clockAt(now.began)} brought no survey${now.why ? `: ${now.why}` : ""}.`
    const focus = words.join(" ").replace(/\s+/g, " ").trim()
    if (!focus) { say([stands, recordHas(rows), 'To ask for one: roguescientist survey "what to look for".'].filter(Boolean).join(" ")); return 0 }
    if (process.env.ROGUESCIENTIST_SURVEY === "off") throw new Stop("Literature surveys are switched off here (ROGUESCIENTIST_SURVEY=off).", 1)
    if (!leads) throw new Stop(me ? "Only the conversation that leads work in the Laboratory asks for a literature survey." : "Rogue Scientist cannot tell which conversation this is. Add --as with your conversation's id.", 1)
    if (now?.state === "started") throw new Stop(stands, 1)
    store.set(surveyWantedKey(leads), { at: Date.now(), focus: focus.slice(0, 800) })
    say(`Asked. Rogue Scientist starts the literature survey as your turn goes on, on your agent and model: it searches the web for what is published on this, reads the works and notes each in the project's record, ${PATH_MINUTES} minutes at most. Nothing waits for it, and its report reaches you when it ends.`)
    return 0
  } finally { store.close() }
}
/** When the goal that is open for a conversation began, from what the window wrote down: a command is another process. */
function goalSince(store: Store, leadId: string): number | undefined {
  try { const since = store.get<{ since?: number } | null>(`kept:${leadId}`, null)?.since; return typeof since === "number" ? since : undefined } catch { return undefined }
}
/**
 * roguescientist paths, roguescientist path NAME [all]: how every research path of this work stands, and what one of them has
 * reported. Reports are kept in the record and sent to nobody (collab/reports.ts): this is where they are read.
 */
export async function pathsNow(words: string[], as: string | undefined, json: boolean): Promise<number> {
  const { standing } = await import("../compute/share")
  const { pathLine, pathReports, pathsNow: read } = await import("../collab/reports")
  const { readScoreFile } = await import("../board/judge")
  const { rowWriters } = await import("../board/provenance")
  const store = new Store()
  try {
    const me = as ?? process.env.ROGUESCIENTIST_SESSION_ID, st = standing(store, me)
    const leadId = st.leads ?? st.held?.share.lead
    if (!leadId) throw new Stop(me ? "This conversation leads no research paths and is on none." : "Rogue Scientist cannot tell which conversation this is. Add --as with your conversation's id.", 1)
    const cwd = store.sessions(1000).find(r => r.id === leadId)?.cwd
    let score: ReturnType<typeof readScoreFile>
    try { score = cwd ? readScoreFile(cwd) : undefined } catch { score = undefined }
    // whose a row is, by who was writing when it came, and when the open goal began: a path named like an earlier one
    // is said with its own rows, and one from before the goal as that
    const all = read(store, leadId, score, cwd ? rowWriters(cwd) : undefined), now = Date.now(), since = goalSince(store, leadId)
    const words0 = words[0]?.trim().toLowerCase()
    if (!words.length || (words0 === "all" && words.length === 1 && !all.some(p => p.path === "all"))) {
      if (json) { out(JSON.stringify({ paths: all }, null, 2) + "\n"); return 0 }
      if (!all.length) { say("No research path has been started yet."); return 0 }
      const atWork = all.filter(p => p.atWork)
      say(`${all.length === 1 ? "1 research path" : `${all.length} research paths`}, ${atWork.length} at work. What a path reports is kept here and sent to nobody: roguescientist path NAME gives it.`)
      // those at work, then those that ended within the hour, newest first: the rest are counted, and "roguescientist paths all" lists them
      const ended = all.filter(p => !p.atWork).reverse(), lately = words0 === "all" ? ended : ended.filter(p => now - p.last < 60 * 60_000)
      for (const p of [...atWork, ...lately]) say(`- ${pathLine(p, now, since)}`)
      if (lately.length < ended.length) say(`And ${ended.length - lately.length} that ended more than an hour ago: roguescientist paths all lists them.`)
      return 0
    }
    const name = words[0]!.trim().toLowerCase(), found = all.findLast(p => p.path === name && p.atWork) ?? all.findLast(p => p.path === name)
    if (!found) throw new Stop(`No path named "${words[0]}" was started here. The paths: ${[...new Set(all.map(p => p.path))].join(", ") || "none yet"}.`, 1)
    if (json) { out(JSON.stringify(found, null, 2) + "\n"); return 0 }
    for (const line of pathReports(found, words[1] === "all", now, since)) say(line)
    return 0
  } finally { store.close() }
}
/** roguescientist directions [aside NAME "why" | done NAME "what it showed" | add NAME "what would be tried"]: what minds from outside named, and what became of each (board/directions.ts). */
export async function directionsNow(words: string[], as: string | undefined, json: boolean): Promise<number> {
  const { standing } = await import("../compute/share")
  const { addOwn, directionsFor, setAside } = await import("../collab/directions")
  const { directionRow, directionsText } = await import("../board/directions")
  const store = new Store()
  try {
    const me = as ?? process.env.ROGUESCIENTIST_SESSION_ID, st = standing(store, me)
    // the one that leads hears minds from outside before its first path, so it is asked for itself where it leads none yet
    const leadId = st.leads ?? st.held?.share.lead ?? me
    if (!leadId) throw new Stop("Rogue Scientist cannot tell which conversation this is. Add --as with your conversation's id.", 1)
    if (words[0] === "aside" || words[0] === "done") {
      const done = words[0] === "done"
      const name = words[1]?.trim(), why = words.slice(2).join(" ").trim()
      if (!name || !why) throw new Stop(done ? 'Say which direction and what it showed: roguescientist directions done NAME "what it showed".' : 'Say which direction and why: roguescientist directions aside NAME "why".', 2)
      if (st.held) throw new Stop(done ? "Only the conversation that leads answers a direction. A research path takes one up when its request says from=\"NAME\"." : "Only the conversation that leads sets a direction aside.", 1)
      const row = setAside(store, leadId, name, why, Date.now(), done)
      if (!row) throw new Stop(`No direction is named "${name}" here. roguescientist directions lists them.`, 1)
      if (json) out(JSON.stringify(row)); else say(directionRow(row))
      return 0
    }
    if (words[0] === "add") {
      const name = words[1]?.trim(), said = words.slice(2).join(" ").trim()
      if (!name || !said) throw new Stop('Say the direction in two to five words and what would be tried: roguescientist directions add NAME "what would be tried".', 2)
      if (st.held) throw new Stop("Only the conversation that leads adds a direction. A research path says what it is about to try with roguescientist ideas.", 1)
      const added = addOwn(store, leadId, name, said)
      if (!added) throw new Stop(`"${name}" has no word that could name a direction.`, 2)
      if (json) out(JSON.stringify(added.row)); else say(added.had ? `A row says this already: ${directionRow(added.row)}` : directionRow(added.row))
      return 0
    }
    if (words.length) throw new Stop(`roguescientist directions takes no "${words[0]}". roguescientist help directions says what it takes.`, 2)
    const rows = directionsFor(store, leadId)
    if (json) { out(JSON.stringify({ directions: rows })); return 0 }
    for (const line of directionsText(rows)) say(line)
    return 0
  } finally { store.close() }
}
/** roguescientist lines [NAME]: the research paths in lines of work and their semantic exploration space (board/lines.ts, board/space.ts). */
export async function linesNow(name: string | undefined, as: string | undefined, json: boolean): Promise<number> {
  const { standing } = await import("../compute/share")
  const { linePaths } = await import("../collab/lines")
  const { linesOf, linesText } = await import("../board/lines")
  const { collectSpacePoints } = await import("../collab/space")
  const { NOVELTY_CUT, NOVELTY_METHOD } = await import("../board/novelty")
  const { spaceOf, spaceSummaryLines } = await import("../board/space")
  const { embedTexts } = await import("../providers/embed")
  const { loadConfig } = await import("../config/config")
  const { readScoreFile } = await import("../board/judge")
  const { rowWriters, seenTimes } = await import("../board/provenance")
  const store = new Store()
  try {
    const me = as ?? process.env.ROGUESCIENTIST_SESSION_ID, st = standing(store, me)
    const leadId = st.leads ?? st.held?.share.lead
    if (!leadId) throw new Stop(me ? "This conversation leads no research paths and is on none." : "Rogue Scientist cannot tell which conversation this is. Add --as with your conversation's id.", 1)
    const cwd = store.sessions(1000).find(r => r.id === leadId)?.cwd
    let score: ReturnType<typeof readScoreFile>
    try { score = cwd ? readScoreFile(cwd) : undefined } catch { score = undefined }
    const writers = cwd ? rowWriters(cwd) : undefined
    const all = linesOf(linePaths(store, leadId, score, undefined, writers))
    if (name && !json) {
      const lines = linesText(all, name, undefined, store.get<{ known?: number } | null>(`kept:${leadId}`, null)?.known)
      if (lines.length === 1) throw new Stop(lines[0]!, 1)
      for (const line of lines) say(line)
      return 0
    }
    const collected = collectSpacePoints(store, leadId, score, { writers, seen: cwd ? seenTimes(cwd, { watched: true }) : undefined })
    let emb: Awaited<ReturnType<typeof embedTexts>>
    if (collected.points.length) {
      try { emb = await embedTexts(collected.points.map(p => p.text), { config: loadConfig().config, store }) } catch { /* offline fallback */ }
    }
    const space = spaceOf(collected.points, { goal: collected.goal, vectors: emb?.vectors, spaceLabel: emb?.label })
    if (json) {
      out(JSON.stringify({
        paths: all.paths.map((p, i) => ({ name: p.name, line: all.lines[all.lineOf[i]!]!.name, started: p.started, atWork: p.atWork, rows: p.rows, improved: p.improved, nearest: all.nearest[i] !== undefined ? all.paths[all.nearest[i]!]!.name : undefined })),
        lines: all.lines.map(l => ({ ...l, paths: l.paths.map(i => all.paths[i]!.name) })),
        rows: all.rows,
        space: {
          spaceLabel: space.spaceLabel,
          attempts: space.attempts,
          ideas: space.ideas,
          spread: space.spread,
          noveltyMethod: NOVELTY_METHOD, noveltyCut: NOVELTY_CUT,
          noveltyTrend: space.noveltyTrend,
          basins: space.basins.map(b => ({ label: b.label, attempts: b.attempts, ideas: b.ideas, newBests: b.newBests, status: b.status, own: b.own, paths: b.paths.map(p => p.name) })),
          models: space.models,
        },
      }, null, 2) + "\n")
      return 0
    }
    let known: number | undefined
    try { known = store.get<{ known?: number } | null>(`kept:${leadId}`, null)?.known } catch { /* said without it */ }
    const text = linesText(all, name, undefined, known)
    if (name && text.length === 1) throw new Stop(text[0]!, 1)
    for (const line of text) say(line)
    if (!name && space.points.length) {
      say("")
      for (const line of spaceSummaryLines(space)) say(line)
    }
    return 0
  } finally { store.close() }
}
/** roguescientist ideas: a path says what it is about to try and is shown what the others are on (collab/ideas.ts). */
export async function ideasNow(words: string, as: string | undefined, json: boolean): Promise<number> {
  const { addIdea, closeLine, ideaLines, ideasOf, leadOf, saidNotRun, semanticClosest } = await import("../collab/ideas")
  const { embedTexts } = await import("../providers/embed")
  const { loadConfig } = await import("../config/config")
  const { shareOf } = await import("../compute/share")
  const { readScoreFile } = await import("../board/judge")
  const { rowFacts, rowSaid } = await import("../board/score")
  const { precise } = await import("../core/format")
  const store = new Store()
  try {
    const real = (dir: string) => { try { return realpathSync(dir)}  catch { return dir}  }
    const here = real(process.cwd()), now = Date.now(), text = words.replace(/\s+/g, " ").trim().slice(0, 300)
    const me = as ?? process.env.ROGUESCIENTIST_SESSION_ID
    const rows = store.sessions(1000)
    // the work this is said in: that of the conversation that asks, or else the one led from this directory
    const mine = me ? leadOf(store, me) : undefined
    const leadId = mine?.leadId ?? rows.filter(r => !r.parentId && !r.runId && (here === real(r.cwd) || here.startsWith(real(r.cwd) + sep))).sort((a, b) => b.createdAt - a.createdAt)[0]?.id
    if (!leadId) throw new Stop("No conversation works in this directory.", 1)
    if (text) {
      if (!me || !mine) throw new Stop("Rogue Scientist cannot tell which conversation this is. Add --as with your conversation's id (it is in your task).", 1)
      const row = rows.find(r => r.id === me)
      const path = mine.own ? "" : shareOf(store, me)?.share.path ?? /^↳\s*([^·]+?)\s*·/.exec(row?.title ?? "")?.[1] ?? me
      const all = addIdea(store, leadId, { from: me, path, text, at: now, ...(row ? { agent: row.model || row.provider } : {}) })
      const others = ideaLines(all, now, { not: me, each: 2 })
      // What is close to it: an idea another path said, or a row of the score file, said as the row stands (rowSaid).
      // Until 2026-12-16 every such row was "measured ... (score N)": one that was taken back with its number and no
      // word of why, and a note with no score as "score NaN". `closeRows` holds the same rows as facts, for --json.
      let close: string[] = [], closeRows: Array<ReturnType<typeof rowFacts>> = []
      try {
        const written = (readScoreFile(rows.find(r => r.id === leadId)?.cwd ?? process.cwd())?.rows ?? []).filter(r => String(r.row.path ?? "") !== path && typeof r.row.note === "string")
          .map(r => ({ who: `row ${precise(r.n)} by ${r.row.path ? `path "${r.row.path}"` : "the agent that leads"}`, text: String(r.row.note), result: rowSaid(r), row: rowFacts(r) }))
        const said = all.filter(i => i.from !== me).map(i => ({ who: i.path ? `said by path "${i.path}"` : "said by the agent that leads", text: i.text }))
        const pool: Array<{ who: string; text: string; result?: string; row?: ReturnType<typeof rowFacts> }> = [...written, ...said]
        let vectors: Array<Float32Array | undefined> | undefined
        try {
          const cfg = loadConfig().config
          if (pool.length) {
            const emb = await embedTexts([text, ...pool.map(o => o.text)], { config: cfg, store })
            vectors = emb?.vectors
          }
        } catch { /* stay offline */ }
        const near = semanticClosest(text, pool, { vectors })
        close = near.map(closeLine); closeRows = near.flatMap(o => (o.row ? [o.row] : []))
      } catch { /* noted without it */ }
      // how many it has said since it last started an experiment, counting the jobs of the sub agents it brought in
      let unrun: string | undefined
      try {
        const kin = new Map(rows.map(r => [r.id, r.parentId]))
        const under = (id: string | undefined) => { for (let x = id, n = 0; x && n < 8; x = kin.get(x) ?? undefined, n++) if (x === me) return true; return false }
        const last = new ComputeService().listJobs().filter(j => under(j.sessionId)).reduce<number | undefined>((most, j) => (most === undefined || j.createdAt > most ? j.createdAt : most), undefined)
        unrun = saidNotRun(all, me, last, now)
      } catch { /* noted without it */ }
      if (json) out(JSON.stringify({ noted: { path, text }, close, rows: closeRows, ...(unrun ? { unrun } : {}), others: all.filter(i => i.from !== me) }, null, 2) + "\n")
      else { say(`Noted${path ? ` for path "${path}"` : ""}: ${text}`); if (unrun) say(unrun); if (close.length) { say("Close to yours, already said or in the score file:"); for (const l of close) say("  " + l)}  if (others.length) { say("The others are on:"); for (const l of others) say("  " + l)}  else say("No other path has said an idea yet.")} 
      return 0
    }
    const all = ideasOf(store, leadId)
    if (json) out(JSON.stringify({ ideas: all }, null, 2) + "\n")
    else if (all.length) for (const l of ideaLines(all, now)) say(l)
    else say('No path has said an idea yet. roguescientist ideas "what you are about to try" notes one.')
    return 0
  } finally { store.close()} 
}
/** What the research of this directory has used so far (src/board/spent.ts): of the conversation that leads here and every one below it. */
export async function spentNow(json: boolean): Promise<number> {
  const store = new Store()
  try {
    const real = (dir: string) => { try { return realpathSync(dir) } catch { return dir } }
    const here = real(process.cwd()), own = process.env.ROGUESCIENTIST_SESSION_ID, all = store.sessions(1_000_000)
    // the conversation that leads: the one this command was run from, or the one above it, or the latest in this directory
    let lead = all.find(r => r.id === own)
    for (const seen = new Set<string>(); lead?.parentId && !seen.has(lead.id); ) { seen.add(lead.id); const up = all.find(r => r.id === lead!.parentId); if (!up) break; lead = up }
    lead ??= all.filter(r => !r.parentId && !r.runId && (here === real(r.cwd) || here.startsWith(real(r.cwd) + sep))).sort((a, b) => b.updatedAt - a.updatedAt)[0]
    if (!lead) { if (json) out(JSON.stringify({ spent: null }, null, 2) + "\n"); else say("No conversation of Rogue Scientist has worked in this directory."); return 0 }
    const service = new ComputeService()
    let jobs: ReturnType<ComputeService["listJobs"]> = []
    try { jobs = service.listJobs(lead.cwd) } catch { /* said without the jobs */ }
    const k = store.get<KeptSaved | null>(`kept:${lead.id}`, null)
    const now = spentOf(store, lead.id, { jobs, resources: service.lastDiscovered(24 * 3_600_000), since: k?.since, gone: goneOf(store), nameOf: provider => agentMark(provider).short })
    if (!now) { say("Nothing is recorded of this conversation yet."); return 0 }
    if (json) out(JSON.stringify(now, null, 2) + "\n")
    else out(spentSaid(now).join("\n") + "\n")
    return 0
  } finally { store.close() }
}
export async function goalNow(json: boolean, as?: string, cwd?: string): Promise<number> {
  const store = new Store()
  try {
    const real = (dir: string) => { try { return realpathSync(dir) } catch { return dir } }
    const here = real(cwd ?? process.cwd()), now = Date.now()
    const me = as ?? (cwd ? undefined : process.env.ROGUESCIENTIST_SESSION_ID)
    const { leadOf } = await import("../collab/ideas")
    const lead = me && leadOf(store, me)?.leadId
    // A path may share its directory with other studies. An explicit session must never select a different one.
    const pick = (rows: Array<ReturnType<Store["session"]>>, anywhere: boolean) => rows.flatMap(r => {
      if (!r || r.parentId || r.runId) return []
      const k = store.get<KeptSaved | null>(`kept:${r.id}`, null), dir = real(r.cwd)
      return k && k.until > now && (anywhere || here === dir || here.startsWith(dir + sep)) ? [{ r, k }] : []
    }).sort((a, b) => b.k.since - a.k.since)[0]
    let found = lead ? pick([store.session(lead)], !cwd) : undefined
    // The conversation of the environment (not one named with --as) whose own lead keeps no goal: the goal of the work
    // in this directory, as the help says. Until 2026-12-17 a General conversation in the folder of a Laboratory run was
    // told that no goal was open there (a review).
    if (!found && !as) found = pick(store.sessions(500), false)
    if (!found) {
      if (json) out(JSON.stringify({ goal: null }, null, 2) + "\n")
      else say('No goal is open for a conversation in this directory. The agent sets one in its brief ("goal"), or the person with /goal.')
      return 0
    }
    const score = bestScore(found.r.cwd, paceWith(found.k, paceRound(), goneOf(store), now))
    const lines = goalStands(found.k, now, score)
    let running: Array<{ provider: string; name: string }> = [], idle: string | undefined
    let allJobs: ReturnType<ComputeService["listJobs"]> = []
    try {
      const service = new ComputeService(), jobs = service.listJobs()
      allJobs = jobs
      running = jobs.filter(j => j.status === "running" || j.status === "queued").map(j => ({ provider: j.provider, name: j.name }))
      const machines = service.lastDiscovered()
      idle = machines && standsIdle(jobs, machines, await machineNow(jobs))
    } catch { /* said without the machines */ }
    // not where a compute manager gives the machines out: the one that leads reads nothing of machines (readsMachines)
    if ((await import("../compute/share")).readsMachines(store, found.r.id)) lines.push(...machineLines(running, idle))
    // The sub agents of this conversation, each as it stands. One that fails at its start (a used-up allowance,
    // four seconds in, on 2026-12-07) is otherwise heard of only when the others have finished.
    const children = store.sessions(500).filter(r => r.parentId === found.r.id && r.title !== MANAGER_TITLE).sort((a, b) => a.createdAt - b.createdAt)
    const subs = children.map(r => {
      const working = r.status === "working" || r.status === "waiting", failed = r.status === "error" || (!working && !!r.error)
      const path = /^↳\s*([^·]+?)\s*·/.exec(r.title ?? "")?.[1] ?? r.id
      return { path, agent: r.provider, model: r.model ?? null, state: working ? "at work" : failed ? "failed" : "ended", ...(failed && r.error ? { error: r.error.replace(/\s+/g, " ").slice(0, 240) } : {}) }
    })
    // the agents this conversation was offered and has given no path since its goal began
    const offered = store.get<Array<{ id: string; name: string; models?: string[]; router?: boolean }> | null>(`offered:${found.r.id}`, null) ?? []
    const paths = store.sessions(500).filter(r => r.parentId === found.r.id && !OWN_START.test(r.title) && r.createdAt >= found.k.since)
    const used = new Set(paths.map(r => r.provider))
    const unused = offered.filter(a => !used.has(a.id)).map(a => {
      const l = store.get<import("../core/types").Limits | null>(`limits:${a.id}`, null)
      return { id: a.id, name: a.name, ...(l && stillReached(l, now) ? { limit: limitWords(l, now) } : {}) }
    })
    if (unused.length) lines.push(`No path yet in this goal for: ${unused.map(a => `${a.id}${a.limit ? ` (${a.limit})` : ""}`).join(", ")}.`)
    // An agent that offers several models holds several minds, each a choice of its own (a router to other makers'
    // models, and as much the models of one subscription, which the person counted as different models too,
    // 2026-12-07). Which of them have had a path is said by name, and for a list that can be read, the rest too.
    for (const a of offered.filter(a => (a.models?.length ?? 0) > 1 && used.has(a.id))) {
      const had = [...new Set(paths.filter(r => r.provider === a.id && r.model).map(r => r.model!))]
      // a model is listed by a short name at times and runs under its full one ("opus", "claude-opus-5-5")
      const rest = a.models!.filter(m => !had.some(h => h === m || h.includes(m)))
      lines.push(`${a.id} ${a.router ? "is a router to" : "has"} ${a.models!.length} models: ${had.length ? had.join(", ") + (had.length === 1 ? " has" : " have") + " had a path" : "none has had a path"}${!rest.length ? "" : rest.length <= 8 ? `; none yet: ${rest.join(", ")}` : ", the others none"}.`)
    }
    // what running many at once costs on one subscription, as its service said it in the last ten minutes
    for (const a of offered.length ? offered : [...used].map(id => ({ id, name: id }))) {
      const waits = (store.get<Array<{ at: number; seconds?: number; tooMany: boolean; model?: string }> | null>(`waits:${a.id}`, null) ?? []).filter(w => now - w.at < 600_000 && w.tooMany)
      if (!waits.length) continue
      // by model: a limit can hold for one model of a subscription and not for the next (seen live, 2026-12-07)
      const by = new Map<string, number>()
      for (const w of waits) if (w.model) by.set(w.model, (by.get(w.model) ?? 0) + 1)
      const models = by.size ? ` (${[...by].sort((x, y) => y[1] - x[1]).map(([m, n]) => `${m} ${n}`).join(", ")})` : ""
      const atWork = store.sessions(500).filter(r => r.provider === a.id && (r.status === "working" || r.status === "waiting")).length
      const waited = waits.reduce((sum, w) => sum + (w.seconds ?? 0), 0)
      lines.push(`${a.id}: its service answered "too many requests at once" ${waits.length} ${waits.length === 1 ? "time" : "times"} in the last 10 min${models}, and the calls waited ${waited >= 90 ? `${Math.round(waited / 60)} min` : `${waited} s`} in all before they were tried again. ${atWork} ${atWork === 1 ? "conversation is" : "conversations are"} at work on it now.`)
    }
    // what each path said it is trying (roguescientist ideas): the ideas at work now, before any of them has a score
    try {
      const { ideaLines, ideasOf } = await import("../collab/ideas")
      const said = ideaLines(ideasOf(store, found.r.id).filter(i => i.at >= found.k.since), now, { each: 2 })
      if (said.length) lines.push(`Ideas the paths said they are on: ${said.join(". ")}.`)
    } catch { /* said without them */ }
    // Compute that stands unused and what paths asked for are the compute manager's (collab/manager.ts): roguescientist
    // compute shares says both. Until 2026-12-18 they were said here too, to whoever asked how the goal stands.
    if (subs.length) lines.push(`Sub agents: ${subs.map(x => `${x.path} (${x.agent}${x.model ? " " + x.model : ""}) ${x.state}${x.error ? ": " + x.error : ""}`).join("; ")}.`)
    // Who ran the experiments so far. In a measured run the one that leads ran 11 of 17 jobs itself while three
    // paths were at work beside it (2026-12-08): the number is said, and what it means is the reader's to judge.
    if (subs.length) {
      try {
        const kin = new Map(store.sessions(1000).map(r => [r.id, r.parentId]))
        const under = (id: string | undefined) => { for (let x = id, n = 0; x && n < 8; x = kin.get(x) ?? undefined, n++) if (x === found.r.id) return true; return false }
        const done = allJobs.filter(j => j.createdAt >= found.k.since && j.status !== "running" && j.status !== "queued" && under(j.sessionId))
        const own = done.filter(j => j.sessionId === found.r.id).length
        if (done.length) lines.push(`Experiments ended since the goal was set: ${done.length}, of them ${done.length - own} by the paths and ${own} by the one that leads.`)
      } catch { /* said without it */ }
    }
    // how many explore now, and which models have no path at work (exploringSaid)
    try {
      const { exploringSaid } = await import("../collab/left")
      const exploring = exploringSaid(subs.map((x, i) => ({ ...x, title: children[i]!.title ?? "" })))
      if (exploring) lines.push(exploring)
    } catch { /* said without it */ }
    if (json) out(JSON.stringify({ subAgents: subs, noPathYet: unused, goal: { sessionId: found.r.id, objective: found.k.objective ?? null, target: found.k.target ?? null, known: found.k.known ?? null, since: found.k.since, until: endless(found.k.until) ? null : found.k.until, leftMs: endless(found.k.until) ? null : found.k.until - now, still: found.k.still ?? 0 }, best: score ?? null, running, idle: idle ?? null }, null, 2) + "\n")
    else for (const l of lines) say(l)
    return 0
  } finally { store.close() }
}
