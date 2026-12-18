/**
 * Compute at a glance: what a person wants to know before any control. Where can work run, is anything running, is
 * that machine coping, and how did the last jobs end.
 *
 * Every machine is one line: the service's own icon, its name, and in words what state it is in. The machine that is
 * working opens: the job it runs, how long it has run and when it is stopped, and one filled bar for each thing the
 * job can run out of. This computer's bars are always open, since it is in use with or without a job. Everything that can be done to a machine or a job stays in the pages behind this view.
 */
import { availableParallelism } from "node:os"
import { useEffect, useRef, useState, type ReactNode } from "react"
import type { ScrollBoxRenderable } from "@opentui/core"
import type { ComputeService } from "../compute/service"
import type { ComputeJob, ComputeResource, ComputeRuntime, StoppedBy } from "../compute/types"
import { coresOf, coresUsed } from "../compute/now"
import { watchUsage, type MachineUsage } from "../compute/usage"
import { plain, useActive, useKeys, useTheme } from "./context"
import { Section } from "./section"
import { fit } from "./kit/layout"
import { type Tone } from "../core/blocks"
import { span } from "../core/format"
import { machineOf, parseShare } from "../compute/share"
import type { Decided } from "../collab/manager"
import { BOLD, Spinner } from "./primitives"
import { ServiceIcon, serviceName } from "./service-icon"

export type ComputePage = "Resources" | "Runtimes" | "Jobs"
const NAME = 14, MAX_WIDTH = 78, PATH_W = 16, PATH_SHORT = 9, LABEL = 10
const active = (job: ComputeJob) => job.status === "queued" || job.status === "running"
const errorText = (error: unknown) => error instanceof Error ? error.message : String(error)
const gb = (bytes: number) => (bytes / 2 ** 30).toFixed(1)
const count = (value: number) => value.toLocaleString("en-US", { maximumFractionDigits: 1 })
const clock = (at: number) => new Date(at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })
/** A time limit in a word: "5m", not "5m 00s". */
const limit = (ms: number) => ms < 60_000 ? Math.round(ms / 1000) + "s" : ms < 3_600_000 ? Math.round(ms / 60_000) + "m" : span(ms)

/**
 * What each project's Compute bar says now. The pane writes it when it changes and tells the bus ("compute"), so
 * the bar is drawn again then: a bar is drawn only when something it listens to changes, and a job that starts
 * changes nothing else on the screen.
 */
export const computeHeadlines = new Map<string, string>()

/** What the pane's bar says about the project's jobs, so the state is read without looking into the pane. */
/**
 * Why a job stopped, as its row says it: with the word "stopped" where the row has room, and shorter where it is
 * narrow. Every stop read "stopped" alike, and the person could not tell their own Ctrl+C, the end of a goal and an
 * agent's choice apart (2026-12-18).
 */
const STOPPED_SAYS: Record<StoppedBy, [string, string]> = {
  goal: ["stopped: goal ended", "goal ended"],
  agent: ["stopped by agent", "agent stopped"],
  person: ["stopped by you", "you stopped"],
  quit: ["stopped at quit", "you quit"],
  time: ["stopped: time limit", "time limit"],
  machine: ["stopped: machine gone", "machine gone"],
}
export function stoppedSays(job: Pick<ComputeJob, "stoppedBy">, room: number): string {
  const said = job.stoppedBy ? STOPPED_SAYS[job.stoppedBy] : undefined
  return !said ? "stopped" : said[0].length <= room ? said[0] : said[1].length <= room ? said[1] : "stopped"
}

export function computeHeadline(jobs: ComputeJob[]): string {
  const running = jobs.filter(active)
  if (!running.length) return "nothing running"
  const places = [...new Set(running.map(job => job.provider))]
  const where = places.length === 1 ? " on " + (places[0] === "local" ? serviceName("local").replace(/^This/, "this") : serviceName(places[0]!)) : ""
  return running.length + (running.length === 1 ? " job" : " jobs") + where
}

/** A filled bar: how much of something is in use. `full` is where it turns to the colour of a warning. */
function Meter({ label, value, says, width, busy = 0.6, full = 0.85 }: { label: string; value: number; says: string; width: number; busy?: number; full?: number }) {
  const c = useTheme()
  const share = Math.min(1, Math.max(0, value))
  const cells = Math.max(6, width - label.length - says.length - 3), filled = Math.round(share * cells)
  return <text wrapMode="none" selectable={false}>
    <span fg={c.muted}>{label + " "}</span>
    <span fg={share >= full ? c.error : share >= busy ? c.warn : c.good}>{"█".repeat(filled)}</span><span fg={c.border}>{"░".repeat(cells - filled)}</span>
    <span fg={c.text}>{"  " + says}</span>
  </text>
}
interface Bar { label: string; value: number; says: string; busy?: number; full?: number }
/** Bars of one length, so their fills can be compared by eye. */
function Meters({ bars, width }: { bars: Bar[]; width: number }) {
  const label = Math.max(...bars.map(bar => bar.label.length)), says = Math.max(...bars.map(bar => bar.says.length))
  return <>{bars.map(bar => <Meter key={bar.label} {...bar} label={bar.label.padEnd(label)} says={bar.says.padStart(says)} width={width} />)}</>
}

/** A machine that is not working, in words: can it be used, and what does it offer or cost. */
function standing(resource: ComputeResource, held: ComputeRuntime | undefined, kept = 0): { says: string; tone: Tone } {
  if (resource.status === "connect") return { says: "sign in to use", tone: "warn" }
  if (resource.status === "unavailable") return { says: "not set up", tone: "faint" }
  // a held machine is paid for while it waits: that is said before anything else
  if (held) return { says: (held.status === "allocating" ? "getting " : "holding ") + held.accelerator + (held.status === "allocating" ? "" : " until " + clock(held.deadlineAt)), tone: "warn" }
  const facts = ["ready"]
  // what costs nothing is said as that: an agent may use it by itself, and the person reads here that it can
  if (resource.id === "kaggle") return { says: "ready · free · " + (resource.gpuHoursLeft !== undefined && resource.gpuHoursAllowed !== undefined
    ? "GPU " + Math.round(resource.gpuHoursLeft * 10) / 10 + " of " + Math.round(resource.gpuHoursAllowed * 10) / 10 + " h left this week" : "a GPU when a job asks for one"), tone: "faint" }
  if (resource.id === "colab" && resource.balanceUnits === 0) return { says: "ready · free machine only · no paid units", tone: "faint" }
  if (resource.id === "hf" && resource.billingMode === "prepaid") {
    // the balance Hugging Face reports, less what the jobs running there can still cost
    const left = resource.creditUsd === undefined ? undefined : Math.max(0, resource.creditUsd - kept)
    return { says: "ready · your credit · " + (left === undefined ? "balance not reported now" : "$" + left.toFixed(2) + " left"), tone: left === undefined ? "warn" : "faint" }
  }
  if (resource.balanceUnits !== undefined) facts.push(count(resource.balanceUnits) + " units left")
  const gpus = (resource.accelerators ?? []).filter(option => option.id !== "cpu" && option.eligible !== false).map(option => option.label)
  if (gpus.length) facts.push("GPUs " + gpus.join(", "))
  if (resource.id === "hf") facts.push("paid, asks you first")
  return { says: facts.join(" · "), tone: "faint" }
}

/** The bars of a job that runs somewhere else, from what that place reports about it. */
function remoteBars(job: ComputeJob | undefined, runtime: ComputeRuntime | undefined): Bar[] {
  const usage = job?.usage
  if (!usage) return []
  const bars: Bar[] = []
  // processors first, as for this computer: the share of that machine's cores the job is using now
  const cores = usage.cpuCount ?? runtime?.cpuCount
  if (usage.cpuPercent !== undefined && cores) bars.push({ label: "CPU", value: Math.min(1, usage.cpuPercent / 100 / cores), says: Math.round(Math.min(100, usage.cpuPercent / cores)) + "%", busy: 2, full: 2 })
  if (usage.gpuPercent !== undefined) bars.push({ label: "GPU", value: usage.gpuPercent / 100, says: Math.round(usage.gpuPercent) + "%", busy: 2, full: 2 })
  const gpuAll = usage.gpuMemoryTotalBytes ?? runtime?.gpuMemoryBytes, all = usage.memoryTotalBytes ?? runtime?.memoryBytes
  if (usage.gpuMemoryBytes !== undefined && gpuAll) bars.push({ label: "GPU memory", value: usage.gpuMemoryBytes / gpuAll, says: gb(usage.gpuMemoryBytes) + " of " + gb(gpuAll) + " GB", busy: 0.82, full: 0.92 })
  if (usage.memoryBytes !== undefined && all) bars.push({ label: "Memory", value: usage.memoryBytes / all, says: gb(usage.memoryBytes) + " of " + gb(all) + " GB", busy: 0.82, full: 0.92 })
  return bars
}

/** One piece of the manager's row: words, or the icon of a machine (two cells). */
export interface RowPart { text?: string; icon?: string; tone?: "text" | "muted" | "faint" | "good" }
/** How long the allocation shows one path before it shows the next. */
export const TICK_MS = 3000
/** A machine as a person names it, beside its icon. */
const MACHINE_SAYS: Record<string, string> = { local: "this Mac", kaggle: "Kaggle", colab: "Colab", hf: "Hugging Face" }
/** The words before the two arrows, of one width so that the arrows stand under each other. */
const NEEDS = "needs \u2192 ", GETS = "gets  \u2192 "
/** The name of a path as the two rows show it: whole where the reason is whole beside it, else cut short. */
function shownName(d: Decided, room: number): string {
  const why = d.need ?? "", full = d.path ?? ""
  return fit(full, why && room - 3 - Bun.stringWidth(full) - NEEDS.length < Bun.stringWidth(why) ? PATH_SHORT : PATH_W + 6).trimEnd()
}
/**
 * The first row of the allocation for one path, in `room` cells: the path, then "needs →" and what its work is in
 * the manager's few plain words ("exact-mid  needs → 2 searches at once"). The row under it says "gets →" and
 * what the path is given for that, the two arrows under each other. The person's own first words for it were "this
 * needs parallel compute, allocate GPU"; bare arrows left a person to guess what stood on either side of them
 * ("can we make it more understandable"), and whole sentences were "too much text .. where are arrows" (all
 * 2026-12-18). So two small words name the two sides, and the arrows join them.
 */
export function intentLine(d: Decided, room: number): RowPart[] {
  // "cpu x4", as a manager before this form wrote it, reads as the count it is: "cpu ×4"
  const why = (d.need ?? "").replace(/\bx\s*(\d)/g, "\u00d7$1"), name = shownName(d, room)
  const forWhy = room - 3 - Bun.stringWidth(name) - NEEDS.length
  const parts: RowPart[] = [{ text: " " + name, tone: "text" }]
  if (why && forWhy >= 4) parts.push({ text: "  " + NEEDS, tone: "faint" }, { text: fit(why, forWhy).trimEnd().replace(/[\s,]+\u2026$/, "\u2026"), tone: "muted" })
  return parts
}
/**
 * The second row, in `room` cells, set in under the name so that its arrow stands under the first: "gets →", each
 * machine the path is given as its icon and its name ("4 cores" for a part of this computer), and, with `running`
 * (the jobs the path runs on each machine now), how that is used: "4 jobs" or "idle". A path given nothing gets
 * "no machine", and of one the manager has not answered yet it says "deciding". Where the names have no room the
 * icons stand alone.
 */
export function givenLine(d: Decided, room: number, running?: Record<string, number>): RowPart[] {
  const indent = 3 + Bun.stringWidth(shownName(d, room)), left = room - indent - GETS.length
  const gets: RowPart = { text: " ".repeat(indent) + GETS, tone: "faint" }
  const read = d.waits ? undefined : parseShare(d.machines)
  if (!read) return [gets, { text: "deciding", tone: "faint" }]
  if ("error" in read) return [gets, { text: fit(d.machines ?? "", Math.max(4, left)).trimEnd(), tone: "muted" }]
  if (!read.machines.length) return [gets, { text: "no machine", tone: "muted" }]
  const n = running ? read.machines.reduce((sum, m) => sum + (running[m.id] ?? 0), 0) : 0
  const use: RowPart[] = !running ? [] : n ? [{ text: ` \u00b7 ${n} ${n === 1 ? "job" : "jobs"}`, tone: "good" }] : [{ text: " \u00b7 idle", tone: "faint" }]
  const wide = (parts: RowPart[]) => parts.reduce((w, p) => w + (p.icon ? 2 : Bun.stringWidth(p.text!)), 0)
  const machines = (named: boolean) => read.machines.flatMap((m, k): RowPart[] => {
    const says = m.id === "local" && m.cores ? `${m.cores} ${m.cores === 1 ? "core" : "cores"}` : named ? MACHINE_SAYS[m.id] ?? m.id : ""
    return [...(k ? [{ text: says || named ? "  " : " " } as RowPart] : []), { icon: m.id }, ...(says ? [{ text: says, tone: "muted" } as RowPart] : [])]
  })
  const full = [...machines(true), ...use]
  return [gets, ...(wide(full) <= left ? full : [...machines(false), ...use])]
}

export function ComputeGlance({ service, cwd, jobs, listError, width, height, onOpen, boxed, manager }: {
  service: ComputeService; cwd: string; width: number; height: number
  /** The allocation that stands in this directory, where a compute manager is at work (collab/manager.ts): every path at work, those decided last first. */
  manager?: { at: number; deciding: boolean; decisions: Decided[] }
  /** The machines and the last jobs each in a frame of its own, the title of the pane in the edge of the first (kit/section.ts). */
  boxed?: boolean
  /** The project's jobs as the pane last listed them, and what went wrong if they could not be listed. */
  jobs: ComputeJob[]; listError?: string
  onOpen: (page: ComputePage, jobId?: string) => void
}) {
  const c = useTheme()
  const focused = useActive()
  const [resources, setResources] = useState<ComputeResource[]>([])
  const [runtimes, setRuntimes] = useState<ComputeRuntime[]>([])
  const [found, setError] = useState<string>()
  const error = found ?? listError
  const [looked, setLooked] = useState(false)
  const [usage, setUsage] = useState<MachineUsage>()
  useEffect(() => {
    let stopped = false, looking = false, held = ""
    const look = () => {
      if (looking) return
      looking = true
      service.discover(cwd).then(machines => { if (!stopped) { setResources(machines); setError(undefined) } }, e => { if (!stopped) setError(errorText(e)) })
        .finally(() => { looking = false; if (!stopped) setLooked(true) })
    }
    // a machine that is held is paid for while it waits: looked at often, and drawn again only when one changed
    const list = () => {
      try { const now = service.listRuntimes(), key = now.map(r => `${r.id}:${r.status}:${r.deadlineAt}`).join("|"); if (key !== held) { held = key; setRuntimes(now) } }
      catch (e) { setError(errorText(e)) }
    }
    look(); list()
    const slow = setInterval(look, 30_000), fast = setInterval(list, 3000)
    return () => { stopped = true; clearInterval(slow); clearInterval(fast) }
  }, [service, cwd])
  useEffect(() => watchUsage(setUsage), [])
  // rows below what the pane shows: the scroll box says when its place, its content or its size changes
  const scroll = useRef<ScrollBoxRenderable>(null)
  const [more, setMore] = useState(false)
  useEffect(() => {
    const box = scroll.current
    if (!box) return
    const read = () => setMore(box.scrollHeight - box.viewport.height - box.scrollTop > 0)
    const bar = box.verticalScrollBar, sized = [box.content, box.viewport]
    bar.on("change", read); sized.forEach(p => p.on("resize", read)); read()
    return () => { bar.off("change", read); sized.forEach(p => p.off("resize", read)) }
    // A frame put round the pane or taken off it is another scroll box: the one first listened to was gone, and
    // "more below" was never said again (the Laboratory at 160 by 48, where the pane loses its frame).
  }, [boxed])
  useKeys(e => {
    for (const [key, page] of [["1", "Resources"], ["2", "Runtimes"], ["3", "Jobs"], ["return", "Jobs"]] as const) {
      if (plain(e, key)) { e.preventDefault(); onOpen(page); return }
    }
  })

  const inner = Math.max(20, Math.min(width, MAX_WIDTH) - 4), under = inner - 3
  // which path of the allocation the row shows now: the next one every TICK_MS, and from the first again when the
  // manager has decided anew, since those it decided last come first
  const shownOf = manager?.decisions.length ?? 0, decidedAt = manager?.at
  const [tick, setTick] = useState(0)
  useEffect(() => { setTick(0) }, [decidedAt, shownOf])
  useEffect(() => {
    if (shownOf < 2) return
    const timer = setInterval(() => setTick(t => t + 1), TICK_MS)
    return () => clearInterval(timer)
  }, [shownOf])
  // the jobs a path runs or has waiting now, by machine
  const runningOf = (d: Decided) => {
    const by: Record<string, number> = {}
    for (const j of jobs) if (j.sessionId && j.sessionId === d.sessionId && (j.status === "running" || j.status === "queued")) { const m = machineOf(j.runtimeId ?? j.provider); by[m] = (by[m] ?? 0) + 1 }
    return by
  }
  const one = shownOf ? manager!.decisions[tick % shownOf] : undefined, of = shownOf > 1 ? ` ${(tick % shownOf) + 1}/${shownOf}` : ""
  const running = jobs.filter(active).sort((a, b) => (a.startedAt ?? a.createdAt) - (b.startedAt ?? b.createdAt))
  const ended = jobs.filter(job => !active(job)).sort((a, b) => (b.endedAt ?? b.createdAt) - (a.endedAt ?? a.createdAt))
  const press = (act: () => void) => (e: { button: number; preventDefault: () => void }) => { if (e.button === 0) { e.preventDefault(); act() } }

  const memory = usage ? usage.memoryUsed / usage.memoryTotal : 0
  const cpuSays = usage ? Math.round(usage.cpu * 100) + "%" : "", memorySays = usage ? gb(usage.memoryUsed) + " of " + gb(usage.memoryTotal) + " GB" : ""
  // what the two bars add up to, in a word: that is the thing a person wants to know
  const room: { says: string; tone: Tone } = !usage ? { says: "", tone: "faint" }
    : usage.cpu >= 0.85 || memory >= 0.92 ? { says: "nearly full", tone: "error" }
    : usage.cpu >= 0.6 || memory >= 0.82 ? { says: "busy", tone: "warn" } : { says: "has room for more", tone: "good" }

  const line = (resource: ComputeResource, says: ReactNode, working: boolean) => <box key={resource.id} height={1} flexShrink={0} flexDirection="row" gap={1} onMouseDown={press(() => onOpen("Resources"))}>
    <box width={2} height={1} flexShrink={0}><ServiceIcon id={resource.id} /></box>
    <text wrapMode="none" selectable={false} width={NAME} flexShrink={0} fg={c.text} attributes={working ? BOLD : 0}>{fit(serviceName(resource.id, resource.label), NAME)}</text>
    <text wrapMode="none" selectable={false} flexGrow={1} flexShrink={1}>{says}</text>
  </box>
  const jobLine = (job: ComputeJob) => {
    const waiting = job.status === "queued" || job.startedAt === undefined
    const took = waiting ? "waiting to start" : span(Date.now() - job.startedAt!)
    const stops = !waiting && job.deadlineAt ? " · stops at " + limit(job.deadlineAt - job.startedAt!) : ""
    return <box key={job.id} height={1} flexShrink={0} flexDirection="row" gap={1} onMouseDown={press(() => onOpen("Jobs", job.id))}>
      {waiting ? <text fg={c.faint} selectable={false} flexShrink={0}>·</text> : <Spinner />}
      <text wrapMode="none" selectable={false} flexGrow={1} flexShrink={1} fg={c.text}>{fit(job.name, Math.max(6, under - 3 - took.length - stops.length))}</text>
      <text wrapMode="none" selectable={false} flexShrink={0}><span fg={waiting ? c.faint : c.text}>{took}</span><span fg={c.faint}>{stops}</span></text>
    </box>
  }

  // each machine: its line, and when it works, the rows under it
  let used = 2
  const machines = resources.map(resource => {
    const mine = running.filter(job => job.provider === resource.id)
    const local = resource.id === "local"
    // this computer is in use whether or not a job of Rogue Scientist's runs on it, so its bars are always shown
    if (!mine.length && !local) {
      used += 1
      const held = runtimes.find(runtime => runtime.provider === resource.id && (runtime.status === "ready" || runtime.status === "allocating"))
      const state = standing(resource, held, resource.id === "hf" ? (() => { try { return service.hfHeld() } catch { return 0 } })() : 0)
      return line(resource, <span fg={c[state.tone]}>{fit(state.says, inner - NAME - 4)}</span>, false)
    }
    // every job the machine runs has its row: the pane scrolls where they are more than it holds
    const shown = mine, newest = mine.findLast(job => job.status === "running") ?? mine.at(-1)
    const runtime = runtimes.find(item => item.id === newest?.runtimeId)
    const bars: Bar[] = local
      ? usage ? [{ label: "CPU", value: usage.cpu, says: cpuSays }, { label: "Memory", value: memory, says: memorySays, busy: 0.82, full: 0.92 }] : []
      : remoteBars(newest, runtime)
    const spent = !local && newest?.usage?.computeUnits !== undefined
      ? count(newest.usage.computeUnits) + " units used so far" + (resource.balanceUnits === undefined ? "" : " · " + count(resource.balanceUnits) + " left") : ""
    // Kaggle gives nothing while a script runs (it has no network): said as that, not as a reading still to come
    const quiet = !local && !bars.length && !spent ? resource.id === "kaggle" ? "Kaggle reports CPU and memory when the job ends." : "Waiting for its first readings." : ""
    used += 2 + shown.length + bars.length + (spent ? 1 : 0) + (quiet ? 1 : 0)
    const on = !local && runtime?.accelerator && runtime.accelerator.toLowerCase() !== "cpu" ? " on " + runtime.accelerator : ""
    return <box key={resource.id} flexShrink={0}>
      {line(resource, local
        ? <><span fg={mine.length ? c.text : c.faint}>{(mine.length ? "working" : "no job running") + (room.says ? " · " : "")}</span><span fg={c[room.tone]}>{room.says}</span></>
        : <span fg={c.text}>{"working" + on}</span>, mine.length > 0)}
      <box flexShrink={0} paddingLeft={3} marginBottom={1}>
        {shown.map(jobLine)}
        {bars.length ? <Meters bars={bars} width={under} /> : null}
        {spent ? <text wrapMode="none" selectable={false} fg={c.faint}>{spent}</text> : null}
        {quiet ? <text wrapMode="none" selectable={false} fg={c.faint}>{quiet}</text> : null}
      </box>
    </box>
  })

  // a frame has an edge above and below where the pane under its bar kept one row clear
  const showing = !!manager && (manager.deciding || manager.decisions.length > 0)
  const room4jobs = Math.max(0, height - used - (showing ? 3 : 0) - (boxed ? 3 : 2))
  // A failed job says why on a line of its own under its row (the person asked why jobs failed, 2026-12-08: the
  // row said "failed in 0s" and the reason was a click away). So a failed row takes two lines of the room there is.
  const last: ComputeJob[] = [], whys = new Map<string, string>()
  // The same job run again, one after another and ended the same way, is one row that says how many: five rows
  // that read alike said one thing five times and took the room of four other jobs. A failed job stays a row of
  // its own, for each says why it failed.
  const again = new Map<string, ComputeJob[]>()
  // One row at the least: in a pane with no room left under its machines the jobs that ended were left out, and
  // nothing said they were there (the Laboratory at 160 by 48). The pane scrolls, and says "more below".
  for (let lines = 0, i = 0; i < ended.length && last.length < 8 && (lines < room4jobs || !last.length); i++) {
    const job = ended[i]!
    let why: string | undefined
    if (lines + 2 <= room4jobs) try { why = service.whyFailed(job) } catch { /* the row stands without it */ }
    if (why) whys.set(job.id, why)
    lines += why ? 2 : 1
    last.push(job)
    if (job.status === "failed" || why) continue
    const same = [job]
    while (i + 1 < ended.length && ended[i + 1]!.name === job.name && ended[i + 1]!.status === job.status && ended[i + 1]!.provider === job.provider) same.push(ended[++i]!)
    if (same.length > 1) again.set(job.id, same)
  }
  const done = ended.filter(job => job.status === "completed").length, failed = ended.filter(job => job.status === "failed" || job.status === "disconnected").length
  const stopped = ended.length - done - failed
  const tally = [done ? count(done) + " done" : "", failed ? count(failed) + " failed" : "", stopped ? count(stopped) + " stopped" : ""].filter(Boolean).join(" · ")
  // the right of a row is as wide as what the rows shown have to say, and no wider: the job's name keeps the rest
  const CAP = inner >= 62 ? 31 : inner >= 56 ? 22 : 14
  const endedSays = (job: ComputeJob) => {
    const took = span(job.usage?.elapsedMs ?? (job.startedAt === undefined || job.endedAt === undefined ? undefined : job.endedAt - job.startedAt))
    const ok = job.status === "completed", bad = job.status === "failed"
    // how many of this computer's cores the job used, beside how long it took: a job of minutes on one core of many is
    // where the time of a run goes (a live run, 2026-12-07), and the person sees it here without opening anything
    const used = ok && CAP > 14 ? coresOf(job) : undefined
    // said as the CPU bar says it, a share of the whole computer, and the same way for every machine in the list
    // (the person asked for one way, 2026-12-07): one core of fifteen for three minutes reads "7% CPU · 3m 23s"
    const cores = used === undefined ? "" : Math.max(1, Math.round(100 * used / (resources.find(r => r.id === "local")?.cpuCount ?? availableParallelism()))) + "% CPU · "
    // a job that ran on another machine says which, in words beside its icon: where the work went is read in one look
    const where = ok && CAP > 14 && job.provider !== "local" ? ({ kaggle: "Kaggle", colab: "Colab", hf: "Hugging Face" } as Record<string, string>)[job.provider] : undefined
    // and how much of that machine it used, where the machine said
    const there = where ? coresUsed(job) : undefined
    // said as the bar said it while the job ran, a share of that machine: "Kaggle · 50% CPU · 1m 30s"
    const share = where && job.usage?.gpuPercent !== undefined ? Math.round(job.usage.gpuPercent) + "% GPU · " : there?.of ? Math.round(Math.min(100, 100 * there.used / there.of)) + "% CPU · " : ""
    return ok ? (where ? (where + " · " + share + took).length <= CAP ? where + " · " + share + took : share ? share + took : where + " · " + took : cores + took) : bad ? "failed" + (took ? " in " + took : "") : job.status === "disconnected" ? "lost contact" : stoppedSays(job, CAP)
  }
  const tookOf = (job: ComputeJob) => job.usage?.elapsedMs ?? (job.startedAt === undefined || job.endedAt === undefined ? undefined : job.endedAt - job.startedAt)
  /** What a row of several runs says at its right: what they all say, or from the shortest to the longest of them. */
  const rowSays = (job: ComputeJob) => {
    const same = again.get(job.id), says = endedSays(job)
    if (!same || same.every(j => endedSays(j) === says)) return says
    const times = same.flatMap(j => { const t = tookOf(j); return t === undefined ? [] : [t] })
    if (times.length < same.length) return says
    const range = span(Math.min(...times)) + " to " + span(Math.max(...times))
    // what stands before the time ("6% CPU · ") is kept where every run says the same there, and it fits
    const before = (j: ComputeJob) => { const all = endedSays(j), t = span(tookOf(j)); return all.endsWith(t) ? all.slice(0, all.length - t.length) : undefined }
    const lead = before(job)
    return lead !== undefined && same.every(j => before(j) === lead) && (lead + range).length <= CAP ? lead + range : range
  }
  const RIGHT = Math.min(CAP, Math.max(14, ...last.map(job => rowSays(job).length)))
  const endedLine = (job: ComputeJob) => {
    const ok = job.status === "completed", bad = job.status === "failed", says = rowSays(job)
    const why = whys.get(job.id), times = again.get(job.id)?.length ?? 1, many = times > 1 ? "  ×" + count(times) : ""
    return <box key={job.id} flexShrink={0} onMouseDown={press(() => onOpen("Jobs", job.id))}>
      <box height={1} flexShrink={0} flexDirection="row" gap={1}>
        <text wrapMode="none" selectable={false} flexGrow={1} flexShrink={1}>
          <span fg={ok ? c.good : bad ? c.error : c.warn}>{(ok ? "✓" : bad ? "✗" : "!") + " "}</span>
          <span fg={ok ? c.text : c.muted}>{many ? fit(job.name, Math.max(6, inner - 8 - RIGHT - many.length)).trimEnd() : fit(job.name, Math.max(6, inner - 8 - RIGHT))}</span>
          {many ? <span fg={c.muted}>{many}</span> : null}
        </text>
        <box width={2} height={1} flexShrink={0}><ServiceIcon id={job.provider} /></box>
        <text wrapMode="none" selectable={false} flexShrink={0} width={RIGHT} fg={ok ? c.faint : bad ? c.error : c.warn}>{says.padStart(RIGHT)}</text>
      </box>
      {why ? <text wrapMode="none" selectable={false} height={1} flexShrink={0} fg={c.muted}>{"    " + fit(why, inner - 4)}</text> : null}
    </box>
  }

  const W = Math.min(width, MAX_WIDTH)
  // the frame and nothing else: what is inside is what the pane showed under its bar
  const inside = <>
    {/* The allocation, in two rows that stand first, do not scroll and change by themselves: one path at a time,
        on the first row its name and what it needs in a few plain words, with which of how many it is and the mark
        of work while the manager decides; on the second what it gets and how that is used now, the two arrows
        under each other; then the next path. Nothing opens on a click (Santa, 2026-12-18; collab/manager.ts has
        the forms that were "too much" or said too little before it). */}
    {manager && showing ? <box flexShrink={0} marginBottom={1} flexDirection="column">
      <box height={1} flexShrink={0} flexDirection="row">
        <text wrapMode="none" selectable={false} flexShrink={0} fg={c.muted} attributes={BOLD}>Allocation</text>
        <box flexDirection="row" height={1} flexGrow={1} flexShrink={1} flexBasis={0} minWidth={0} overflow="hidden">
          {(one ? intentLine(one, inner - LABEL - 2 - of.length) : []).map((part, k) =>
            part.icon ? <box key={k} width={2} height={1} flexShrink={0}><ServiceIcon id={part.icon} /></box>
            : <text key={k} wrapMode="none" selectable={false} flexShrink={0} fg={part.tone === "text" ? c.text : part.tone === "good" ? c.good : part.tone === "muted" ? c.muted : c.faint}>{part.text}</text>)}
        </box>
        <text wrapMode="none" selectable={false} flexShrink={0} fg={c.faint}>{of}</text>
        <box width={1} flexShrink={0} />
        {manager.deciding ? <Spinner /> : null}
      </box>
      {/* under the first row, its arrow under the first arrow: what the path gets, and how that is used now */}
      <box height={1} flexShrink={0} flexDirection="row" paddingLeft={LABEL} overflow="hidden">
        {(one ? givenLine(one, inner - LABEL - 2 - of.length, runningOf(one)) : []).map((part, k) =>
          part.icon ? <box key={k} width={2} height={1} flexShrink={0}><ServiceIcon id={part.icon} /></box>
          : <text key={k} wrapMode="none" selectable={false} flexShrink={0} fg={part.tone === "text" ? c.text : part.tone === "good" ? c.good : part.tone === "muted" ? c.muted : c.faint}>{part.text}</text>)}
      </box>
    </box> : null}
    <scrollbox ref={scroll} focusable={false} flexGrow={1} flexShrink={1} flexBasis={0} minHeight={0} verticalScrollbarOptions={{ visible: false }}>
    {!resources.length ? <text wrapMode="none" selectable={false} fg={error ? c.error : c.faint}>{fit(error ? "Could not look for machines: " + error : looked ? "No machine was found." : "Looking for machines.", inner)}</text> : machines}
    {resources.length && error ? <text wrapMode="none" selectable={false} fg={c.error}>{fit(error, inner)}</text> : null}
    {last.length ? <box flexShrink={0} marginTop={1}>
      <box height={1} flexShrink={0} flexDirection="row">
        <text wrapMode="none" selectable={false} flexGrow={1} fg={c.muted} attributes={BOLD}>Last jobs</text>
        <text wrapMode="none" selectable={false} fg={c.faint}>{tally}</text>
      </box>
      {last.map(endedLine)}
    </box> : null}
    </scrollbox>
    <box height={1} flexShrink={0} onMouseDown={press(() => onOpen("Resources"))}>
      <text wrapMode="none" selectable={false} fg={c.faint}>{fit((more ? "↓ more below · " : "") + "Enter or a click opens details and controls", inner)}</text>
    </box>
  </>
  if (boxed) return <Section title="Compute" glyph="▦" right={computeHeadline(jobs)} width={W} grow active={focused}>{inside}</Section>
  return <box flexGrow={1} minHeight={0} width={W} paddingLeft={2} paddingRight={2} paddingTop={1} overflow="hidden">{inside}</box>
}
