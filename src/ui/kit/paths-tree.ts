/**
 * The research paths of a conversation as a tree: the one that leads, its paths, each path's ideas, each idea's
 * experiments.
 *
 * The list this replaces said of a path its name, its model and "working 8m": whether it was thinking, running
 * something, stuck on its service or holding compute it did not use could not be read, and neither could what it had
 * tried (a live run, 2026-12-08). The person, who wanted it shown more like a tree, as git or a list draws one, was
 * shown this tree as a mockup that day and said to build it. A path is two lines while it is closed: what it is doing
 * now, in words, and its idea, how many experiments it has run and how much of its compute is in use. Opened, it
 * lists its ideas newest first, and an idea lists its experiments, each with how it ended.
 *
 * An idea here is what a path ran together: the experiments of one roguescientist compute batch under the name the path
 * gave it, or a single job. Nothing is drawn of which idea grew from which: no record says so yet.
 *
 * This file only works out the lines. The pane draws them (src/ui/others-pane.tsx).
 */
import { precise } from "../../core/format"
import { fit } from "./layout"

export interface TreeJob {
  id: string; sessionId?: string; name: string; status: string
  /** Where it runs: "local", "kaggle", "colab" or "hf". */
  machine: string
  createdAt: number; startedAt?: number; endedAt?: number; error?: string
  batch?: { id: string; name: string; label: string }
  /** The score the experiment reported, and where it reported none, the last line it wrote. */
  score?: number; last?: string
}
export interface TreePath {
  /** Its conversation, the path's name, and whose model runs it. */
  id: string; name: string; agent: string; model?: string
  startedAt: number
  /** Its own conversation and those of the sub agents it brought in: a job of any of them is a job of the path. */
  under: string[]
  /** What it last said it is about to try (roguescientist ideas). */
  idea?: string
  /** The compute it was given: as it is written ("local:4 kaggle"), and machine by machine. */
  share?: { written: string; machines: Array<{ id: string; cores?: number }> }
  /** Its service answered "too many requests" and the call waits. */
  waiting?: { since: number }
  /**
   * The best score of the attempts it wrote to the score file. The star goes to the experiment that reported this
   * score and to no other: what an experiment reports is its own measure, and a path whose experiments reported a
   * penalty that reached 0 had a star on "0" beside a true best of 28.7 (the records of a live run, 2026-12-08).
   */
  best?: number
  /** What it last reported to the one that leads. */
  report?: { at: number; text: string }
}
export type Tone = "text" | "bold" | "faint" | "muted" | "run" | "warn" | "error" | "star"
export interface TreeLine {
  key: string
  /** The branch lines before it, and the agent whose icon stands after them. */
  prefix: string; icon?: string
  parts: Array<{ t: string; tone: Tone }>
  /** What a click on the line does: open or close a path or an idea, or show the path's conversation. */
  click?: { kind: "path" | "idea" | "conversation"; id: string }
  open?: boolean
}
export interface TreeIdea { key: string; name: string; jobs: TreeJob[]; at: number }

const live = (j: TreeJob) => j.status === "queued" || j.status === "running"
const short = (ms: number) => { const s = Math.max(0, Math.round(ms / 1000)); return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s` : `${Math.floor(s / 3600)}h ${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}m` }
const machine = (id: string) => (id === "local" ? "here" : id === "kaggle" ? "on Kaggle" : id === "hf" ? "on Hugging Face" : "on Colab")
/**
 * How much of what a path was given has something on it now, as five cells. A machine given with no number is in use
 * or it is not; this computer given as cores is in use by as many of them as the path has jobs here, a job counted as
 * one core, which is all that is known of a job while it runs.
 */
function cellsOf(share: TreePath["share"], running: TreeJob[]): number | undefined {
  if (!share?.machines.length) return undefined
  let room = 0, used = 0
  for (const m of share.machines) { const size = m.cores ?? 1; room += size; used += Math.min(size, running.filter(j => j.machine === m.id).length) }
  return used ? Math.max(1, Math.round(5 * used / room)) : 0
}
const count = (n: number, one: string, many = one + "s") => `${n} ${n === 1 ? one : many}`

/** What a path ran together, in the order it ran it: the experiments of one batch are one idea, a job alone is one. */
export function ideasOf(jobs: TreeJob[]): TreeIdea[] {
  const out: TreeIdea[] = [], by = new Map<string, TreeIdea>()
  for (const j of [...jobs].sort((a, b) => a.createdAt - b.createdAt)) {
    const had = j.batch ? by.get(j.batch.id) : undefined
    if (had) { had.jobs.push(j); continue }
    const idea = { key: j.batch?.id ?? j.id, name: j.batch?.name ?? j.name, jobs: [j], at: j.createdAt }
    if (j.batch) by.set(j.batch.id, idea)
    out.push(idea)
  }
  return out
}

/** The better of two scores, when which way is better is known. */
const better = (a: number, b: number, goal: "min" | "max") => (goal === "min" ? a < b : a > b)
const bestOf = (jobs: TreeJob[], goal?: "min" | "max") => {
  const scores = jobs.flatMap(j => (typeof j.score === "number" && Number.isFinite(j.score) ? [j.score] : []))
  if (!scores.length) return undefined
  return goal ? scores.reduce((a, b) => (better(b, a, goal) ? b : a)) : scores[scores.length - 1]
}

export interface TreeInput {
  now: number
  /** The conversation that leads: whether a turn of it runs, and since when it has been so. */
  lead: { id: string; working: boolean; since: number }
  paths: TreePath[]
  /** Every job of this work: those of the one that leads carry its id, those of a path one of `under`, and those of a path that has ended some other. */
  jobs: TreeJob[]
  goal?: "min" | "max"
  /** The path that is opened, and the idea opened in it (none named: its newest). */
  open?: string; openIdea?: string
}

/** The tree as lines of `width` columns, with the two lines above it: how many are at work, and who ran the experiments. */
export function pathsTree(input: TreeInput, width: number): { head: string; who: string; lines: TreeLine[] } {
  const { now, lead, paths, jobs, goal } = input
  const mine = (p: TreePath) => jobs.filter(j => j.sessionId !== undefined && p.under.includes(j.sessionId))
  // every experiment of this work that has ended, also those of paths that have ended since
  const byLead = jobs.filter(j => j.sessionId === lead.id && !live(j)).length
  const byPaths = jobs.filter(j => j.sessionId !== lead.id && !live(j)).length
  const head = `${paths.length} at work · ${count(byPaths + byLead, "experiment")}`
  const who = byPaths + byLead ? `${byPaths} by the paths · ${byLead} by the lead` : ""
  const lines: TreeLine[] = []
  const room = Math.max(20, width)
  // the one that leads, at the root: at work, or waiting for something to happen
  const leadSays = lead.working ? "at work" : paths.length ? "waits until a path reports" : "at rest"
  lines.push({ key: "lead", prefix: "● ", parts: [{ t: "Lead".padEnd(8), tone: "bold" }, { t: fit(leadSays, Math.max(8, room - 18)).padEnd(Math.max(8, room - 18)), tone: lead.working ? "text" : "faint" }, { t: short(now - lead.since).padStart(8), tone: "faint" }] })
  if (paths.length) lines.push({ key: "gap", prefix: "│", parts: [] })
  const nameW = Math.min(14, Math.max(6, ...paths.map(p => p.name.length)))
  paths.forEach((p, i) => {
    const last = i === paths.length - 1, branch = last ? "└─" : "├─", down = last ? "   " : "│  "
    const all = mine(p), running = all.filter(live), ended = all.filter(j => !live(j))
    const away = running.filter(j => j.machine !== "local")
    const lastEnd = Math.max(p.startedAt, ...ended.map(j => j.endedAt ?? j.createdAt))
    const idle = running.length ? 0 : now - lastEnd
    let says: string, tone: Tone, since: number
    if (running.length) {
      // where they run, each place with its number: a path with one job on Colab and one on Kaggle was shown as
      // "running 2 experiments on Colab" (a live run, 2026-12-09)
      const places = new Map<string, number>()
      for (const j of [...running.filter(j => j.machine === "local"), ...away]) places.set(machine(j.machine), (places.get(machine(j.machine)) ?? 0) + 1)
      says = places.size > 1 ? `running ${[...places].map(([where, n]) => `${n} ${where}`).join(", ")}` : `running ${count(running.length, "experiment")}${away.length ? ` ${machine(away[0]!.machine)}` : ""}`
      tone = "run"; since = now - Math.min(...running.map(j => j.startedAt ?? j.createdAt))
    } else if (p.waiting) { says = "waiting for its service"; tone = "warn"; since = now - p.waiting.since }
    // two minutes is where the shares themselves call compute unused (compute/share.ts)
    else if (p.share?.machines.length && idle >= 120_000) { says = "thinking, its compute unused"; tone = "warn"; since = idle }
    else { says = "thinking"; tone = "faint"; since = idle }
    const isOpen = input.open === p.id
    const stateW = Math.max(8, room - 4 - 3 - nameW - 1 - 8)
    lines.push({ key: p.id, prefix: `${branch}${isOpen ? "▾" : "▸"} `, icon: p.agent, click: { kind: "path", id: p.id }, open: isOpen,
      parts: [{ t: p.name.length > nameW ? fit(p.name, nameW) : p.name.padEnd(nameW), tone: "bold" }, { t: " " + fit(says, stateW).padEnd(stateW), tone }, { t: short(since).padStart(8), tone: "faint" }] })
    const cells = cellsOf(p.share, running)
    const bar: TreeLine["parts"] = cells === undefined ? [] : [{ t: "  " + "█".repeat(cells), tone: "run" }, { t: "░".repeat(5 - cells), tone: "faint" }]
    const ideas = ideasOf(all)
    if (!isOpen) {
      const idea = p.idea ?? ideas[ideas.length - 1]?.name ?? "finding its first idea"
      // what it has run and how much of its compute is in use stand at the right edge, under the times
      const done = `${ended.length} done`, ideaW = Math.max(8, room - 6 - 1 - done.length - (bar.length ? 7 : 0))
      lines.push({ key: p.id + ":2", prefix: `${down}   `, click: { kind: "path", id: p.id }, parts: [{ t: fit(idea, ideaW).padEnd(ideaW) + " ", tone: "faint" }, { t: done, tone: "faint" }, ...bar] })
      return
    }
    lines.push({ key: p.id + ":who", prefix: `${down}│  `, parts: [{ t: fit([p.model ?? p.agent, p.share ? `has ${p.share.written}` : ""].filter(Boolean).join(" · "), room - 6), tone: "faint" }] })
    lines.push({ key: p.id + ":use", prefix: `${down}│  `, parts: [{ t: `${ended.length} done`, tone: "faint" }, ...(bar.length ? [{ t: " · compute", tone: "faint" as Tone }, ...bar, { t: running.length ? `  ${running.length} on it now` : "  nothing on it now", tone: "faint" as Tone }] : [])] })
    const starred = (score: number) => p.best !== undefined && Number.isFinite(p.best) && precise(score) === precise(p.best)
    // the idea opened in it: the one named, or else its newest
    const shown = ideas.find(x => `${p.id}:${x.key}` === input.openIdea)?.key ?? (input.openIdea?.startsWith(p.id + ":") ? undefined : ideas[ideas.length - 1]?.key)
    if (!ideas.length) lines.push({ key: p.id + ":none", prefix: `${down}├─ `, parts: [{ t: fit(p.idea ? `nothing run yet · ${p.idea}` : "nothing run yet · it is finding its first idea", room - 6), tone: "faint" }] })
    ideas.slice().reverse().forEach((idea, k) => {
      const no = ideas.length - k, at = idea.jobs.filter(live), over = idea.jobs.filter(j => !live(j))
      // the score an idea is shown with: that of its starred experiment where it has one, else the best it reported
      const held = over.find(j => typeof j.score === "number" && starred(j.score))?.score
      const best = held ?? bestOf(over, goal), isShown = shown === idea.key
      const tail: TreeLine["parts"] = at.length
        ? [{ t: `${at.length} running · ${short(now - Math.min(...at.map(j => j.startedAt ?? j.createdAt)))}`, tone: "run" }]
        : [{ t: `${over.length} run`, tone: "faint" }, ...(best !== undefined ? [{ t: `  ${precise(best)}`, tone: "text" as Tone }, ...(starred(best) ? [{ t: " ★", tone: "star" as Tone }] : [])] : [])]
      const tailW = tail.reduce((n, x) => n + x.t.length, 0)
      // An idea of one job and that job are two rows: with one key for both, the screen kept rows of earlier
      // states and showed an idea several times over (a live run, 2026-12-08).
      lines.push({ key: `${p.id}:idea:${idea.key}`, prefix: `${down}├─${isShown ? "▾" : "▸"} `, click: { kind: "idea", id: `${p.id}:${idea.key}` }, open: isShown,
        parts: [{ t: String(no).padStart(2) + " ", tone: "bold" }, { t: fit(idea.name, Math.max(8, room - 7 - 3 - 1 - tailW)).padEnd(Math.max(8, room - 7 - 3 - 1 - tailW)) + " ", tone: "text" }, ...tail] })
      if (!isShown) return
      idea.jobs.forEach((j, n) => {
        const leaf = n === idea.jobs.length - 1 ? "└─" : "├─", label = j.batch?.label ?? j.name
        const how: TreeLine["parts"] = live(j) ? [{ t: `${j.status === "queued" ? "waiting to start" : "running"} · ${short(now - (j.startedAt ?? j.createdAt))}`, tone: "run" }]
          : j.status === "failed" ? [{ t: "failed" + (j.error ? `: ${j.error.replace(/\s+/g, " ")}` : ""), tone: "error" }]
          : j.status !== "completed" ? [{ t: j.status, tone: "warn" }]
          : typeof j.score === "number" ? [{ t: precise(j.score), tone: "text" }, ...(starred(j.score) ? [{ t: " ★", tone: "star" as Tone }] : [])]
          : j.last ? [{ t: j.last.replace(/\s+/g, " "), tone: "muted" }]
          : [{ t: "done, no score given", tone: "faint" }]
        const labelW = Math.max(6, Math.min(label.length, Math.floor((room - 15) / 2)))
        // the score with its star where both fit; else what happened as one cut line
        const whole = how.reduce((x, y) => x + y.t.length, 0) <= room - 15 - labelW
        lines.push({ key: `${p.id}:job:${j.id}`, prefix: `${down}│     ${leaf} `, parts: [{ t: fit(label, labelW).padEnd(labelW) + "  ", tone: "muted" }, ...(whole ? how : [{ t: fit(how.map(x => x.t).join(""), Math.max(6, room - 15 - labelW)), tone: how[0]!.tone }])] })
      })
    })
    if (p.report) {
      const words = p.report.text.replace(/```[\s\S]*?(?:```|$)/g, " ").replace(/[*_`#>]/g, "").replace(/\s+/g, " ").trim().split(" ")
      const wide = Math.max(12, room - 9), rows: string[] = []
      let row = ""
      for (const w of words) { if (rows.length >= 3) break; if ((row + " " + w).trim().length > wide) { rows.push(row.trim()); row = w } else row += " " + w }
      if (rows.length < 3 && row.trim()) rows.push(row.trim()); else if (rows.length >= 3) rows[2] = fit(rows[2]! + " …", wide)
      lines.push({ key: p.id + ":report", prefix: `${down}├─ `, parts: [{ t: `report to the lead, ${new Date(p.report.at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`, tone: "faint" }] })
      rows.forEach((r, n) => lines.push({ key: `${p.id}:report:${n}`, prefix: `${down}│     `, parts: [{ t: r, tone: "muted" }] }))
    }
    lines.push({ key: p.id + ":open", prefix: `${down}└─ `, click: { kind: "conversation", id: p.id }, parts: [{ t: "open its conversation", tone: "text" }, { t: " ›", tone: "faint" }] })
  })
  return { head, who, lines }
}
