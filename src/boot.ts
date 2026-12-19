import { loadConfig, updateConfig, type ConfigWrite, type SaveResult } from "./config/config"
import { Lab } from "./core/lab"
import type { LiveSession } from "./core/session-types"
import { Collab } from "./collab/runner"
import { Helpers } from "./collab/helpers"
import { ORCHESTRATE } from "./collab/prompts"
import { colabRates } from "./compute/colab"
import { PATH_MINUTES, SAID_CANNOT, SAID_FINISHED } from "./core/handoff"
import { clock, clockAt, precise, span } from "./core/format"
import { ALIVE_MS, Away, closedFor, keepAwake, look, sleptSaid, watchSleep, type Slept } from "./core/awake"
import { experimentSkill } from "./research/score-goal"
import { gapSaid, scoreStep } from "./research/release-state"
import { refreshScores } from "./research/releases"
import { asksToTell, changeAsks, shareNews, shareOf, sharesOf, shareWritten } from "./compute/share"
import { Discovery } from "./discovery"
import { OWN_BIN, endStragglers } from "./core/process"
import { buildProviders } from "./providers/registry"
import { Store } from "./store/db"
import { Workspace } from "./workspace/workspace"
import { panesOf, place, type Pane } from "./workspace/layout"
import { hasDelegates } from "./core/handoff"
import { LAB_HINT, REPLY_HINT, latestBoard, latestBrief } from "./core/blocks"
import { computeCharts } from "./board/compute-scores"
import { Feed } from "./board/feed"
import { ComputeService } from "./compute/service"
import { computeLeft, idleSaid, sharesSaid, standFacts, waitsNow } from "./collab/left"
import { computeMap, jobsUsed, lookups, nowLine, ranWhere, runningHere, standsIdle, usedSince, type MachineNow, type UsageSample } from "./compute/now"
import { watchUsage, type MachineUsage } from "./compute/usage"
import { availableParallelism } from "node:os"
import { mkdirSync, statSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { boardProblems, dataFiles, feedbackText, refusedBlocks, refusedBoards, seenHint } from "./board/feedback"
import { boardFacts, layoutProblems, tooShort } from "./board/seen"
import { helperScoreHint, SCORE_HINT, triedHere } from "./board/memory"
import { KEEP_OPENING, Keeper, broughtIn, keeping, kept, type Kept } from "./board/keep"
import { bestScore, deadlineOf, goalOfBrief } from "./board/goal"
import { gainSaid, hearsNow, sameStand, standStep, toldFor, type StoodTold } from "./board/stood"
import { NO_END, paceWith, stillWords } from "./board/plateau"
import { openDirections } from "./board/directions"
import { directionsFor } from "./collab/directions"
import { pathTimeKey } from "./collab/reports"
import { missingBeforePaths } from "./board/order"
import { FRESH_MS, HANDS_MS, OPINION_MS, START_MS, againMs, foundFor, freshAsks, lastThought, secondAsk, studyOf } from "./collab/second"
import { foundText } from "./collab/reports"
import { alikeSaid, landedSaid, linesOf } from "./board/lines"
import { noveltyLine } from "./board/space"
import { attemptNovelty } from "./board/novelty"
import { collectSpacePoints } from "./collab/space"
import { namedATime, stillReached } from "./core/limits"
import { linePaths } from "./collab/lines"
import { bestRow, judgeFor, judgeText, judged, judgedHolds, judgedLine, judging, readScoreFile, runJudge } from "./board/judge"
import { rowHash } from "./board/row-identity"
import { claimProblems, claimText } from "./board/claims"
import { rowWriters, seenTimes, type Cut, type Writer } from "./board/provenance"
import { backNotice, bestNotice, cutNotice, cutText } from "./board/provenance-text"
import { RowWatch, turnsOf } from "./board/row-watch"
import { boardDir } from "./store/paths"
import { boardShown, pictureSources, scoreFileFault, spreadSources, wholeSources, wideSources } from "./ui/kit/board"
import { MANAGER_TITLE, NAME, SCORE_FILE } from "./core/name"
import { sourcesOf } from "./board/panels"
import { KNOWN_OF_THE_LEAD } from "./collab/drawbacks"
import { recordHas, surveyKey, surveySaid, surveyTask, surveyWantedKey, type SurveyWanted } from "./prior/survey"
import { addRow as addPriorRow, keepSurvey, readRows as priorRows, surveyOf } from "./prior/store"
import { searchRoutes } from "./prior/search"

/**
 * What an agent is told about the judge of its directory, when there is one: that the best row is measured again by
 * a command of the person's, and which fields of a row the command takes. Without the fields, a best row can be one
 * the judge cannot run on at all.
 */
/** The first words a conversation moved into the Laboratory is told; what follows them is written when they are sent. */
export const INTO_LAB = "Rogue Scientist: the person has put this conversation in Laboratory mode."
/** What holds of sub agents for a conversation told at its start the rules of General mode for helpers. */
export const HELPERS_FROM_HERE = "Where what follows about sub agents and research paths differs from what this conversation was told before, what follows holds."

export function judgeHint(cwd: string): string | undefined {
  const judge = judgeFor(cwd)
  if (!judge) return undefined
  const fields = [...new Set([...judge.command.matchAll(/\{([A-Za-z_][\w.-]*)\}/g)].map(m => m[1]!))]
  return [
    `This directory has a judge: a command of the person's that measures a score by itself. When a turn has ended, the best row of ${SCORE_FILE} is measured again with ${judge.command}, and the number it prints last is compared with the row's score; a row it does not confirm no longer counts as the best.`,
    fields.length ? `The command takes ${fields.map(f => `"${f}"`).join(", ")} from the row, so every row has to hold ${fields.length === 1 ? "that field" : "those fields"}, naming what the judge is to measure.` : "",
  ].filter(Boolean).join(" ")
}

/**
 * The conversations whose paths' asks for compute and news of their machines are passed on: each one a pane shows,
 * and each one with a sub agent at work, shown or not. What the agents say to each other does not wait on what the
 * person has open: in a live run the lead's chat had been closed, the tab showed its Board and Ideas, and two paths'
 * asks reached no manager, one for ten minutes (2026-12-18).
 */
export function leadsNow(panes: Array<{ content: { type: string; sessionId?: string } }>, active: Array<{ record: { parentId?: string } }>): string[] {
  return [...new Set([...panes.flatMap(p => p.content.sessionId ? [p.content.sessionId] : []), ...active.flatMap(s => s.record.parentId ? [s.record.parentId] : [])])]
}

/** Wire the pieces together. The terminal UI and the headless CLI both start here. */
export function boot(opts: { cwd: string; ui?: boolean }) {
  const store = new Store()
  const compute = new ComputeService()
  let machineUsage: MachineUsage | undefined, stopUsage: (() => void) | undefined
  // what this computer is doing now, and all the compute there is: said to the agents that decide what runs where (compute/now.ts)
  const machineNowIs = (): MachineNow | undefined => machineUsage && { ...machineUsage, cores: availableParallelism(), running: runningHere(compute.listJobs()) }
  // each look at the processors is kept for an hour, with how many jobs ran here then: how a round used the computer
  const usageSeen: UsageSample[] = []
  let machines: Awaited<ReturnType<ComputeService["discover"]>> = []
  const lookAtMachines = () => { void compute.discover(opts.cwd).then(found => { machines = found }).catch(() => { /* what was found before stands */ }) }
  /** How many processor cores the jobs that ended here used, and on which of the connected machines jobs ran: said with what the computer is doing (compute/now.ts). */
  const jobsHaveUsed = (since: number, span?: string) => { try { const jobs = compute.listJobs(); return [jobsUsed(jobs, since, Date.now(), availableParallelism(), span), ranWhere(jobs, machines, since, Date.now(), span)].filter(Boolean).join(" ") || undefined } catch { return undefined } }
  /** The connected machines that run nothing now, and that the person requires them at work: said wherever an agent decides what runs next (compute/now.ts). */
  const idleNow = () => { try { return standsIdle(compute.listJobs(), machines, machineNowIs()) } catch { return undefined } }
  /** Every machine with what it has, costs and suits: said to the compute manager with its first turn (collab/manager.ts), and to no one that runs the research. */
  const computeMapNow = () => {
    const now = machineNowIs()
    const colab = (() => { try { return { held: compute.colabHeld(), rates: colabRates() } } catch { return undefined } })()
    return computeMap(machines, compute.listRuntimes(), now, Date.now(), (() => { try { return compute.hfHeld() } catch { return 0 } })(), colab) || (now ? nowLine(now) : undefined)
  }
  const loaded = loadConfig()
  // the fence round agents' programs (core/sandbox.ts) is read from the environment, which the commands they run inherit
  if (!loaded.config.sandbox) process.env.ROGUESCIENTIST_SANDBOX = "off"
  let workspace: Workspace | undefined
  let scoreWatch: ReturnType<typeof setInterval> | undefined
  /** When this Rogue Scientist started: an ask told to a manager before it was not answered by one that is at work now. */
  const bootAt = Date.now()
  const discovery: Discovery = new Discovery(store, () => process.env.ROGUESCIENTIST_SIM_STANDINS === "1", process.env.ROGUESCIENTIST_DISCOVERY === "off" ? [] : undefined, () => lab.bus.emitSoon("discovery", 120))
  // the copy of the code agents' commands run, where the interface made one (core/pin.ts)
  const launcher = join(OWN_BIN, "roguescientist")
  const computeHint = `## Rogue Scientist commands
Use '${launcher.replaceAll("'", "'\\''")}' for roguescientist commands. See compute --help for jobs and research --help for data, evidence and releases.
- compute resources lists machines, costs and permission to start. Stay within the allowed resources. Paid jobs require the person's approval.
- Run experiments with compute submit --runtime ID. For scored comparisons use --decision PLAN.json with a completed baseline job and reasons for the model and machine choices. Retry a lost submission with the same --operation-id NAME to avoid duplicate jobs.
- compute batch --runtime ID --name "idea" --vary KEY=A,B,C -- COMMAND {KEY} runs variants in parallel and returns one table. Wait for submitted jobs with wait_for_job (ids is an array of job IDs) when available, otherwise use roguescientist compute wait with the job IDs.
- Write JSON lines to ROGUESCIENTIST_METRICS_FILE. Use research prepare for delivery. Never submit or upload externally without the person’s explicit approval. Continue other work while approval is pending.`
  const lab: Lab = new Lab({
    store, config: loaded, providers: buildProviders(loaded.config),
    sharedInstructions: [computeHint, process.env.ROGUESCIENTIST_LOCAL_CPU_ONLY === "1" && "Experiment compute is restricted to the local CPU. Do not use a GPU or any remote execution service."].filter(Boolean).join("\n"),
    loadNativeItems: ref => discovery.load(ref),
    isVisible: id => workspace?.sessionVisible(id) ?? false,
  })
  const collab = new Collab(lab)
  // Helpers on request need a person to approve them, so they exist only where there is an interface to ask in.
  const helpers = opts.ui ? new Helpers(lab) : undefined
  // Where each row of the score file came from (src/board/provenance.ts), recorded wherever this process runs a turn,
  // a headless run too, and said in the conversations working in the directory. The agent is asked to put rows back
  // only for a rewrite found in a turn it ran, once, and only where a person sees the conversation: a file cleared
  // between turns may have been cleared by the person, and a headless run ends with its one turn.
  let closing = false
  const rowsAsked = new Set<string>(), rowsOwed = new Map<string, { cwd: string; text: string }>(), lastEnd = new Map<string, string>()
  lab.onSessionDeleted.push(id => { rowsAsked.delete(id); rowsOwed.delete(id); lastEnd.delete(id) })
  const working = (id: string) => { const st = lab.session(id)?.record.status; return st === "working" || st === "waiting" }
  // Before the watch's own listener: when it reports what a turn's end showed, how that turn ended is known already.
  lab.onTurnEnd.push((s, end) => {
    const id = s.record.id, owed = rowsOwed.get(id)
    lastEnd.set(id, end.reason)
    if (!owed || end.reason !== "completed" || closing || helpers?.active(id)) return
    rowsOwed.delete(id)
    void lab.send(id, owed.text, { source: "collab", from: "Rogue Scientist" })
  })
  const rowWatch = new RowWatch(lab, Number(process.env.ROGUESCIENTIST_SCORE_WATCH_MS) || undefined)
  // a helper's rows are said to the conversation that asked for it as well: that is the one the person follows
  const withLeads = (ids: string[]) => [...new Set(ids.flatMap(id => { const lead = lab.session(id)?.record.parentId; return lead && lab.session(lead) ? [id, lead] : [id] }))]
  rowWatch.onBest = (best, code, here) => {
    for (const id of withLeads(here)) { const s = lab.session(id); if (s) lab.addNotice(id, "info", bestNotice(best, code, id, turnsOf(s))) }
  }
  rowWatch.onBack = (back, here, cwd) => {
    for (const [id, o] of rowsOwed) if (o.cwd === cwd) rowsOwed.delete(id) // being put back already: nothing to ask for
    for (const id of withLeads(here)) lab.addNotice(id, "info", backNotice(back))
  }
  rowWatch.onCut = (cut, by, here, cwd) => {
    const text = cutNotice(cut), ids = withLeads(here)
    for (const id of ids) lab.addNotice(id, "warn", text)
    const lead = ids.find(id => !lab.session(id)?.record.parentId) ?? ids[0]
    if (lead) lab.raise({ id: `rows-${lead}`, sessionId: lead, kind: "failed", title: `${lab.session(lead)?.record.title ?? "A conversation"}: rows of ${SCORE_FILE} were removed or rewritten`, detail: text })
    if (opts.ui && !closing) askToRestore(cut, by, cwd)
  }
  /** Who is asked to put the rows back: the conversations whose turn it was, a helper's through the one that asked for it. */
  const askToRestore = (cut: Cut, by: Writer[], cwd: string) => {
    const asked = new Map<string, boolean>()
    for (const w of by) {
      const s = lab.session(w.id)
      if (!s || s.elsewhere || s.record.runId) continue
      const id = s.record.parentId ?? w.id
      asked.set(id, asked.get(id) || id === w.id)
    }
    for (const [id, during] of asked) {
      const s = lab.session(id)
      if (!s || s.elsewhere || s.record.runId || rowsAsked.has(id)) continue
      rowsAsked.add(id)
      const text = cutText(cut, during)
      // not in the middle of a turn, not after one the person stopped, and not while its helpers work: at its next completed turn's end instead
      if (!working(id) && lastEnd.get(id) === "completed" && !helpers?.active(id)) void lab.send(id, text, { source: "collab", from: "Rogue Scientist" })
      else rowsOwed.set(id, { cwd, text })
    }
  }
  if (opts.ui) {
    // In the interface a reply can carry tables, charts and lists as data, which Rogue Scientist draws as it arrives. An
    // agent in a conversation with a person is told so, after whatever else it is told. A helper and a workflow
    // step answer another agent, and a headless run prints text, so neither is told.
    const told = lab.instructionsFor
    // Entering Laboratory mid-conversation needs the same research rules as starting there.
    const leadInstructions = (id: string, cwd: string, history?: string) => [
      LAB_HINT, SCORE_HINT, experimentSkill, KNOWN_OF_THE_LEAD,
      // No list of the machines with it: in a run of 2026-12-18 (Santa, r12) the one that leads sent two jobs to
      // Kaggle itself as that list showed how, where a compute manager gives the paths their machines. The person:
      // "lead shouldnt run jobs" (ORCHESTRATE says so).
      ...(helpers?.enabled ? [ORCHESTRATE] : []),
      seenHint(boardDir(id)), lookups(machines), history, judgeHint(cwd),
    ].filter(Boolean).join("\n\n")
    // What an agent was told about earlier work is what it builds on, so the person sees it too: a line in the
    // conversation and the whole of it in the activity log, each time it is told something new.
    const historyTold = new Map<string, string>()
    lab.instructionsFor = s => {
      // a helper gets the shared ledger rules and history; a workflow step and a headless run nothing
      const asker = s.record.parentId ? lab.session(s.record.parentId)?.record.cwd ?? s.record.cwd : undefined
      // In Laboratory mode an agent is told how work that is followed is shown: the board, the score, the brief, what
      // was tried here before and who judges it. In General mode only that a reply can hold a table or a chart.
      const inLab = lab.spaceOf(s) === "laboratory"
      // A sub agent is told it too, read when it starts: what the one that leads and the paths before it tried, the
      // best of it and what did not count. Until now only the one that leads was told, and a path of a later round
      // began knowing where the score file was and nothing of what stood in it (the person asked, 2026-12-07,
      // whether sub agents can see the other attempts and the history of attempts too).
      // The compute manager gives machines and is told nothing of the scores (collab/manager.ts): in its first live
      // run (Santa, 2026-12-18) it was told the rules of the score file and what was tried here, as a path is.
      const manages = s.record.title === MANAGER_TITLE
      const history = s.record.runId || !inLab || manages ? undefined : triedHere(asker ?? s.record.cwd)
      const own = s.record.runId || manages ? undefined : asker ? [helperScoreHint(asker), history].filter(Boolean).join("\n\n") || undefined
        : inLab ? leadInstructions(s.record.id, s.record.cwd, history)
        : REPLY_HINT
      if (history) historySaid(s, history)
      return [told?.(s), own].filter(x => x?.trim()).join("\n\n") || undefined
    }
    function historySaid(s: LiveSession, history: string) {
      if (historyTold.get(s.record.id) === history) return
      historyTold.set(s.record.id, history)
      const id = s.record.id, agent = lab.providers.get(s.record.provider)?.name ?? "The agent"
      const files = history.split("\n").filter(l => l.startsWith("- ")), first = files[0]!.slice(2)
      const line = files.length > 1
        ? `${agent} was told what was tried here before, from ${files.length} score files. The newest: ${first} The whole of it is in the activity log.`
        : `${agent} was told what was tried here before: ${first} The whole of it is in the activity log.`
      // after the connection is made: what is added to the conversation while it is being made belongs to the one before
      queueMicrotask(() => {
        lab.addNotice(id, "info", line)
        try { store.logEvent({ sessionId: id, type: "instructions.history", source: "roguescientist", summary: line, data: { text: history } }); lab.bus.emitSoon("events", 150) } catch { /* the line in the conversation says it */ }
      })
    }
    // A conversation that had started and is moved into the Laboratory is told what a lead is told, with the person's
    // next message. It is written when that message goes (Lab.modeNoteNow), so what was tried here and the machines are
    // as they stand then, and the person sees that it was told what was tried here, as when an agent starts in the
    // Laboratory (a review: it was written when the person moved it, perhaps an hour before, and was not said). At its
    // start it was told the rules of General mode for helpers ("at most 4 per request"), which differ.
    lab.modeNoteNow = (s, kept) => {
      if (kept !== INTO_LAB || lab.spaceOf(s) !== "laboratory") return kept
      const history = triedHere(s.record.cwd)
      if (history) historySaid(s, history)
      return [INTO_LAB, helpers?.enabled ? HELPERS_FROM_HERE : undefined, leadInstructions(s.record.id, s.record.cwd, history)].filter(Boolean).join("\n\n")
    }
    // A directory last worked in as a study opens as one: the first tab takes the mode of the directory's latest
    // conversation, when it has one. A tab made after that is in the mode the config names.
    const lastHere = lab.recentSessions(50).find(r => !r.parentId && !r.runId && r.cwd === opts.cwd)
    const ws = (workspace = new Workspace(store, lab.bus, opts.cwd, lab.config.startup === "restore" || process.env.ROGUESCIENTIST_STARTUP === "restore", lastHere ? lastHere.space ?? "general" : lab.config.default_mode))
    ws.defaultSpace = lab.config.default_mode
    // launching in a directory means wanting to work there: reuse its tab or add one
    if (ws.restored) {
      const existing = ws.state.tabs.find(t => t.cwd === opts.cwd)
      if (existing) ws.switchTab(existing.id); else ws.newTab(opts.cwd)
    }
    const shows = (p: Pane) => (p.content.type === "session" ? p.content.sessionId : undefined)
    // A conversation shown in a Laboratory tab works in Laboratory mode, however it came to be there (started in it,
    // picked up from the list, moved in). One that has started already is told with the person's next message.
    const intoLab = () => {
      for (const tab of ws.state.tabs) {
        if (ws.spaceOf(tab) !== "laboratory") continue
        for (const p of ws.allPanes(tab)) {
          const id = shows(p)
          if (!id || lab.session(id)?.record.space === "laboratory") continue
          lab.setSpace(id, "laboratory", () => INTO_LAB)
        }
      }
    }
    lab.bus.subscribe("workspace", intoLab)
    lab.bus.subscribe("config", () => { ws.defaultSpace = lab.config.default_mode })
    // A collaboration run lays its agents out next to the activity view it was started from.
    // Rogue Scientist opens these panes itself, so it never takes the keyboard away from where the person is.
    collab.onSession = (run, role, sessionId) => {
      const tab = ws.state.tabs.find(t => panesOf(t.root).some(p => p.content.type === "activity" && p.content.runId === run.id))
      if (!tab || ws.locate(sessionId)) return
      const panes = panesOf(tab.root)
      const activity = panes.find(p => p.content.type === "activity" && p.content.runId === run.id)!
      const theirs = panes.filter(p => { const id = shows(p); return !!id && Object.values(run.sessions).includes(id) })
      // A run started again from its own view: the pane that showed this role in the run before shows it now, so
      // running again does not add a pane per agent each time. That conversation is over and stays in the list.
      const before = (p: Pane) => {
        const id = shows(p), was = id ? lab.session(id)?.record : undefined
        return !!was && was.role === role && !!was.runId && was.runId !== run.id && was.status !== "working" && was.status !== "waiting" && collab.get(was.runId)?.status !== "running"
      }
      const spare = panes.find(before)
      if (spare) { ws.setContent(spare.id, { type: "session", sessionId }); return }
      ws.adopt(activity.id, { type: "session", sessionId }, theirs.map(p => p.id))
    }
    // What a conversation brought onto the screen beside itself: its board, and the helpers it asked for. They share
    // one side of it, in the order they came.
    const brought = (tab: (typeof ws.state.tabs)[number], leadId: string, leadPane: string) => ws.allPanes(tab).filter(p => {
      if (p.id === leadPane) return false
      if (p.content.type === "board" || p.content.type === "others") return p.content.sessionId === leadId
      const id = shows(p)
      return !!id && lab.session(id)?.record.parentId === leadId
    })
    // Helpers an agent asked for open beside the conversation that asked, in the same way.
    helpers!.onHelper = (leadId, helperId, index, total) => {
      const at = ws.locate(leadId)
      if (!at || ws.locate(helperId)) return
      // Several at once (research paths): the column lists them all with how each stands (others-pane.tsx). One of
      // their conversations there would hide the rest, so the list stays, and a click on a row opens that one.
      if (total > 1) {
        if (index > 0) return
        const mine = brought(at.tab, leadId, at.pane.id).filter(p => p.content.type !== "board")
        if (mine.some(p => p.content.type === "others")) return
        const earlier = mine.find(p => !!shows(p))
        if (earlier) { ws.setContent(earlier.id, { type: "others", sessionId: leadId }); return }
        // No column for them yet (a conversation outside the Laboratory has none): the list opens beside the
        // conversation, between it and its board. Without it, agents at work side by side were on no pane at all.
        const board = brought(at.tab, leadId, at.pane.id).find(p => p.content.type === "board")
        if (ws.bounds.w >= (board ? 3 : 2) * 44) ws.attach("right", { type: "others", sessionId: leadId }, at.pane.id, [at.pane.id, ...(board ? [board.id] : [])])
        else ws.adopt(at.pane.id, { type: "others", sessionId: leadId }, mine.map(p => p.id))
        return
      }
      const current = new Set(helpers!.active(leadId)?.helpers.map(h => h.sessionId))
      const all = brought(at.tab, leadId, at.pane.id)
      // Another agent is a column of its own, between the conversation and its board: under the board it halved the
      // board, and read as part of it. Helpers after the first share that column.
      const board = all.find(p => p.content.type === "board"), theirs = all.filter(p => p.content.type !== "board")
      // a pane left by an earlier helper of this conversation is used again, so asking twice does not keep shrinking every pane
      // the column kept for the other models is where the first of them goes: nothing on the screen moves when it is brought in
      const kept = theirs.find(p => p.content.type === "others")
      if (kept) { ws.setContent(kept.id, { type: "session", sessionId: helperId }); return }
      const spare = theirs.find(p => { const id = shows(p); return !!id && !current.has(id) })
      if (spare) { ws.setContent(spare.id, { type: "session", sessionId: helperId }); return }
      if (!theirs.length && ws.bounds.w >= (board ? 3 : 2) * 44) { ws.attach("right", { type: "session", sessionId: helperId }, at.pane.id, [at.pane.id, ...(board ? [board.id] : [])]); return }
      ws.adopt(at.pane.id, { type: "session", sessionId: helperId }, theirs.map(p => p.id))
    }
    // Three columns from the start (the person wanted three columns by default, also when no sub agent or helper
    // is used): the conversation, the other models, the Board. The middle one is put between the conversation and
    // its board once for a conversation, when the window has the room; closed by the person, it stays closed.
    const columned = new Set<string>()
    const middle = (id: string) => {
      if (columned.has(id)) return
      const at = ws.locate(id)
      if (!at) return
      const all = brought(at.tab, id, at.pane.id), board = all.find(p => p.content.type === "board")
      if (!board) return
      columned.add(id)
      // The middle column is Compute at its top (the machines and the jobs of this directory) and, under it, the
      // place of the helpers and sub agents (the person wanted Compute kept in the second column and the rest of
      // that column used for the sub agents and helpers). Compute stays when a helper comes: only the lower pane
      // becomes that helper's conversation.
      const hasCompute = ws.allPanes(at.tab).some(p => p.content.type === "compute")
      const kept = all.find(p => p.content.type === "others")
      if (kept) {
        // a column from before Compute was part of it: Compute takes its pane, and it goes under Compute
        if (!hasCompute) { ws.setContent(kept.id, { type: "compute" }); ws.attach("down", { type: "others", sessionId: id }, kept.id, [kept.id]) }
        return
      }
      if (all.some(p => p.content.type !== "board") || ws.bounds.w < 3 * 44) return
      if (hasCompute) { ws.attach("right", { type: "others", sessionId: id }, at.pane.id, [at.pane.id, board.id]); return }
      const top = ws.attach("right", { type: "compute" }, at.pane.id, [at.pane.id, board.id])
      if (top) ws.attach("down", { type: "others", sessionId: id }, top.id, [top.id])
    }
    // What was thought of and has no answer yet (ui/ideas-pane.tsx) stands under the Board, in a few rows under the
    // attempts. It stood in the second column under the sub agents (the person's wish of 2026-12-11), where it took
    // a third of that column to say "No idea is waiting" while the tree of the sub agents at work had five rows:
    // the person wanted what the sub agents do as it happens to have the room, and the ideas smaller or under the
    // attempts (2026-12-12). It is put there once for a conversation, so closed by the person it stays closed. It
    // waits for the sub agents to be on the screen and for a window with the rows: asked once at the start, before
    // the size of the window was known, it was left out of a run that was opened again in a window of 57 rows.
    //
    // A run from before has it in the second column: it is moved once, when its tab is in front.
    const IDEAS_ROWS = 36, IDEAS_TAKES = 7
    const ideasPut = new Set<string>(), ideasMoved = new Set<string>()
    const ideasRight = (id: string) => `ideas:right:${id}`
    const ideasUnder = (id: string) => {
      const at = ws.locate(id)
      if (!at) return
      const now = ws.allPanes(at.tab), mine = (type: string) => now.find(p => p.content.type === type && "sessionId" in p.content && p.content.sessionId === id)
      const board = mine("board"), ideas = mine("ideas")
      if (ideas && board && !ideasMoved.has(id)) {
        if (lab.store.get<boolean>(ideasRight(id), false)) ideasMoved.add(id)
        else if (at.tab.id === ws.tab.id && at.tab.root && ws.bounds.h >= IDEAS_ROWS) {
          const tiles = place(at.tab.root, ws.bounds).tiles, x = (pane: Pane) => tiles.find(t => t.panes.some(p => p.id === pane.id))?.rect.x
          ideasMoved.add(id); lab.store.set(ideasRight(id), true)
          if (x(ideas) !== x(board)) { ws.closePane(ideas.id); ws.attach("down", { type: "ideas", sessionId: id }, board.id) }
          return
        }
      }
      if (ideasPut.has(id)) return
      if (ideas) { ideasPut.add(id); return }
      if (!board || !mine("others") || ws.bounds.h < IDEAS_ROWS) return
      ideasPut.add(id); ideasMoved.add(id); lab.store.set(ideasRight(id), true)
      ws.attach("down", { type: "ideas", sessionId: id }, board.id)
    }
    // At the foot of the second column, what the run has used so far (ui/spent-pane.tsx): the person wanted the
    // time, the tokens, the compute and the money of a run on the main page while it runs (2026-12-12). Put there
    // once for a conversation, under the sub agents, when the window has the rows.
    const SPENT_ROWS = 46, SPENT_TAKES = 5
    const spentPut = new Set<string>()
    const spentUnder = (id: string) => {
      if (spentPut.has(id)) return
      const at = ws.locate(id)
      if (!at) return
      const now = ws.allPanes(at.tab)
      if (now.some(p => p.content.type === "spent" && p.content.sessionId === id)) { spentPut.add(id); return }
      const under = now.find(p => p.content.type === "others" && p.content.sessionId === id)
      if (!under || ws.bounds.h < SPENT_ROWS) return
      spentPut.add(id)
      ws.attach("down", { type: "spent", sessionId: id }, under.id)
    }
    // The rows of the two columns beside the conversation, given once for a conversation; after that the sizes are
    // the person's. In the second column the Spent pane takes a few rows at its foot, Compute a quarter of the rest
    // and the sub agents all that is left: what they do as it happens is what the person watches. With a quarter
    // of the column the Spent pane was thirteen rows, five of them empty ("the spend screen is taking so much
    // space", the person, 2026-12-12), and with a third each the sub agents had sixteen rows, ten of them the
    // list of services. Under the Board the ideas take a few rows.
    const rowsDone = new Set<string>()
    const rowsOnce = (id: string) => {
      const at = ws.locate(id)
      if (!at) return
      const now = ws.allPanes(at.tab), mine = (type: string) => now.find(p => p.content.type === type && "sessionId" in p.content && p.content.sessionId === id)
      const once = (group: string, weights: () => Record<string, number> | undefined) => {
        const key = `rows:${group}:${id}`
        if (rowsDone.has(key)) return
        if (lab.store.get<boolean>(key, false)) { rowsDone.add(key); return }
        const w = weights()
        // with another pane open among them the column is no group of these: tried again when it is
        if (w && ws.weigh(w)) { rowsDone.add(key); lab.store.set(key, true) }
      }
      const rows = ws.bounds.h - 2
      once("second", () => {
        const compute = now.find(p => p.content.type === "compute"), others = mine("others"), spent = mine("spent")
        // while the ideas are still in this column it is not yet the column that is shared out
        if (!compute || !others || !spent || (mine("ideas") && !ideasMoved.has(id))) return undefined
        const rest = Math.max(2, rows - SPENT_TAKES), top = Math.round(rest / 4)
        return { [compute.id]: top, [others.id]: rest - top, [spent.id]: SPENT_TAKES }
      })
      once("board", () => {
        const board = mine("board"), ideas = mine("ideas")
        if (!board || !ideas || !ideasMoved.has(id)) return undefined
        return { [board.id]: Math.max(1, rows - IDEAS_TAKES), [ideas.id]: IDEAS_TAKES }
      })
    }
    // A Laboratory conversation has its Board beside it from its first message, and the column for the other models
    // between the two: what is read where does not change as the work goes on.
    const columns = () => {
      for (const tab of ws.state.tabs) {
        if (ws.spaceOf(tab) !== "laboratory") continue
        for (const p of ws.allPanes(tab)) {
          const id = shows(p), s = id ? lab.session(id) : undefined
          if (!id || !s || s.record.parentId || s.record.runId || !(s.items.length || s.history.length)) continue
          if (columned.has(id)) { ideasUnder(id); spentUnder(id); rowsOnce(id); continue }
          if (!ws.state.tabs.some(t => ws.allPanes(t).some(q => q.content.type === "board" && q.content.sessionId === id))) {
            if (ws.bounds.w < 2 * 44) continue
            ws.adopt(p.id, { type: "board", sessionId: id }, [])
          }
          middle(id)
          ideasUnder(id)
        }
      }
    }
    // A board an agent handed over opens beside its conversation, once. The pane shows whatever board is the
    // conversation's latest, so a later one changes that pane and opens nothing; only a board that arrives when
    // the pane has been closed opens one again. A board in an old part of a conversation opens nothing.
    const offered = new Set<string>()
    const offer = (s: { record: { id: string }; items: Parameters<typeof latestBoard>[0] }) => {
      const id = s.record.id
      // a brief opens the pane as a board does: it is drawn at its top
      const since = Math.max(0, s.items.findLastIndex(i => i.kind === "user"))
      // A board that was refused draws nothing, and its agent, still at work, looks for what was drawn where it
      // was told to look: so that is where it reads why there is nothing. It is told again when its reply has ended.
      const tried = s.items.slice(since).findLast(i => i.kind === "assistant" && !i.streaming && /"type"\s*:\s*"board"/.test(i.text))
      if (tried?.kind === "assistant" && !offered.has(`${id}:${tried.id}:refused`) && !latestBoard([tried])) {
        const why = refusedBoards(tried.text)
        if (why.length) {
          offered.add(`${id}:${tried.id}:refused`)
          try {
            mkdirSync(boardDir(id), { recursive: true })
            writeFileSync(join(boardDir(id), "board.txt"), `No board is drawn. The board you handed over at ${new Date(tried.ts).toTimeString().slice(0, 8)} was not valid, so the person sees your block as the text you wrote and no board:\n${why.map(w => `- ${w}`).join("\n")}\nHand the whole board over again, corrected.\n`)
          } catch { /* the agent is told when its reply has ended all the same */ }
        }
      }
      const found = latestBoard(s.items, since) ?? latestBrief(s.items, since)
      if (!found || offered.has(`${id}:${found.itemId}`)) return
      offered.add(`${id}:${found.itemId}`)
      const at = ws.locate(id)
      if (!at || ws.state.tabs.some(t => ws.allPanes(t).some(p => p.content.type === "board" && p.content.sessionId === id))) return
      ws.adopt(at.pane.id, { type: "board", sessionId: id }, brought(at.tab, id, at.pane.id).filter(p => p.content.type === "board").map(p => p.id))
    }
    // an agent can be kept at work while the person is away: asked to go on at each turn's end, inside a budget
    keeping.keeper?.dispose(); keeping.keeper = new Keeper(lab, Number(process.env.ROGUESCIENTIST_KEEP_WAIT_MS) || undefined)
    // A goal that ends, however it ends, ends what was at work for it: the sub agents, and the jobs they had started
    // (the person, 2026-12-15). A job belongs to a sub agent when it, or a sub agent below it, started the job.
    keeping.keeper.onEnded = (id, how) => { void helpers?.endAtGoal(id, how).catch(err => lab.addNotice(id, "warn", `The goal has ended, and what was at work for it could not all be ended: ${(err as Error).message}`)) }
    if (helpers) helpers.endJobs = async ids => {
      const ended = new Set(ids)
      const below = (at: string | undefined) => { const seen = new Set<string>(); for (; at && !seen.has(at); at = lab.store.session(at)?.parentId ?? undefined) { if (ended.has(at)) return true; seen.add(at) } return false }
      // the Colab machines they took are given back with their jobs: a machine is paid for while it is held
      const { jobs: mine, machines } = compute.heldBy(below)
      const stopped = await Promise.all([...mine.map(j => compute.stop(j.id, "goal").then(() => 1, () => 0)), ...machines.map(r => compute.release(r.id).then(() => 0, () => 0))])
      return stopped.reduce<number>((a, b) => a + b, 0)
    }
    // what this computer is doing is said with each "go on": the agent decides from it how much to run side by side (compute/now.ts)
    stopUsage?.(); stopUsage = watchUsage(usage => {
      machineUsage = usage
      try { usageSeen.push({ at: Date.now(), cpu: usage.cpu, jobs: runningHere(compute.listJobs()).length }); if (usageSeen.length > 720) usageSeen.shift() } catch { /* this look is left out */ }
    }, 5000)
    lookAtMachines(); { const again = setInterval(lookAtMachines, 60_000); again.unref?.(); const stop = stopUsage; stopUsage = () => { stop?.(); clearInterval(again) } }
    // While an agent or a job is at work the computer is kept awake: a Mac left alone slept through the hour of
    // every path (src/core/awake.ts). A stretch it slept all the same is said in each conversation that was at
    // work, once it has stayed awake for a while: a sleeping Mac wakes for seconds every quarter of an hour, and
    // that is one sleep to the person, not eight.
    // The time nothing worked here is kept with the home (Away): what is counted across a night and a restart, how
    // long a best score has stood, is read against it. An open Rogue Scientist writes every minute that it is open, and
    // the time from the last such note to this start is a stretch it was closed.
    const away = (() => { try { return new Away(store.get<Slept[]>("away", [])) } catch { return new Away() } })()
    const keepAway = (s: Slept | undefined) => { if (!s) return; away.add(s); try { store.set("away", away.gone) } catch { /* known for as long as this is open */ } }
    const alive = () => { try { store.set("alive", Date.now()) } catch { /* the next note says it */ } }
    try { keepAway(closedFor(store.get<number | undefined>("alive", undefined))) } catch { /* nothing is known of before */ }
    alive()
    {
      const atWork = () => lab.activeSessions().some(s => s.record.status === "working") || compute.listJobs().some(j => j.status === "queued" || j.status === "running")
      const stopKeep = keepAwake(() => lab.config.keep_awake && atWork())
      const beat = setInterval(alive, ALIVE_MS)
      beat.unref?.()
      let nap: Slept | undefined, say: ReturnType<typeof setTimeout> | undefined
      const stopWatch = watchSleep(slept => {
        keepAway(slept)
        nap = nap ? { from: nap.from, to: slept.to } : slept
        clearTimeout(say)
        say = setTimeout(() => {
          const whole = nap!; nap = undefined
          if (closing || whole.to - whole.from < 60_000) return
          const text = sleptSaid(whole, t => clock(t, whole.to - whole.from), span)
          for (const s of lab.activeSessions()) if (!s.record.parentId && s.record.status === "working") lab.addNotice(s.record.id, "warn", text)
        }, 90_000)
        say.unref?.()
      })
      const stop = stopUsage; stopUsage = () => { stop?.(); stopKeep(); stopWatch(); clearTimeout(say); clearInterval(beat); alive() }
    }
    // a path that begins is told the same of the last half hour: its agent writes the programs that run here next
    if (helpers) helpers.jobsNow = () => compute.listJobs().filter(j => j.status === "running" || j.status === "queued").map(j => ({ id: j.id, sessionId: j.sessionId, machine: j.provider }))
    // the compute manager is told every machine with its first turn, as found then (collab/manager.ts)
    if (helpers) helpers.manager.machines = computeMapNow
    if (helpers) helpers.machine = since => {
      const now = machineNowIs()
      return [now && nowLine(now), since ? usedSince(usageSeen, since, Date.now(), "Since these agents were started") : undefined,
        since ? jobsHaveUsed(since) : jobsHaveUsed(Date.now() - 30 * 60_000, "in the last 30 minutes"), idleNow()].filter(Boolean).join(" ") || undefined
    }
    // The goal is the agent's to set, in its brief: Rogue Scientist takes it up when a Laboratory conversation that has no
    // goal hands over a brief with one, and keeps the agent at it. A goal that was taken and has ended is not taken
    // again from the same words: the agent hands its brief over whole each time it changes. `quiet`: the agent's
    // next turn is begun by something else now, so it is not begun here.
    const takeGoal = (s: { record: { id: string }; items: Parameters<typeof latestBrief>[0] }, quiet = false) => {
      const id = s.record.id, live = lab.session(id)
      if (!live || live.record.parentId || live.record.runId || live.elsewhere || lab.spaceOf(live) !== "laboratory") return
      const said = latestBrief(s.items)?.brief.goal, goal = goalOfBrief(said)
      // a goal that is kept takes one thing from a later brief: the best result known of others, which is a fact
      // and ends nothing (the measure of whether the score moves, paceOf)
      if (kept.has(id)) { if (goal?.known !== undefined) keeping.keeper?.know(id, goal.known); return }
      if (!goal) return
      const key = JSON.stringify(said)
      try { if (store.get<string | null>(`goal-brief:${id}`, null) === key) return; store.set(`goal-brief:${id}`, key) } catch { return }
      const now = Date.now(), until = deadlineOf(goal, live.items, now)
      if (until !== undefined && until <= now) { lab.addNotice(id, "info", `The goal in the agent's brief was not taken up: the time you gave was up at ${clockAt(until)}.`); return }
      const refused = keeping.keeper?.start(id, { minutes: goal.minutes, turns: goal.turns, ...(until !== undefined ? { until } : {}) }, now, { objective: goal.objective, ...(goal.target ? { target: goal.target } : {}), ...(goal.known !== undefined ? { known: goal.known } : {}), byAgent: true, ...(quiet ? { quiet } : {}) })
      if (refused) lab.addNotice(id, "info", `The goal in the agent's brief was not taken up. ${refused}`)
    }
    lab.onReply.push(s => takeGoal(s))
    // A turn that wrote attempts to the score file and ended with no goal anywhere: the work has a number and
    // nothing begins its next turn. That is said once, as what it is, and whether a goal belongs there is the
    // agent's to judge. Nothing is read from the person's sentence for this: only the brief and the score file.
    const goalMissed = new Set<string>()
    lab.onTurnEnd.push((s, end) => {
      const id = s.record.id
      takeGoal({ record: s.record, items: end.items })
      if (end.reason !== "completed" || closing || kept.has(id) || goalMissed.has(id) || s.record.parentId || s.record.runId || lab.spaceOf(s) !== "laboratory") return
      if (hasDelegates(end.items)) return // the request is answered with what is missing
      const all = [...s.history, ...s.items]
      if (latestBrief(all)?.brief.goal || all.some(i => i.kind === "user" && i.source === "collab" && i.text.startsWith(KEEP_OPENING))) return // it had a goal, and that has ended
      let wrote = false
      try { wrote = statSync(join(s.record.cwd, SCORE_FILE)).mtimeMs >= (end.startedAt ?? Infinity) } catch { /* no score file: no number */ }
      if (!wrote) return
      // after what Rogue Scientist has to say about the board and what the person queued, as the keeper waits too: when one of
      // those began a turn, this is left for the end of a later turn that writes attempts
      const later = setTimeout(() => {
        const live = lab.session(id)
        if (!live || closing || kept.has(id) || goalMissed.has(id) || working(id) || live.backlog.length || helpers?.active(id)) return
        goalMissed.add(id)
        void lab.send(id, `Rogue Scientist: this turn wrote attempts to ${SCORE_FILE}, and no goal is in the brief, so nothing begins your next turn.`, { source: "collab", from: "Rogue Scientist" })
      }, Number(process.env.ROGUESCIENTIST_KEEP_WAIT_MS) || 3500)
      later.unref?.()
    })
    // agents a kept conversation asked for report back in a turn of their own: until then it is not asked to go on
    if (helpers) {
      const h = helpers
      keeping.keeper.helping = id => !!h.active(id)
      keeping.keeper.paths = id => h.running(id).filter(x => x.path && !x.ended).length
      keeping.keeper.answered = id => h.answered(id)
      // a model brought in is still at work, or its report has not been read to its end by the agent
      keeping.keeper.checkOut = id => !!h.active(id) || !!h.ended(id)
      keeping.keeper.brought = id => { try { return broughtIn(lab.store.sessions(1000).filter(r => r.parentId === id)) } catch { return 0 } }
      // The order of the work is held where sub agents are asked for (src/board/order.ts): the goal, the brief and a
      // baseline with the noise of its measure come first, and a request before them is not started.
      h.gate = lead => {
        if (lab.spaceOf(lead) !== "laboratory") return []
        const all = [...lead.history, ...lead.items]
        takeGoal({ record: lead.record, items: all }, true)
        let rows = 0, scored = 0, noise: number | undefined
        try { const read = readScoreFile(lead.record.cwd); rows = read?.rows.length ?? 0; scored = read?.rows.filter(r => !r.out && Number.isFinite(r.score)).length ?? 0; noise = read?.noise } catch { /* taken as none */ }
        // Nothing else holds the first paths back. From 2026-12-09 Rogue Scientist asked the minds it asks at a plateau
        // for a view before the first path, and the paths waited for their answers; the literature survey waited
        // with them from 2026-12-12. On 2026-12-15 the person made both the judgement of the one that leads: there is
        // a time to seek an opinion from others, and it asks with roguescientist think and roguescientist survey.
        return missingBeforePaths({ brief: latestBrief(all)?.brief, goal: kept.has(lead.record.id), rows, scored, ...(noise !== undefined ? { noise } : {}) })
      }
      // The literature survey (prior/survey.ts), started when the one that leads asks for it (roguescientist survey
      // "what to look for", which writes the ask where this reads it). From 2026-12-12 Rogue Scientist started it
      // itself as soon as a brief was on the Board and research paths waited for it, after a run in which the one
      // that led started five paths before its first search. A race on Kaggle Titanic (2026-12-15) showed the
      // other side: the one that led knew the problem and said it was finished three minutes in, with the survey
      // still reading. The person: the agents know enough and try things themselves first; the literature is
      // pulled in when they need help to see wider. Nothing waits for it. It is the agent and the model of the one
      // that leads (ROGUESCIENTIST_SURVEY_MODEL names another model of that agent), with the time every research
      // path has, one at a time, and only where a signed-in service can carry a search of the web.
      const clockOf = (at: number) => { const d = new Date(at); return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}` }
      const lowerOf = (cwd: string, lead?: NonNullable<ReturnType<typeof lab.session>>): boolean | undefined => {
        try { const goal = readScoreFile(cwd)?.goal; if (goal) return goal === "min" } catch { /* read from the brief */ }
        const better = lead ? latestBrief([...lead.history, ...lead.items])?.brief.goal?.better : undefined
        return better ? better === "lower" : undefined
      }
      /** When the ask of each conversation was last read: it is looked for at most every two seconds, not at every piece of a reply. */
      const surveyLooked = new Map<string, number>()
      // whether a service that can carry a search answers here (its command is there): looked at once, at the start
      let searchReady: boolean | undefined
      void Promise.all(searchRoutes().map(r => r.unready().catch(() => "it cannot be asked"))).then(why => { searchReady = why.some(x => !x) }).catch(() => { /* taken as it is listed */ })
      const surveyAsked = (lead: NonNullable<ReturnType<typeof lab.session>>, now = Date.now()) => {
        const id = lead.record.id
        if (process.env.ROGUESCIENTIST_SURVEY === "off" || lead.record.parentId || lead.record.runId || lab.spaceOf(lead) !== "laboratory") return
        if (h.surveys(id) || now - (surveyLooked.get(id) ?? 0) < 2000) return
        surveyLooked.set(id, now)
        const wanted = store.get<SurveyWanted | null>(surveyWantedKey(id), null)
        if (!wanted) return
        const began = store.get<{ at: number } | null>(surveyKey(id), null)
        if (began && began.at >= wanted.at) {
          // Started for this ask and not at work now: it ended, or Rogue Scientist was closed while it worked. One that the
          // record still has as started was cut by the close: that is written, and it is started again below, on the
          // record the first one left. A run restarted two minutes into its survey would else have none.
          let cut = false
          try { cut = surveyOf(priorRows(lead.record.cwd))?.state === "started" } catch { /* taken as ended */ }
          if (!cut) return
          try { addPriorRow(lead.record.cwd, { kind: "survey", at: Date.now(), lead: id, state: "failed", why: "Rogue Scientist was closed while it was at work" }) } catch { /* the record stays as it is */ }
        }
        const refuse = (why: string) => { store.set(surveyKey(id), { at: Date.now() }); try { addPriorRow(lead.record.cwd, { kind: "survey", at: Date.now(), lead: id, state: "failed", why }) } catch { /* said all the same */ } lab.addNotice(id, "info", `No literature survey was started: ${why}.`); lab.tell(id, `The literature survey you asked for was not started: ${why}.`, { source: "collab", from: "Rogue Scientist" }) }
        if (searchReady === false || !searchRoutes().length) return refuse("no signed-in service here can carry a search of the web")
        // the agent of the one that leads on its model, where that may be given research; else an agent that may
        const own = lab.modelChoices().find(p => p.id === lead.record.provider)
        const provider = own && lab.mayResearch(own.id) ? own : lab.pathChoices().find(p => { const l = lab.limits.get(p.id); return !l || !stillReached(l, Date.now()) })
        if (!provider) return refuse("no agent here may be given research now")
        const all = [...lead.history, ...lead.items], brief = latestBrief(all)?.brief
        const model = process.env.ROGUESCIENTIST_SURVEY_MODEL?.trim() || (provider.id === lead.record.provider && lead.record.model && lab.mayResearch(provider.id, lead.record.model) ? lead.record.model : lab.usualFor(provider.id, "paths"))
        const first = all.find(i => i.kind === "user" && (i.source === undefined || i.source === "user")) as { text?: string } | undefined
        let has = ""
        try { has = recordHas(priorRows(lead.record.cwd)) } catch { /* said without it */ }
        const task = surveyTask({ focus: wanted.focus, ...(brief?.problem ? { problem: brief.problem } : {}), ...(brief?.measure ? { measure: brief.measure } : {}), ...(first?.text ? { asked: first.text } : {}), minutes: PATH_MINUTES, launcher: "roguescientist", ...(has ? { has } : {}) })
        const who = provider.name + (model ? ` (${model})` : "")
        store.set(surveyKey(id), { at: Date.now() })
        const failed = h.askSurvey(id, { agent: provider.id, ...(model ? { model } : {}), ...(provider.id === lead.record.provider && !process.env.ROGUESCIENTIST_SURVEY_MODEL?.trim() && lead.effort ? { effort: lead.effort } : {}), task }, who, PATH_MINUTES * 60_000,
          (sessionId, ends) => { try { addPriorRow(lead.record.cwd, { kind: "survey", at: Date.now(), by: sessionId, lead: id, state: "started", ends }) } catch { /* it surveys, unrecorded */ } },
          got => {
            // cut by the close of Rogue Scientist: nothing is written and nobody is told, and the restart starts it again
            if (closing && !got.report) return undefined
            // the survey as it was written is kept as a file beside the record: the page reads its parts from it,
            // and every agent of the project reads it whole
            let file: string | undefined
            if (got.report) { try { file = keepSurvey(lead.record.cwd, got.report) } catch { /* it stays in the survey's conversation */ } }
            try { addPriorRow(lead.record.cwd, { kind: "survey", at: Date.now(), by: got.sessionId, lead: id, state: got.report ? "ended" : "failed", ...(got.none ? { why: got.none } : {}), ...(file ? { file } : {}) }) } catch { /* said all the same */ }
            return surveySaid(lead.record.cwd, { ...got, ...(file ? { file } : {}) }, lowerOf(lead.record.cwd, lab.session(id)))
          })
        if (failed) return refuse(failed)
        lab.addNotice(id, "info", `Rogue Scientist started the literature survey the agent asked for, with ${who}: it searches the web for what is published on this problem, reads the works and notes each in the project's record by its line of work, ${PATH_MINUTES} minutes at most. Nothing waits for it. The Prior work tab shows it as it grows.`)
      }
      lab.onReply.push(s => { if (!closing) { try { surveyAsked(s) } catch { /* looked for again at its next reply */ } } })
      lab.onTurnEnd.push(s => { if (!closing) { try { surveyLooked.delete(s.record.id); surveyAsked(s) } catch { /* looked for again at its next turn */ } } })
      // how the tasks of new paths read beside those before them is said with the result of the request (board/lines.ts)
      // the paths of the study the one that leads works on now: those at work, and those begun since it began (studyOf)
      const studyPaths = <T extends { started: number; atWork: boolean }>(lead: Parameters<typeof studyOf>[0], paths: T[]): T[] => { const from = studyOf(lead).from; return paths.filter(p => p.atWork || p.started >= from) }
      h.alike = (id, started) => {
        const lead = lab.session(id)
        if (!lead || !started.length) return ""
        let read: ReturnType<typeof readScoreFile>
        try { read = readScoreFile(lead.record.cwd) } catch { /* said without the attempts */ }
        // the lines of this study: what a new path joins is said of the paths of the goal that is open, and not of
        // those of a goal of this conversation that has ended (a review, 2026-12-16)
        const lines = linesOf(studyPaths(lead, linePaths(store, id, read ?? undefined, new Map(started.map(x => [x.sessionId, x.task])), rowWriters(lead.record.cwd)))), alike = alikeSaid(lines, started.map(x => x.name))
        // and where the lines have landed by their own bests, beside the best known of others (landedSaid)
        return alike ? [alike, landedSaid(lines, kept.get(id)?.known)].filter(Boolean).join(" ") : ""
      }
      h.beside = (id, started) => keeping.keeper?.wake(id, started)
      // What the services said of too many requests is the end of what a request for paths came to. The machines
      // given to no path, and compute given to a path that stands unused, are said to the compute manager
      // (src/collab/left.ts, src/collab/manager.ts)
      const openMachines = () => machines.filter(r => r.status === "available").map(r => r.id)
      h.left = id => waitsNow(store, id)
      h.computeLeft = id => computeLeft(store, id, compute.listJobs(), openMachines())
      const idleTold = new Map<string, Map<string, number>>()
      // a best score that has stood is said to the one that leads when it is news (stoodSaid in src/board/stood.ts):
      // looked at every tenth time, since the whole score file is read for it
      const stoodTold = new Map<string, StoodTold>()
      // and a real gain that a path wrote, when it is seen (gainSaid)
      const gainTold = new Map<string, { n?: number; name?: string }>()
      const scoring = new Set<string>(), scoreTold = new Set<string>()
      let looks = 0
      // and at once where the score file was written since the last look: a real gain was said up to five minutes
      // after its row, by which time the one that led had read it in a report (the ShareChat run, 2026-12-11)
      const scoreAt = new Map<string, number>()
      const scoreWritten = (id: string) => {
        try {
          const cwd = lab.session(id)?.record.cwd
          if (!cwd) return false
          const at = statSync(join(cwd, SCORE_FILE)).mtimeMs, was = scoreAt.get(id)
          scoreAt.set(id, at)
          return was !== undefined && at !== was
        } catch { return false }
      }
      // What was said of a plateau is kept with the run. Kept in memory alone, each restart of Rogue Scientist said the
      // same plateau again five minutes later and asked a fresh mind again: three times in one morning (a live run,
      // 2026-12-09), each a long reply at the highest effort from the person's plan. It is this goal's and this
      // measure's only (toldFor in board/stood.ts): a new goal begins with none.
      const toldOf = (id: string, since: number, name: string | undefined): StoodTold => {
        const told = toldFor(stoodTold.get(id) ?? (() => { try { return store.get<StoodTold>(`stood:said:${id}`, {}) } catch { return {} } })(), since, name)
        stoodTold.set(id, told)
        return told
      }
      // Whether the one that leads can take what is said of its score now (hearsNow): asked before a plateau is said,
      // before a real gain is said, and when the answers asked with a plateau come back (Helpers.askFresh)
      const hearsOf = (id: string, at = Date.now()): boolean => {
        const s = lab.session(id), limit = s ? lab.limits.get(s.record.provider) : undefined
        return !!s && hearsNow(kept.get(id), !!(limit && stillReached(limit, at) && namedATime(limit, at)), at)
      }
      h.hears = id => hearsOf(id)
      const paceOf = (k: Kept) => paceWith(k, againMs(PATH_MINUTES), (from, to) => { look(); return away.between(from, to) })
      // a real gain written after minds from outside were asked: said with their answers, which come under the sentence
      // of a plateau that gain ended (Helpers.askFresh)
      h.since = (id, at) => {
        const k = kept.get(id), s = lab.session(id)
        const g = k && s ? bestScore(s.record.cwd, paceOf(k))?.gained : undefined
        if (!g || g.at === undefined || g.at <= at) return undefined
        return `Since then a real gain ended that standstill: ${g.path ? `path "${g.path}" wrote` : "a row with no path named holds"} ${precise(g.score)} at ${clockAt(g.at)} (row ${precise(g.n)}).`
      }
      // what the paths of the goal reported after a moment, as the one that leads reads it: said with a real gain, and
      // with the answers of minds that were asked before those reports came (foundFor with `after`)
      const reportedSince = (id: string, at: number): string => { const s = lab.session(id); return s ? foundText(foundFor(lab, s, at), 900, "lead") : "" }
      h.reported = reportedSince
      const idleLook = setInterval(() => {
        const stoodLook = ++looks % 10 === 0
        for (const id of kept.keys()) {
          // answers of minds from outside that came while the one that leads could not take them: said now that it can,
          // where the best still stands as it did, and else kept in the minds' own conversations (Helpers.settle)
          try {
            const k = kept.get(id), s = lab.session(id)
            if (k && s && h.holds(id)) h.settle(id, hearsOf(id), () => { const score = bestScore(s.record.cwd, paceOf(k)); return !!score && sameStand(score, toldOf(id, k.since, score.name)) })
          } catch { /* looked at again at the next look */ }
          try {
            const s = scoreWritten(id) || stoodLook ? lab.session(id) : undefined, k = kept.get(id)
            if (s && k) {
              // read with the pace of the best: what it gained in the time worked (src/board/pace.ts)
              const score = bestScore(s.record.cwd, paceOf(k))
              const told = toldOf(id, k.since, score?.name)
              const toldWas = JSON.stringify((() => { try { return store.get<StoodTold>(`stood:said:${id}`, {}) } catch { return {} } })())
              const at = Date.now()
              // the one that leads can take it: its goal is this one and its time not up, it waits for neither the person
              // nor a judge, nor out a usage limit that names its time (hearsOf). Until it can, neither a gain nor the
              // plateau is looked at: a gain is said once it can, and a plateau is read as it stands then
              const hears = hearsOf(id, at)
              const seen = gainTold.get(id) ?? {}
              gainTold.set(id, seen)
              const gain = hears ? gainSaid(score, seen) : undefined
              if (gain) {
                // With it, what the paths of this study reported since the one that leads last replied: a gain begins a
                // turn of it, and until 2026-12-16 that turn began with the number alone, while a path's warning of
                // the same hour stayed in the record until the lead asked for it (a review). Read only here, when a
                // gain is said, and nothing is added where no path reported since
                let reported = ""
                const replied = s.items.findLast(i => i.kind === "assistant")?.ts
                try { if (replied !== undefined) reported = reportedSince(id, replied) } catch { /* the gain is said without it */ }
                h.wake(id, reported ? `${gain}\n\nSince your last reply, at ${clockAt(replied!)}, the paths of this goal reported:\n${reported}` : gain)
              }
              // One look: the sentence about a plateau, a round of minds from outside with it, or nothing (standStep
              // in board/keep.ts). The first round of a plateau is the long one at the highest effort; each further
              // one is a few lines of everyone, when a path's hour has passed since minds of this goal were last heard.
              const step = standStep(score, k.since, told, {
                asked: lastThought(lab, id, k.since), every: againMs(PATH_MINUTES), thinks: h.thinks(id), paths: !!keeping.keeper?.paths?.(id), hears,
                // a sleep that ended this moment is looked for first: this timer may run before the regular look
                gone: (from, to) => { look(); return away.between(from, to) },
              }, at)
              // what was said now is marked as this goal's and this measure's
              toldFor(told, k.since, score?.name)
              if (JSON.stringify(told) !== toldWas) { try { store.set(`stood:said:${id}`, told) } catch { /* said again after a restart, as before */ } }
              if (step) {
                // with the sentence, what the work since was made of: how long its jobs ran and the minutes its
                // paths were given (standFacts in collab/left.ts)
                try {
                  const from = Math.max((score?.pace?.stands ? score.pace.from : score?.moved ? score.moved.at : score?.at) ?? k.since, k.since)
                  const made = standFacts(store, id, from, compute.listJobs(), PATH_MINUTES, at)
                  if (made) step.fact = `${step.fact} ${made}`
                } catch { /* the sentence is said without them */ }
                // and where the lines of work have landed: said to the one that leads, and to the minds from outside
                // that are asked with the sentence (landedSaid in board/lines.ts). The best known of others is not
                // said again here: the sentence of a plateau names it where it has one
                try {
                  const scoreNow = readScoreFile(s.record.cwd) ?? undefined
                  const writersNow = rowWriters(s.record.cwd)
                  const landed = landedSaid(linesOf(studyPaths(s, linePaths(store, id, scoreNow, undefined, writersNow))))
                  if (landed) step.fact = `${step.fact} ${landed}`
                  const sp = collectSpacePoints(store, id, scoreNow, { writers: writersNow, seen: seenTimes(s.record.cwd, { watched: true }), since: k.since })
                  const nov = noveltyLine(attemptNovelty(sp.points))
                  if (nov) step.fact = `${step.fact} ${nov}`
                } catch { /* the sentence is said without it */ }
                // and what was found, from the brief and the paths' latest reports of this goal, read once here for the
                // one that leads and for the minds asked with it, each in its own words (foundFor, foundText). The
                // sentence and the counts alone said nothing of what was learned (a review of the research loop, 2026-12-15)
                let found: ReturnType<typeof foundFor> = []
                try { found = foundFor(lab, s) } catch { /* the sentence is said without it */ }
                const toLead = [step.fact, foundText(found, 1600, "lead")].filter(Boolean).join("\n\n")
                // with the sentence comes a view from outside, where a model of another family can be asked
                // (board/second.ts): the sentence alone was answered with a further path of the same kind (a live
                // run, 2026-12-09)
                const fresh = step.ask ? freshAsks(lab, s, step.fact, step.ask === "short", found) : []
                const notAsked = !fresh.length || h.askFresh(id, fresh, toLead, step.ask === "short" ? START_MS : FRESH_MS)
                // with no path at work nobody is asked of itself, and the one that leads hears that it can ask
                if (notAsked && step.alone) h.wake(id, step.ask ? toLead : `${toLead}\n\nRogue Scientist asked no model from outside, since no research path is at work: roguescientist think AGENT "question" puts a question to one.`)
              }
            }
          } catch { /* this look is left out */ }
          // What a provider made of a submission the person sent is said to the one that leads, once (scoreStep in
          // research/release-state.ts): a score not there yet is asked of the provider, one request at a time.
          try {
            const s = lab.session(id)
            if (s) {
              const step = scoreStep(s.record.cwd, rid => { if (scoreTold.has(rid)) return true; try { return store.get<boolean>(`release:said:${rid}`, false) } catch { return true } })
              for (const x of step.say) {
                // The noise is the one kept with the request, and the score here is said as what it is of. Marked as
                // said once it was handed over, and not before: marked first, a score whose telling failed was never told.
                const gap = x.given !== undefined && x.here !== undefined ? gapSaid(x.given, x.here, x.noise, x.hereOf) : undefined
                h.wake(id, gap ? `${x.text} ${gap}` : x.text)
                scoreTold.add(x.id)
                try { store.set(`release:said:${x.id}`, true) } catch { /* not said again while this Rogue Scientist runs */ }
              }
              for (const rid of step.ask) if (!scoring.has(rid)) { scoring.add(rid); void refreshScores(rid).catch(() => { /* asked again at the next look */ }).finally(() => scoring.delete(rid)) }
            }
          } catch { /* this look is left out */ }
          try {
            if (!keeping.keeper?.paths?.(id)) { idleTold.delete(id); continue }
            const said = idleTold.get(id) ?? new Map<string, number>()
            idleTold.set(id, said)
            const text = idleSaid(store, id, compute.listJobs(), said)
            // a compute manager reads it in roguescientist compute shares and is not woken for it. Where none can
            // work, it asks nothing of the one that leads at once and is said with the next thing that does
            // (Helpers.tellUnused)
            if (text) {
              // of the same paths, the newer sentence is the one that stands
              const named = (t: string) => [...t.matchAll(/"([^"]+)" has /g)].map(m => m[1]!)
              const now = new Set(named(text))
              h.tellUnused(id, text, kept => kept.startsWith("Compute you gave out stands unused:") && named(kept).every(n => now.has(n)))
            }
          } catch { /* this look is left out */ }
        }
      }, Number(process.env.ROGUESCIENTIST_IDLE_LOOK_MS) || 30_000)
      idleLook.unref?.()
      // What stood when the agent said the work is finished, said with what the model asked to look answers: the time
      // the person gave that is left, the research paths started, the directions with no answer. Facts, no advice:
      // on Kaggle Titanic (2026-12-15) the agent said "Finished:" ten minutes into an hour with no path started.
      const finishedFacts = (id: string): string => {
        const parts: string[] = []
        const k = kept.get(id), now = Date.now()
        if (k && k.until < NO_END && k.until > now) { const m = Math.round((k.until - now) / 60_000); parts.push(`${m} ${m === 1 ? "minute" : "minutes"} of the time the person gave ${m === 1 ? "was" : "were"} left (until ${clockAt(k.until)})`) }
        try {
          const paths = store.sessions(1000).filter(r => r.parentId === id && store.get(pathTimeKey(r.id), null) !== null).length
          parts.push(paths ? `${paths} research ${paths === 1 ? "path had" : "paths had"} been started` : "no research path had been started")
        } catch { /* said without it */ }
        try { const open = openDirections(directionsFor(store, id)).length; if (open) parts.push(`${open} ${open === 1 ? "direction had" : "directions had"} no answer`) } catch { /* said without it */ }
        if (!parts.length) return ""
        return `. When it said so, ${parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`}`
      }
      // on a plateau Rogue Scientist brings in another model: which one and with what task is decided from the record (second.ts)
      keeping.keeper.second = (id, level, still, claim, tries, finished) => {
        const s = lab.session(id), asked = s ? secondAsk(lab, s, level, still, claim, tries, finished) : undefined
        if (!asked) return undefined
        const why = claim && finished ? `${SAID_FINISHED}, and the record was put to it to look at${finishedFacts(id)}`
          : claim ? `${SAID_CANNOT}, and that was put to it to check`
          : tries ? `your last ${tries} attempts brought no real gain, and ideas of another kind were asked of it while you worked` : `the best score ${stillWords(kept.get(id))} in ${still} ${still === 1 ? "turn" : "turns"}${level === "opinion" ? ", and ideas of another kind were asked of it" : ", and it was given a turn at the work itself"}`
        return h.askByRogueScientist(id, asked.ask, why, level === "opinion" ? OPINION_MS : HANDS_MS, !!tries) ? undefined : asked.who
      }
    }
    // what an earlier Rogue Scientist kept working and did not end is taken up again, once the screen is up
    // The research paths at work when it closed go on first, for the minutes each had left (Helpers.resume), so that
    // what the one that leads is told of the closing says which went on and which ended with it.
    { const keeper = keeping.keeper; setTimeout(() => {
      if (closing || keeping.keeper !== keeper) return
      let went = new Map<string, string[]>()
      try { if (helpers) went = helpers.resume() } catch { /* they ended with the window, as before */ }
      keeper.resumed = id => went.get(id) ?? []
      try { keeper.restore() } catch { /* the person can set the goal again */ }
    }, 1500) }
    // A conversation that is opened again with a board or a brief in it gets its board pane back, once: the pane is
    // part of how such a conversation is read, and where its brief is. Closed by the person after that, it stays closed.
    const lookedFor = new Set<string>()
    const boardBack = () => {
      const back: Array<{ tab: (typeof ws.state.tabs)[number]; pane: string; id: string }> = []
      for (const tab of ws.state.tabs) for (const p of ws.allPanes(tab)) {
        const id = shows(p)
        if (!id || lookedFor.has(id)) continue
        lookedFor.add(id)
        const s = lab.session(id)
        if (!s || s.record.parentId || s.record.runId || !s.items.length || !(latestBoard(s.items) ?? latestBrief(s.items))) continue
        back.push({ tab, pane: p.id, id })
      }
      for (const b of back) {
        if (ws.state.tabs.some(t => ws.allPanes(t).some(p => p.content.type === "board" && p.content.sessionId === b.id))) continue
        ws.adopt(b.pane, { type: "board", sessionId: b.id }, brought(b.tab, b.id, b.pane).filter(p => p.content.type === "board").map(p => p.id))
      }
    }
    lab.bus.subscribe("workspace", boardBack); boardBack()
    { let busy = false; const run = () => { if (busy) return; busy = true; try { columns() } finally { busy = false } }; lab.bus.subscribe("workspace", run); lab.bus.subscribe("sessions", run); lab.onReply.push(run); run() }
    lab.onReply.push(offer)
    lab.onTurnEnd.push((s, end) => offer({ record: s.record, items: end.items }))
    // An experiment that writes the score file has its score drawn without a board being handed over: the pane
    // opens when the file has its first row. Only a file written since the conversation began counts, so what an
    // earlier conversation left in the same directory opens nothing.
    const scored = new Set<string>()
    scoreWatch = setInterval(() => {
      // The Board (with its brief card) and Compute are beside a Laboratory conversation from its first message:
      // they opened only with the agent's first words or its first score, a minute or more into a run in which
      // the person looked at a chat alone, and wanted Compute and the brief card there by default (2026-12-07).
      try { columns() } catch { /* looked at again in a moment */ }
      // What a path asked for (roguescientist compute ask) reaches the compute manager as that path's request in its own
      // words, with what it has now (src/collab/manager.ts): at once, since the manager takes one thing after
      // another. Where no manager can take it, it reaches the one that leads as a message from that path, when it is
      // not in the middle of a turn, as every ask did until 2026-12-18.
      const leads = leadsNow(ws.state.tabs.flatMap(tab => ws.allPanes(tab)) as Array<{ content: { type: string; sessionId?: string } }>, lab.activeSessions())
      for (const id of leads) {
        try {
          const s = lab.session(id)
          // also outside the Laboratory, where no manager is and the ask reaches the one that leads: it reached nobody there
          if (!s || s.record.parentId || s.record.runId) continue
          // told to a manager of an earlier Rogue Scientist and not answered: its turn ended with the closing, and the
          // ask is said again to this one (a live run: an ask said five seconds before a restart stood open after it)
          const { asks: open, ids, closed } = asksToTell(lab.store, id, bootAt)
          if (closed.length) { const at = Date.now(), gone = new Set(closed); changeAsks(lab.store, id, asks => asks.map(a => gone.has(a.id) ? { ...a, closedAt: at } : a)) }
          if (!open.length) continue
          const text = open.map(a => `Path "${a.path}" asks you for compute: ${a.text}${/[.!?]$/.test(a.text) ? "" : "."} It has: ${shareWritten(shareOf(lab.store, a.from)?.share.machines ?? [])}.`).join("\n")
          const told = () => { const at = Date.now(), all = new Set(ids); changeAsks(lab.store, id, asks => asks.map(a => all.has(a.id) ? { ...a, toldAt: at } : a)) }
          // to the manager with how every path stands then: it answers from that, and the asks are answered when its turn ends
          let stand: string[] = []
          try { stand = sharesSaid(lab.store, id, compute.listJobs(), (compute.lastDiscovered() ?? []).filter(r => r.status === "available").map(r => r.id)) } catch { /* it looks itself: roguescientist compute shares */ }
          // and how busy this computer really is: a path that runs its programs in its own shell is listed as running no job
          try { const m = machineNowIs(); if (m && stand.length) stand.push(nowLine(m)) } catch { /* said without it */ }
          if (helpers?.manager.tell(id, [text, ...(stand.length ? ["How the paths stand now:", ...stand] : [])].join("\n"), ids)) { told(); continue }
          if (s.record.status === "working" || s.record.status === "waiting" || s.backlog.length) continue
          told()
          void lab.send(id, text, { source: "collab", from: open.length === 1 ? `path ${open[0]!.path}` : "your paths" })
        } catch { /* asked again at the next look */ }
      }
      // What concerns a path working now is said to it at once, before its next step: its machines changed by the
      // compute manager when it had not asked, or the time they were given for being over (shareNews). One that is
      // not in a turn reads it with its next compute command.
      for (const id of leads) {
        try {
          const s = lab.session(id)
          // where a manager gives the machines out, also before it has had a turn in this process (after a restart)
          if (!s || s.record.parentId || s.record.runId || !helpers?.manager.takes(id)) continue
          for (const x of sharesOf(lab.store, id)) {
            if (x.status !== "working") continue
            const news = shareNews(lab.store, id, x.sessionId, x.share)
            if (!news) continue
            news.told()
            lab.tell(x.sessionId, news.text, { source: "collab", from: "the compute manager" })
          }
        } catch { /* said at the next look, or with its next compute command */ }
      }
      for (const tab of ws.state.tabs) for (const pane of ws.allPanes(tab)) {
        if (pane.content.type !== "session") continue
        let id: string, s: ReturnType<typeof lab.session>
        try { id = pane.content.sessionId; s = lab.session(id) } catch { continue }
        if (!s || scored.has(id) || s.record.parentId || s.record.runId) continue
        let hasScores = false
        try {
          const st = statSync(join(s.record.cwd, SCORE_FILE))
          hasScores = st.isFile() && st.size > 0 && st.mtimeMs >= s.record.createdAt
        } catch { /* A Compute trial need not create the project's score file. */ }
        if (!hasScores) {
          try { hasScores = !!computeCharts(compute, s.record.cwd, id, [...s.history, ...s.items]) } catch { continue }
        }
        if (!hasScores) continue
        scored.add(id)
        const at = ws.locate(id)
        if (!at || ws.state.tabs.some(t => ws.allPanes(t).some(p => p.content.type === "board" && p.content.sessionId === id))) continue
        ws.adopt(at.pane.id, { type: "board", sessionId: id }, brought(at.tab, id, at.pane.id).filter(p => p.content.type === "board").map(p => p.id))
      }
    }, 1500)
    // A directory with a judge: when a turn has ended and the best row of the score file is not the one judged last,
    // Rogue Scientist runs the person's command on it and says in the conversation what came of it. The agent is told only
    // when the judge did not confirm the row, a few times at most. The command may run the agent's code outside
    // the box the agent works in, so this happens by itself only where the agent is allowed everything already;
    // elsewhere the person runs the judge from the commands.
    const judgeSaid = new Map<string, number>()
    // One run of the judge for a conversation, on the best row or on the row named, and what is said of it. A goal
    // that waits for the judge's word is told what came of it, whatever that was (Keeper.judgedNow).
    const judgeFor1 = (id: string, cwd: string, of?: number) => {
      void runJudge(cwd, undefined, of).then(j => {
        if (j && lab.session(id)) {
          lab.addNotice(id, j.failed || !j.same ? "warn" : "info", `The judge: ${judgedLine(j)}.`)
          // a best result the judge did not confirm is something the person must know, wherever they are looking
          if (j.failed || !j.same) lab.raise({ sessionId: id, kind: "failed", title: `${lab.session(id)?.record.title ?? "A conversation"}: the judge did not confirm the best result`, detail: `The judge: ${judgedLine(j)}.` })
          if ((j.failed || !j.same) && (judgeSaid.get(id) ?? 0) < 3) { judgeSaid.set(id, (judgeSaid.get(id) ?? 0) + 1); void lab.send(id, judgeText(j), { source: "collab", from: "Rogue Scientist" }) }
        }
        keeping.keeper?.judgedNow(id, j)
      }).catch(err => { lab.addNotice(id, "warn", `The judge could not be run: ${(err as Error).message}`); keeping.keeper?.judgedNow(id, undefined) })
    }
    // The score a goal names is reached by a row the judge has not confirmed: the keeper asks for the judge on that
    // row. Where one runs for the directory already, its end is told to the keeper, which asks again if it must.
    if (keeping.keeper) keeping.keeper.judge = (id, n) => {
      const s = lab.session(id)
      if (!s || s.record.parentId || s.record.runId || s.permissionMode !== "allow-all" || !judgeFor(s.record.cwd)) return false
      if (!judging(s.record.cwd)) judgeFor1(id, s.record.cwd, n)
      return true
    }
    lab.onTurnEnd.push((s, end) => {
      if (end.reason !== "completed" || s.record.parentId || s.record.runId || s.permissionMode !== "allow-all") return
      const cwd = s.record.cwd, id = s.record.id
      const setting = judgeFor(cwd)
      if (!setting || judging(cwd)) return
      const found = bestRow(cwd), last = judged.get(cwd)
      if (!found || (last && !last.failed && last.command === setting.command && last.n === found.best.n && last.hash === rowHash(found.best.row) && judgedHolds(cwd, last))) return
      judgeFor1(id, cwd)
    })
    // What a reply says it found, held against the score file (src/board/claims.ts): a number given as the best or
    // the score that no attempt there backs is said in the conversation, once for each number. One better than every
    // attempt is also put in the inbox, and the agent is asked once to log it or say where it comes from: the board,
    // the judge and keeping it at work read the file, so a result that is only in a reply is lost to all three.
    const claimSeen = new Map<string, Set<string>>(), claimAsked = new Set<string>()
    lab.onTurnEnd.push((s, end) => {
      if (end.reason !== "completed" || s.record.parentId || s.record.runId) return
      const reply = end.items.flatMap(i => (i.kind === "assistant" ? [i.text] : [])).join("\n")
      if (!reply.trim()) return
      const read = readScoreFile(s.record.cwd)
      if (!read?.rows.length) return
      const id = s.record.id, seen = claimSeen.get(id) ?? new Set<string>()
      claimSeen.set(id, seen)
      const found = claimProblems(reply, read).filter(p => !seen.has(p.said))
      if (!found.length) return
      for (const p of found) seen.add(p.said)
      lab.addNotice(id, "warn", found.map(p => p.text).join(" "))
      const beyond = found.find(p => p.beyond)
      if (!beyond) return
      lab.raise({ id: `claim-${id}`, sessionId: id, kind: "failed", title: `${s.record.title}: a result in the reply is not in ${SCORE_FILE}`, detail: beyond.text })
      if (claimAsked.has(id)) return
      claimAsked.add(id)
      void lab.send(id, claimText(beyond), { source: "collab", from: "Rogue Scientist" })
    })
    // When a turn has ended, Rogue Scientist looks at the files of the conversation's board and tells the agent what of the
    // board could not be drawn (src/board/feedback.ts). A board is settled once it was looked at after a turn in
    // which the agent did some work, or once something was said about it: until then a file that is not there is
    // not expected yet. A few times at most in a conversation: an agent that cannot put its board right is not
    // asked again and again. A block that was refused is said too, a board or any other: the agent sees its own
    // text, not that nothing was drawn from it, and without being told it goes over the same limit in every reply.
    // How a board fits its pane is looked at once for a board, at the first size of its pane at which a chart can be
    // read at all. A pane too short for any chart is the person's to change, not the agent's: the person is told the
    // key, once for each size, and the board is looked at again when the pane has another size.
    const reviewed = new Set<string>(), said = new Map<string, number>(), shortAt = new Map<string, string>()
    const leader = () => (lab.config.keys.leader ?? "ctrl+g").split("+").filter(Boolean).map(p => p[0]!.toUpperCase() + p.slice(1)).join("+")
    lab.onTurnEnd.push((s, end) => {
      if (process.env.ROGUESCIENTIST_BOARD_FEEDBACK === "off" || end.reason !== "completed" || s.record.parentId || s.record.runId) return
      const id = s.record.id, found = latestBoard(s.items)
      const turn = end.items
      const refused = turn.flatMap(i => (i.kind === "assistant" ? refusedBlocks(i.text).map(r => ({ item: i.id, ...r })) : [])).filter(r => !reviewed.has(`${id}:refused:${r.item}`))
      const key = `${id}:${found?.itemId ?? "score"}`
      const drawnNow = boardFacts.get(id), resized = shortAt.has(key) && !!drawnNow && `${drawnNow.cols}x${drawnNow.rows}` !== shortAt.get(key)
      if ((reviewed.has(key) && !resized && !refused.length) || (said.get(id) ?? 0) >= 3) return
      // helpers asked for in this reply start now, and their files are not written yet: the board is looked at when the agent has answered their report
      if (hasDelegates(turn)) return
      const worked = turn.some(i => i.kind === "tool"), fresh = !reviewed.has(key)
      reviewed.add(key) // one look at a time; taken back below when this look settled nothing
      for (const r of refused) reviewed.add(`${id}:refused:${r.item}`)
      void (async () => {
        const feed = new Feed(s.record.cwd)
        await feed.refresh([SCORE_FILE, ...(found ? sourcesOf(found.board) : [])], Date.now(), wholeSources(found?.board), wideSources(found?.board), pictureSources(found?.board), spreadSources(found?.board))
        const score = feed.data(SCORE_FILE), fault = fresh ? scoreFileFault(score) : undefined, board = boardShown(found?.board, score)
        const problems = fresh && board ? boardProblems(board, source => feed.data(source), worked) : []
        if (fresh && !worked && !problems.length && !fault) reviewed.delete(key)
        // How the board fits its pane is known to the pane that draws it, a moment after it has drawn it. It is
        // looked at once for a board, whatever its files hold.
        const item = found?.itemId ?? "score", fits = `${key}:fits`
        const open = () => ws.state.tabs.some(t => ws.allPanes(t).some(p => p.content.type === "board" && p.content.sessionId === id))
        let layout: string[] = []
        if (board && !reviewed.has(fits)) {
          reviewed.add(fits)
          for (let wait = 0; open() && boardFacts.get(id)?.item !== item && wait < 7; wait++) await new Promise(r => setTimeout(r, 300))
          const drawn = boardFacts.get(id), size = drawn ? `${drawn.cols}x${drawn.rows}` : ""
          if (drawn?.item !== item) reviewed.delete(fits)
          else if (tooShort(drawn)) {
            reviewed.delete(fits)
            if (shortAt.get(key) !== size && lab.session(id)) lab.addNotice(id, "info", `The board's pane is ${drawn.rows} rows tall, too short for a chart to be read. ${leader()} z on the board makes it fill the tab, and again puts it back.`)
            shortAt.set(key, size)
          } else { shortAt.delete(key); layout = layoutProblems(drawn, board) }
        }
        const facts = boardFacts.get(id)
        if ((!problems.length && !fault && !refused.length && !layout.length) || !lab.session(id)) return
        said.set(id, (said.get(id) ?? 0) + 1)
        const files = problems.some(p => p.kind === "empty") ? await dataFiles(s.record.cwd) : []
        const boards = refused.filter(r => r.what === "board").map(r => r.why), blocks = refused.filter(r => r.what !== "board")
        await lab.send(id, feedbackText(board, problems, files, { refused: boards, blocks, fault, layout, seen: facts?.item === item ? facts.dir : undefined }), { source: "collab", from: "Rogue Scientist" })
      })().catch(err => { reviewed.delete(key); lab.addNotice(id, "warn", `The board's files could not be looked at: ${(err as Error).message}`) })
    })
    lab.onSessionDeleted.push(id => {
      historyTold.delete(id); columned.delete(id); ideasPut.delete(id); ideasMoved.delete(id)
      spentPut.delete(id); rowsDone.delete(id); offered.delete(id); goalMissed.delete(id)
      lookedFor.delete(id); scored.delete(id); judgeSaid.delete(id); claimSeen.delete(id)
      claimAsked.delete(id); said.delete(id)
      for (const k of [...reviewed]) if (k.startsWith(`${id}:`)) reviewed.delete(k)
      for (const k of [...shortAt.keys()]) if (k.startsWith(`${id}:`)) shortAt.delete(k)
    })
  }
  /**
   * Change the config file and apply the change to the running program. Nothing is applied unless it was saved, so
   * what is on screen and what the next start reads cannot drift apart. The caller shows `reason` when it was not.
   */
  const configure = (edit: (raw: Record<string, any>) => void): SaveResult => {
    const before = JSON.stringify([lab.config.endpoints, lab.config.acp_agents, lab.config.providers, lab.config.limits.max_tool_rounds])
    let next: ConfigWrite
    try { next = updateConfig(edit) } catch (err) { next = { ...lab.loaded, saved: false, reason: `Not saved: ${(err as Error).message}` } }
    if (!next.saved) {
      // Also kept where it can be found later: a message in the interface is gone after a few seconds. What made the
      // file unwritable (a read-only home) can make the log unwritable too, and the caller still has to get the reason.
      try { store.logEvent({ type: "config.not-saved", source: "roguescientist", summary: next.reason }); lab.bus.emitSoon("events", 150) } catch { /* the reason is returned either way */ }
      return { saved: false, reason: next.reason }
    }
    lab.setConfig({ config: next.config, issues: next.issues, path: next.path, exists: next.exists })
    process.env.ROGUESCIENTIST_SANDBOX = next.config.sandbox ? "on" : "off"
    if (JSON.stringify([next.config.endpoints, next.config.acp_agents, next.config.providers, next.config.limits.max_tool_rounds]) !== before) {
      lab.setProviders(buildProviders(next.config))
      void lab.refreshProviders()
    }
    return { saved: true, backup: next.backup }
  }
  /**
   * The way out of the program: every agent is stopped, and one that does not answer the request to stop is not
   * left running behind Rogue Scientist's back. Resolves with how many had to be stopped outright.
   */
  const shutdown = async (): Promise<number> => {
    closing = true
    if (scoreWatch) clearInterval(scoreWatch)
    keeping.keeper?.dispose()
    stopUsage?.()
    // rows written just before are recorded, and a best's code being saved is saved, before the agents are stopped
    await rowWatch.dispose()
    // the research paths at work are written down as paused: they go on at the next start (Helpers.resume)
    try { helpers?.pause() } catch { /* they end with the window, as before */ }
    await lab.shutdown()
    return endStragglers()
  }
  return { store, lab, discovery, collab, compute, helpers: helpers as Helpers, workspace: workspace as Workspace, configure, shutdown }
}
