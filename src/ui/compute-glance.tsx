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
import { BOLD, Spinner } from "./primitives"
import { ServiceIcon, serviceName } from "./service-icon"

export type ComputePage = "Resources" | "Runtimes" | "Jobs"
const NAME = 14, MAX_WIDTH = 78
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

export function ComputeGlance({ service, cwd, jobs, listError, width, height, onOpen, boxed }: {
  service: ComputeService; cwd: string; width: number; height: number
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
  const room4jobs = Math.max(0, height - used - (boxed ? 3 : 2))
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
