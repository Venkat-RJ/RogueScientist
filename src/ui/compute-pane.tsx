import { copyFile, mkdir } from "node:fs/promises"
import { connectAccount } from "./accounts"
import { constants } from "node:fs"
import { basename, dirname, isAbsolute, resolve } from "node:path"
import { uid } from "../core/types"
import { openColabSetup } from "./actions"
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react"
import { decidedNow } from "../collab/manager"
import type { ScrollBoxRenderable } from "@opentui/core"
import { verifiedScores } from "../research/evidence"
import { Feed } from "../board/feed"
import type { ComputeService } from "../compute/service"
import type { ComputeArtifact, ComputeHardware, ComputeJob, ComputeRequest, ComputeResource, ComputeRuntime } from "../compute/types"
import { tildify } from "../store/paths"
import { BoardView } from "./board-pane"
import { ComputeGlance, computeHeadline, computeHeadlines, type ComputePage } from "./compute-glance"
import { plain, useActive, useApp, useKeys, useTheme } from "./context"
import { Section } from "./section"
import type { Board, Panel } from "../core/blocks"
import { Card, cardInner, FramedCards } from "./kit/components"
import { fit } from "./kit/layout"
import { type Tone } from "../core/blocks"
import { span } from "../core/format"
import { BOLD, windowStart } from "./primitives"

const PANELS = ["Resources", "Runtimes", "Jobs"] as const
const DETAILS = ["Metrics", "Logs", "Artifacts", "Command", "Decision"] as const
type Page = typeof PANELS[number]
type Detail = typeof DETAILS[number]
type Choice = { id: string; label: string; state?: string }
const errorText = (error: unknown) => error instanceof Error ? error.message : String(error)
const statusLabel = (status: string) => status[0]!.toUpperCase() + status.slice(1)
const providerName = (provider: string) => provider === "local" ? "Local" : provider === "colab" ? "Colab" : provider === "kaggle" ? "Kaggle" : provider === "hf" ? "Hugging Face" : provider
const blocked = (status: string) => ["failed", "unavailable", "disconnected"].includes(status)
const toneOf = (status: string): Tone => blocked(status) ? "error" : ["completed", "ready", "available", "released"].includes(status) ? "good" : ["cancelled", "connect"].includes(status) ? "warn" : "agent"
const activeJob = (job: ComputeJob) => job.status === "queued" || job.status === "running"
const units = (value: number | undefined) => value === undefined ? "Unavailable" : value.toLocaleString("en-US", { maximumFractionDigits: 3 }) + " CU"
const size = (bytes: number) => {
  if (bytes < 1024) return bytes + " B"
  for (const [amount, unit] of [[2 ** 30, "GiB"], [2 ** 20, "MiB"], [2 ** 10, "KiB"]] as const) {
    if (bytes >= amount) return (bytes / amount).toFixed(1) + " " + unit
  }
  return bytes + " B"
}

function hardware(value: ComputeHardware) {
  return [
    value.cpuCount === undefined ? "" : value.cpuCount + " CPU threads",
    value.memoryBytes === undefined ? "" : size(value.memoryBytes) + " RAM",
    value.gpuName ? value.gpuName + (value.gpuMemoryBytes === undefined ? "" : " · " + size(value.gpuMemoryBytes) + " GPU memory") : "",
    value.freeBytes === undefined ? value.storageBytes === undefined ? "" : size(value.storageBytes) + " storage" :
      size(value.freeBytes) + (value.storageBytes === undefined ? " free" : " free of " + size(value.storageBytes)),
  ].filter(Boolean)
}

function readings(job: ComputeJob) {
  const usage = job.usage ?? {}
  return [
    span(usage.elapsedMs ?? (job.startedAt === undefined ? undefined : (job.endedAt ?? Date.now()) - job.startedAt)),
    usage.estimatedUsd === undefined ? "" : "Est. $" + usage.estimatedUsd.toFixed(6),
    usage.cpuPercent === undefined ? "" : usage.cpuPercent.toFixed(1) + "% CPU",
    usage.memoryBytes === undefined ? "" : size(usage.memoryBytes) + " RAM",
    usage.gpuPercent === undefined ? "" : usage.gpuPercent.toFixed(1) + "% GPU",
    usage.gpuMemoryBytes === undefined ? "" : size(usage.gpuMemoryBytes) + " GPU memory",
    usage.computeUnits === undefined ? "" : units(usage.computeUnits),
  ].filter(Boolean)
}

function parseRequest(text: string, runtimeId: string, project: string): ComputeRequest {
  const result: unknown = JSON.parse(text)
  if (!result || typeof result !== "object" || Array.isArray(result)) throw new Error("Enter a JSON object for the job.")
  const fields = result as Record<string, unknown>
  const extra = Object.keys(fields).find(field => !["argv", "name", "inputs", "outputs", "maxMinutes"].includes(field))
  if (extra) throw new Error(`Unknown compute job field "${extra}".`)
  const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every(item => typeof item === "string")
  const { argv, name, inputs, outputs, maxMinutes } = fields
  if (!strings(argv) || !argv.length || !argv[0]) throw new Error("Set argv to a JSON array of command arguments.")
  if (name !== undefined && typeof name !== "string") throw new Error("Set name to a string.")
  if (inputs !== undefined && !strings(inputs)) throw new Error("Set inputs to an array of project-relative paths.")
  if (outputs !== undefined && !strings(outputs)) throw new Error("Set outputs to an array of run-relative paths.")
  if (maxMinutes !== undefined && (typeof maxMinutes !== "number" || !Number.isFinite(maxMinutes) || maxMinutes <= 0)) throw new Error("Set maxMinutes to a positive number.")
  return { project, runtimeId, argv, name, inputs, outputs, maxMinutes }
}

function Control({ children, onPress, active }: { children: ReactNode; onPress: () => void; active?: boolean }) {
  const c = useTheme()
  return <box height={1} flexShrink={0} paddingX={1} backgroundColor={active ? c.raised : undefined}
    onMouseDown={e => { if (e.button === 0) { e.preventDefault(); onPress() } }}>
    <text fg={active ? c.text : c.accent} attributes={active ? BOLD : 0} wrapMode="none" selectable={false}>{children}</text>
  </box>
}

function Choices({ rows, selected, width, height, onSelect }: { rows: Choice[]; selected?: string; width: number; height: number; onSelect: (id: string) => void }) {
  const c = useTheme()
  const start = windowStart(rows.findIndex(row => row.id === selected), height, rows.length)
  return <box flexShrink={0}>
    {rows.slice(start, start + height).map(row => {
      const highlighted = selected === row.id
      return <box key={row.id} height={1} flexShrink={0} backgroundColor={highlighted ? c.raised : undefined}
        onMouseDown={e => { if (e.button === 0) { e.preventDefault(); onSelect(row.id) } }}>
        <text fg={highlighted ? c.text : c.muted} wrapMode="none" selectable={false}>
          {fit((highlighted ? "▸ " : "  ") + row.label, width - (row.state ? Bun.stringWidth(row.state) + 2 : 0))}
          {row.state ? <span fg={c[toneOf(row.state.toLowerCase())]}>{"  " + row.state}</span> : null}
        </text>
      </box>
    })}
    {rows.length > height ? <text fg={c.faint} wrapMode="none">{start + 1}–{Math.min(rows.length, start + height)} of {rows.length} · ↑↓</text> : null}
  </box>
}

function LiveMetrics({ path, width, height }: { path: string; width: number; height: number }) {
  const c = useTheme()
  const source = basename(path)
  const feed = useMemo(() => new Feed(dirname(path)), [path])
  const [, redraw] = useState(0)
  useEffect(() => {
    let stopped = false, reading = false
    const read = async () => {
      if (reading) return
      reading = true
      try {
        if (await feed.refresh([source]) && !stopped) redraw(n => n + 1)
      } finally { reading = false }
    }
    void read()
    const timer = setInterval(read, 1200)
    return () => { stopped = true; clearInterval(timer) }
  }, [feed, source])
  const data = feed.data(source)
  const table = data.runs[0]?.table
  if (!table?.rows.length) return <text fg={data.error ? c.error : c.muted} wrapMode="word">{data.error ?? "Waiting for training metrics."}</text>
  const keys = table.columns.filter(column => table.rows.some(row => typeof row[column] === "number" && Number.isFinite(row[column])))
  const x = ["step", "epoch", "iteration"].find(column => keys.includes(column))
  const y = keys.filter(column => column !== x && !["n", "row", "timestamp", "step", "epoch", "iteration"].includes(column))
  if (!y.length) return <text fg={c.muted}>Waiting for numeric metrics.</text>
  const rank = (column: string) => /^(score|.*acc(uracy)?|f1)$/.test(column) ? 0 : column.includes("loss") ? 1 : 2
  const shown = y.sort((a, b) => rank(a) - rank(b)).slice(0, 4)
  const latest = shown.flatMap(column => {
    const value = table.stats?.get(column)?.last ?? table.rows.at(-1)?.[column]
    return typeof value === "number" && Number.isFinite(value) ? [column.replaceAll("_", " ") + " " + Number(value.toPrecision(5))] : []
  })
  const panels: Panel[] = shown.map(metric => ({ type: "plot", title: metric.replaceAll("_", " "), source, x, y: [metric] }))
  const board: Board = { type: "board", panels }
  return <>
    {latest.length ? <text fg={c.text} wrapMode="word">{latest.join(" · ")}</text> : null}
    <BoardView board={board} data={() => data} width={width} height={height} now={Date.now()} />
  </>
}

function JobDetails({ service, job, detail, width, height, onExport }: {
  service: ComputeService; job: ComputeJob; detail: Detail; width: number; height: number; onExport: (file: ComputeArtifact) => void
}) {
  const c = useTheme()
  if (detail === "Decision" && job.decision) {
    const { lead, helpers, machine, modelReason, machineReason, baseline, direction } = job.decision
    const outcome = job.outcome
    const verified = verifiedScores(service, job).verifiedComparison
    return <box flexShrink={0}>
      <text fg={c.text} wrapMode="word">Lead {lead.model ?? lead.provider} · {helpers.length ? "Helpers " + helpers.map(h => h.model ?? h.provider).join(", ") : "Worked alone"}</text>
      <text fg={c.muted} wrapMode="word">{modelReason}</text>
      <text fg={c.text} wrapMode="word">{machine.label} · {job.runtimeId}</text>
      <text fg={c.muted} wrapMode="word">{machineReason}</text>
      <text fg={c.text} wrapMode="word">Baseline {baseline.score} · {baseline.job} · {direction === "min" ? "lower" : "higher"} is better</text>
      <text fg={c.text} wrapMode="word">{!outcome ? "Awaiting result" : outcome.status === "unscored" ? "Unscored · " + outcome.reason : `${outcome.status} · local score ${outcome.score} · improvement ${outcome.improvement}`}</text>
      {verified ? <text fg={c.text} wrapMode="word">Independent check · {verified.status} · {verified.baselineScore} → {verified.score} · improvement {verified.improvement}</text> : null}
    </box>
  }
  if (detail === "Decision" || detail === "Metrics") return <LiveMetrics key={job.metricsPath} path={job.metricsPath} width={width} height={height} />
  if (detail === "Command") return <box flexShrink={0}>
    <text fg={c.text} wrapMode="word">{JSON.stringify(job.argv)}</text>
    {job.hf ? <text fg={c.muted} wrapMode="word">{job.hf.namespace} · {job.hf.flavor} · {job.hf.image}</text> : null}
    {job.inputs.length ? <text fg={c.muted} wrapMode="word">Inputs {job.inputs.join(" · ")}</text> : null}
    {job.outputs.length ? <text fg={c.muted} wrapMode="word">Declared outputs {job.outputs.join(" · ")}</text> : null}
  </box>
  try {
    if (detail === "Logs") {
      const text = Bun.stripANSI(service.logs(job.id)).replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, "").trimEnd()
      const lines = text.split("\n").slice(-160)
      if (!text) return <text fg={c.muted}>Waiting for logs.</text>
      return <box flexShrink={0}>
        <text fg={c.muted} wrapMode="word">Latest {lines.length} {lines.length === 1 ? "line" : "lines"} · {tildify(job.logPath)}</text>
        {lines.map((line, i) => <text key={i} fg={c.text} wrapMode="word">{line || " "}</text>)}
      </box>
    }
    const artifacts = service.artifacts(job.id)
    if (!artifacts.length) return <text fg={c.muted}>{job.outputs.length ? "Waiting for declared artifacts." : "This job has no declared outputs."}</text>
    return <box flexShrink={0}>
      <text fg={c.muted} wrapMode="word">Saved in {tildify(job.outputDir)}. Click an artifact to copy it.</text>
      {artifacts.map(file => <Control key={file.path} onPress={() => onExport(file)}>{fit(file.path + " · " + size(file.size), width - 2)}</Control>)}
    </box>
  } catch (error) { return <text fg={c.error} wrapMode="word">{errorText(error)}</text> }
}

/**
 * Compute opens on the glance: where work can run, what runs now and how the last jobs ended. The pages with every
 * control (allocate, run, stop, logs, artifacts) are one key or click behind it, and 0 leads back.
 */
export function ComputePane({ cwd, width, height, boxed }: { cwd: string; width: number; height: number; boxed?: boolean }) {
  const app = useApp(), { compute, lab } = app
  const c = useTheme()
  const focused = useActive()
  const [open, setOpen] = useState<{ page: ComputePage; jobId?: string }>()
  // The jobs of the project are listed here once, for the glance and for the bar of the pane, which says whether
  // anything runs whichever view is open under it. Listing reads every job's record from disk, so the list is
  // handed on, and it is handed on again only when a job changed or one is running (its time counts up).
  const [jobs, setJobs] = useState<ComputeJob[]>([])
  const [listError, setListError] = useState<string>()
  const listed = useRef("")
  useEffect(() => {
    if (!compute) return
    // where no record of a job was written since the last look and none was running then, the list is the one held
    let seen: { mark: number; runs: boolean } | undefined
    const look = () => {
      let now: ComputeJob[]
      try {
        // with no mark to go by, the list is read as it always was
        let mark: number | undefined
        try { mark = compute.jobsVersion() } catch { mark = undefined }
        if (mark !== undefined && seen && seen.mark === mark && !seen.runs) { setListError(undefined); return }
        now = compute.listJobs(cwd)
        seen = mark === undefined ? undefined : { mark, runs: now.some(activeJob) }
      } catch (error) { seen = undefined; setListError(errorText(error)); return }
      setListError(undefined)
      const key = now.map(job => `${job.id}:${job.status}:${job.endedAt ?? ""}`).join("|")
      if (key !== listed.current || now.some(activeJob)) { listed.current = key; setJobs(now) }
      const says = computeHeadline(now)
      if (says !== computeHeadlines.get(cwd)) { computeHeadlines.set(cwd, says); lab?.bus.emit("compute") }
    }
    listed.current = ""
    look()
    const timer = setInterval(look, 1200)
    return () => clearInterval(timer)
  }, [compute, cwd, lab])
  // what the compute manager of this directory last decided, read again when a conversation changes or shares/asks shift (including expiry)
  const sessionsAt = useSyncExternalStore(fn => lab?.bus.subscribe("sessions", fn) ?? (() => {}), () => lab?.bus.version("sessions") ?? 0)
  const [shareAt, setShareAt] = useState(0)
  const managed = useMemo(() => { try { return lab ? decidedNow(lab, cwd) : undefined } catch { return undefined } }, [lab, cwd, sessionsAt, shareAt])
  const managedSig = useRef("")
  managedSig.current = managed ? JSON.stringify(managed) : ""
  useEffect(() => {
    if (!lab) return
    const timer = setInterval(() => {
      try {
        const next = decidedNow(lab, cwd)
        const sig = next ? JSON.stringify(next) : ""
        if (sig !== managedSig.current) { managedSig.current = sig; setShareAt(n => n + 1) }
      } catch { /* read again on the next look */ }
    }, 1500)
    return () => clearInterval(timer)
  }, [lab, cwd])
  if (!compute) return <box padding={1}><text fg={c.muted}>Compute is unavailable.</text></box>
  if (!open) return <ComputeGlance key={cwd} service={compute} cwd={cwd} jobs={jobs} listError={listError} width={width} height={height} boxed={boxed} onOpen={(page, jobId) => setOpen({ page, jobId })}
    manager={managed} />
  // the pages of the pane in one frame, which carries the title the bar of the pane would have carried
  if (boxed) return <Section title="Compute" glyph="▦" right={computeHeadline(jobs)} width={width} grow active={focused} pad={0}>
    {/* a card that is a frame is one column wider than it is told (FramedCards): the page is told one less, so the card ends before the edge of the pane */}
    <FramedCards.Provider value={true}><ComputeWorkspace key={cwd} service={compute} cwd={cwd} width={width - 3} height={height - 2} first={open.page} firstJob={open.jobId} onBack={() => setOpen(undefined)} /></FramedCards.Provider>
  </Section>
  return <ComputeWorkspace key={cwd} service={compute} cwd={cwd} width={width} height={height} first={open.page} firstJob={open.jobId} onBack={() => setOpen(undefined)} />
}

function ComputeWorkspace({ service, cwd, width, height, first, firstJob, onBack }: {
  service: ComputeService; cwd: string; width: number; height: number
  /** The page and the job to open on, when the person came from the glance by a click on one. */
  first?: Page; firstJob?: string; onBack?: () => void
}) {
  const app = useApp(), c = useTheme(), active = useActive()
  const scroll = useRef<ScrollBoxRenderable>(null)
  const operation = useRef(false)
  const [page, setPage] = useState<Page>(first ?? "Resources")
  const [selectedDetail, setDetail] = useState<Detail>("Metrics")
  const [allProjects, setAllProjects] = useState(false)
  const [accelId, setAccelId] = useState<string>()
  const [runtimeId, setRuntimeId] = useState<string>()
  const [jobId, setJobId] = useState<string | undefined>(firstJob)
  const [resources, setResources] = useState<ComputeResource[]>([])
  const [runtimes, setRuntimes] = useState<ComputeRuntime[]>([])
  const [jobs, setJobs] = useState<ComputeJob[]>([])
  const [discovering, setDiscovering] = useState(false)
  const [discoveryError, setDiscoveryError] = useState<string>()
  const [listError, setListError] = useState<string>()
  const [pending, setPending] = useState<string>()
  const discover = useRef<Promise<void> | undefined>(undefined)
  const refreshResources = useCallback(() => {
    if (discover.current) return
    setDiscovering(true)
    setDiscoveryError(undefined)
    discover.current = service.discover(cwd).then(setResources, error => setDiscoveryError(errorText(error))).finally(() => {
      setDiscovering(false)
      discover.current = undefined
    })
  }, [service, cwd])
  const refreshLists = useCallback(() => {
    try {
      setRuntimes(service.listRuntimes())
      setJobs(service.listJobs(allProjects ? undefined : cwd))
      setListError(undefined)
    } catch (error) { setListError(errorText(error)) }
  }, [service, cwd, allProjects])
  useEffect(() => {
    refreshResources()
    const timer = setInterval(refreshResources, 30_000)
    return () => clearInterval(timer)
  }, [refreshResources])
  useEffect(() => {
    refreshLists()
    const timer = setInterval(refreshLists, 1200)
    return () => clearInterval(timer)
  }, [refreshLists])

  const colab = resources.find(resource => resource.id === "colab")
  const accelerators = colab?.accelerators ?? []
  const accelerator = accelerators.find(option => option.id === accelId) ?? accelerators.find(option => option.eligible !== false) ?? accelerators[0]
  const runtime = runtimes.find(item => item.id === runtimeId) ?? runtimes.find(item => item.status === "ready") ?? runtimes[0]
  const local = resources.find(resource => resource.id === "local")
  const job = jobs.find(item => item.id === jobId) ?? jobs[0]
  const detail = selectedDetail === "Decision" && !job?.decision ? "Metrics" : selectedDetail
  const remote = runtime?.provider !== "local"
  const allocatable = colab?.status === "available" && accelerator && accelerator.eligible !== false
  const releasable = runtime && remote && !["released", "releasing", "failed"].includes(runtime.status)
  const recoverId = page === "Jobs" && job && (job.status === "disconnected" || job.status === "failed" && job.recoverable)
    ? job.id : page === "Runtimes" && runtime?.status === "disconnected" ? runtime.id : undefined
  const inner = Math.max(12, width - 2)
  const listHeight = Math.min(6, Math.max(3, Math.floor((height - 5) / 4)))

  const go = (next: Page) => { setPage(next); scroll.current?.scrollTo(0) }
  const show = (next: Detail) => { setDetail(next); scroll.current?.scrollTo(0) }
  const run = (label: string, task: () => Promise<void>) => {
    if (operation.current) return
    operation.current = true
    setPending(label)
    void task().catch(error => app.toast(errorText(error), "error")).finally(() => {
      operation.current = false
      setPending(undefined)
      refreshLists()
    })
  }
  const connect = () => openColabSetup(app)
  const hfAction = (action: "hardware" | "connect") => {
    const launcher = resolve(import.meta.dir, "../../bin/roguescientist")
    app.did(app.workspace.openReadable({ type:"terminal", termId:uid("term"), argv:[launcher,"research","hf",action] }, {w:60,h:14}))
  }
  // The credit is what Hugging Face reports for the account (compute/hf.ts), less what the jobs running there can still cost.
  const dollars = (n: number) => "$" + (n > 0 && n < 0.01 ? n.toFixed(4) : n.toFixed(2))
  const hfCreditLine = (resource: ComputeResource) => {
    if (resource.creditUsd === undefined) return "Credit: Hugging Face did not report it just now. An agent starts no job here until it does."
    let held = 0
    try { held = service.hfHeld() } catch { /* a line of the card, never a reason for it not to be drawn */ }
    const ends = (resource.credits ?? []).filter(one => one.usd > 0 && one.expiresAt).sort((a, b) => a.expiresAt! - b.expiresAt!)
      .map(one => `${dollars(one.usd)} until ${new Date(one.expiresAt!).toISOString().slice(0, 10)}`).join(", ")
    return `Credit: ${dollars(resource.creditUsd)} on the account${held ? ` · running jobs can still cost ${dollars(held)}` : ""}${ends ? ` · ${ends}` : ""}`
  }
  const submitHf = () => {
    if (operation.current) return
    app.prompt({title:"Hugging Face container job", initial:JSON.stringify({
      image:"python:3.12-slim", flavor:"cpu-basic", maxMinutes:2, argv:["python","-c","print(sum(range(101)))"],
    }), onSubmit: value => {
      let request: ComputeRequest, flavor: string, image: string
      try {
        const {flavor: hardware, image: container, ...fields} = JSON.parse(value)
        if (typeof hardware !== "string" || !hardware.trim() || typeof container !== "string" || !container.trim()) return "Set a hardware flavor and container image."
        flavor = hardware.trim()
        image = container.trim()
        request = parseRequest(JSON.stringify(fields), "hf", cwd)
        if (!request.maxMinutes || !Number.isSafeInteger(request.maxMinutes)) return "Set maxMinutes to a positive whole number."
      } catch (error) { return errorText(error) }
      run("Checking Hugging Face price", async () => {
        const approval = await service.quoteHf(flavor, image)
        const rate = approval.microUsdPerMinute / 1_000_000
        const estimate = (rate * request.maxMinutes!).toFixed(6)
        app.confirm({title:"Start paid Hugging Face job?", danger:true, confirm:"Start paid job", cancel:"Go back",
          body:[approval.namespace + " · " + flavor + " · $" + rate.toFixed(6) + "/min",
            request.maxMinutes + " min time limit · estimated compute $" + estimate + " for the full duration",
            image, JSON.stringify(request.argv),
            // files go through a private repository of the account, and the container needs the token to reach it
            ...(request.inputs?.length || request.outputs?.length ? ["This job has files: the container receives your Hub token as a secret to fetch and return them. The command itself is started without it."] : [])].join("\n"),
          onConfirm: () => run("Submitting Hugging Face job", async () => {
            const job = await service.submitApprovedHf(request, approval)
            setJobId(job.id)
            show("Logs")
            go("Jobs")
          })})
      })
    }})
  }
  const allocate = () => {
    if (!allocatable || !accelerator || operation.current) return
    app.prompt({ title: "Maximum runtime in minutes", initial: "15", onSubmit: value => {
      const minutes = Number(value)
      if (!Number.isSafeInteger(minutes) || minutes <= 0) return "Enter a positive whole number of minutes."
      const rate = colab.unitsPerHour === undefined ? "" : " Reported rate " + units(colab.unitsPerHour) + "/hour."
      app.confirm({
        title: "Allocate Colab " + accelerator.label + "?",
        body: "Approve a " + minutes + " min lease using existing Colab units. Balance " + units(colab.balanceUnits) + "." + rate +
          " Rogue Scientist requests release at the deadline. The Mac needs a connection to confirm it. Colab offers no hard compute-unit or dollar cap here.",
        confirm: "Allocate runtime",
        cancel: "Go back",
        onConfirm: () => run("Allocating runtime", async () => {
          const result = await service.allocate(accelerator.id, minutes)
          setRuntimeId(result.id)
          go("Runtimes")
          refreshResources()
        }),
      })
    } })
  }
  const release = () => {
    if (!releasable || operation.current) return
    app.confirm({ title: "Release " + runtime.accelerator + " runtime?", body: "The runtime is released only after Colab confirms it. Any files still on the runtime may be lost.",
      confirm: "Release runtime", danger: true, onConfirm: () => run("Releasing runtime", async () => {
        await service.release(runtime.id)
        refreshResources()
      }) })
  }
  const submit = (target: string, targetName: string) => {
    if (operation.current) return
    app.prompt({ title: "Run on " + targetName, placeholder: JSON.stringify({ argv: ["python3", "train.py"], inputs: ["train.py"], outputs: ["model.pt"] }),
      onSubmit: value => {
        let spec: ComputeRequest
        try { spec = parseRequest(value, target, cwd) } catch (error) { return errorText(error) }
        run("Submitting job", async () => {
          const result = await service.submit(spec)
          setJobId(result.id)
          show("Metrics")
          go("Jobs")
        })
      } })
  }
  const stop = () => {
    if (!job || !activeJob(job) || operation.current) return
    app.confirm({ title: "Stop " + job.name + "?", body: "This requests cancellation of the compute job. A Colab runtime can be released separately.", confirm: "Stop job", danger: true,
      onConfirm: () => run("Stopping job", async () => { await service.stop(job.id, "person") }) })
  }
  const recover = () => {
    if (!recoverId) return
    run("Recovering connection", async () => { await service.recover(recoverId) })
  }
  const exportArtifact = (artifact: ComputeArtifact) => app.prompt({
    title: "Copy " + basename(artifact.path),
    initial: tildify(resolve(cwd, artifact.path)),
    onSubmit: value => {
      const expanded = value.startsWith("~/") && process.env.HOME ? resolve(process.env.HOME, value.slice(2)) : value
      const target = isAbsolute(expanded) ? expanded : resolve(cwd, expanded)
      run("Copying artifact", async () => {
        await mkdir(dirname(target), { recursive: true })
        await copyFile(artifact.absolutePath, target, constants.COPYFILE_EXCL)
        app.toast("Copied to " + tildify(target), "good")
      })
    },
  })
  const chooseArtifact = () => {
    if (!job) return
    try {
      const files = service.artifacts(job.id)
      if (!files.length) { app.toast("This job has no artifacts available to copy."); return }
      if (files.length === 1) { exportArtifact(files[0]!); return }
      app.prompt({ title: "Artifact path to copy", initial: files[0]!.path, onSubmit: value => {
        const file = files.find(item => item.path === value)
        if (!file) return "Enter a path shown under Artifacts."
        exportArtifact(file)
      } })
    } catch (error) { app.toast(errorText(error), "error") }
  }

  const canSubmit = page === "Resources" ? local?.status === "available" : page === "Runtimes" && runtime?.status === "ready"
  const newJob = () => {
    if (page === "Resources") submit("local", "this Mac")
    else if (runtime?.status === "ready") submit(runtime.id, providerName(runtime.provider) + " " + runtime.accelerator)
  }
  const choices: Choice[] = page === "Jobs" ? jobs.map(item => ({
    id: item.id, label: item.name + " · " + providerName(item.provider) + (allProjects ? " · " + basename(item.project) : ""), state: statusLabel(item.status),
  })) : page === "Runtimes" ? runtimes.map(item => ({
    id: item.id, label: providerName(item.provider) + " · " + item.accelerator, state: statusLabel(item.status),
  })) : accelerators.map(option => ({ id: option.id, label: option.label, state: option.eligible === false ? "Unavailable" : undefined }))
  const selection = page === "Jobs" ? job?.id : page === "Runtimes" ? runtime?.id : accelerator?.id
  const select = page === "Jobs" ? setJobId : page === "Runtimes" ? setRuntimeId : setAccelId
  useKeys(e => {
    const onKey = (key: string, act: () => void) => {
      if (!plain(e, key)) return false
      e.preventDefault()
      act()
      return true
    }
    if (onBack && onKey("0", onBack)) return
    for (const [i, panel] of PANELS.entries()) if (onKey(String(i + 1), () => go(panel))) return
    if (onKey("r", () => { refreshLists(); refreshResources() })) return
    if (onKey("pageup", () => scroll.current?.scrollBy(-0.8, "viewport")) || onKey("pagedown", () => scroll.current?.scrollBy(0.8, "viewport"))) return
    for (const [key, offset] of [["up", -1], ["down", 1]] as const) if (choices.length && onKey(key, () => {
      const index = choices.findIndex(row => row.id === selection)
      const choice = choices[Math.max(0, Math.min(choices.length - 1, index + offset))]
      if (choice) select(choice.id)
    })) return
    if (canSubmit && onKey("n", newJob)) return
    if (recoverId && onKey("k", recover)) return
    if (page === "Resources") {
      const hf = resources.find(resource => resource.id === "hf")
      if (hf && hf.status !== "unavailable" && onKey("h", hf.status === "available" ? submitHf : () => hfAction("connect"))) return
      if (colab?.status !== "available" && onKey("c", connect)) return
      if (allocatable && onKey("a", allocate)) return
    }
    if (page === "Runtimes" && releasable && onKey("d", release)) return
    if (page === "Jobs") {
      if (job && activeJob(job) && onKey("s", stop)) return
      if (onKey("p", () => setAllProjects(value => !value))) return
      if (job && detail === "Artifacts" && onKey("e", chooseArtifact)) return
      for (const tab of DETAILS) if ((tab !== "Decision" || job?.decision) && onKey(tab[0]!.toLowerCase(), () => show(tab))) return
    }
  })

  return <box flexGrow={1} minHeight={0} paddingX={1}>
    <box height={1} flexShrink={0} flexDirection="row" backgroundColor={c.panel}>
      {onBack ? <Control onPress={onBack}>0 Overview</Control> : null}
      {PANELS.map((tab, i) => <Control key={tab} active={tab === page} onPress={() => go(tab)}>{i + 1} {tab}</Control>)}
      <box flexGrow={1} />
      {width >= 48 ? <Control onPress={() => { refreshLists(); refreshResources() }}>R Refresh</Control> : null}
    </box>
    <scrollbox ref={scroll} focused={active} flexGrow={1} minHeight={0} verticalScrollbarOptions={{ visible: false }}>
      {pending ? <text fg={c.agent}>{pending}…</text> : null}
      {listError ? <text fg={c.error} wrapMode="word">{listError}</text> : null}
      {page === "Resources" ? <>
        {discovering && !resources.length ? <text fg={c.muted}>Discovering compute resources…</text> : null}
        {discoveryError ? <text fg={c.error} wrapMode="word">{discoveryError}</text> : null}
        {resources.map(resource => {
          const isColab = resource.id === "colab"
          return <Card key={resource.id} width={inner} kind={toneOf(resource.status)} title={resource.label} right={statusLabel(resource.status)} glyph={isColab ? "◈" : "▪"}>
            {resource.message ? <text fg={c[toneOf(resource.status)]} wrapMode="word">{resource.message}</text> : null}
            {hardware(resource).length ? <text fg={c.text} wrapMode="word">{hardware(resource).join(" · ")}</text> : null}
            {resource.id === "kaggle" && resource.status === "available" ? <Control onPress={() => submit("kaggle", "private Kaggle CPU notebook")}>Run on Kaggle CPU</Control> : null}
            {resource.id === "kaggle" && resource.status === "connect" ? <Control onPress={() => connectAccount(app, "kaggle")}>Connect Kaggle</Control> : null}
            {resource.id === "hf" && resource.status !== "unavailable" ? <>
              {resource.status === "available" && resource.billingMode === "prepaid" ? <text fg={c.muted} wrapMode="word">{hfCreditLine(resource)}</text> : null}
              <Control onPress={() => hfAction("hardware")}>Hardware and prices</Control>
              {resource.status === "available" ? <Control onPress={submitHf}>H Run on Hugging Face</Control> :
                <Control onPress={() => hfAction("connect")}>H Connect Hugging Face</Control>}
            </> : null}
            {isColab ? <>
              <text fg={c.muted} wrapMode="word">Balance {units(resource.balanceUnits)}{resource.unitsPerHour === undefined ? "" : " · " + units(resource.unitsPerHour) + "/hour"}</text>
              {choices.length ? <Choices rows={choices} selected={selection} width={cardInner(inner)} height={listHeight} onSelect={select} /> : null}
              {resource.status === "available" && !choices.length ? <text fg={c.muted}>No Colab accelerators listed.</text> : null}
            </> : null}
          </Card>
        })}
      </> : null}
      {page === "Runtimes" ? <>
        {choices.length ? <Choices rows={choices} selected={selection} width={inner} height={listHeight} onSelect={select} /> :
          <text fg={c.muted}>No runtime leases. Allocate one from Resources.</text>}
        {runtime ? <Card width={inner} kind={toneOf(runtime.status)} title={runtime.accelerator} right={statusLabel(runtime.status)}>
          <text fg={c.muted} wrapMode="word">{runtime.id}</text>
          {hardware(runtime).length ? <text fg={c.text} wrapMode="word">{hardware(runtime).join(" · ")}</text> : null}
          {remote && runtime.deadlineAt ? <text fg={c.muted} wrapMode="word">Approved until {new Date(runtime.deadlineAt).toLocaleString()}</text> : null}
          {runtime.error ? <text fg={c.error} wrapMode="word">{runtime.error}</text> : null}
        </Card> : null}
      </> : null}
      {page === "Jobs" ? <>
        <text fg={c.muted} wrapMode="word">{allProjects ? "All projects" : tildify(cwd)}</text>
        {choices.length ? <Choices rows={choices} selected={selection} width={inner} height={listHeight} onSelect={select} /> :
          <text fg={c.muted}>No jobs here. Choose a target from Resources or Runtimes.</text>}
        {job ? <>
          <Card width={inner} kind={toneOf(job.status)} title={job.name} right={statusLabel(job.status)}>
            <text fg={c.muted} wrapMode="word">{job.id} · {job.runtimeId}{job.exitCode === undefined ? "" : " · exit " + job.exitCode}</text>
            {job.error ? <text fg={c.error} wrapMode="word">{job.error}</text> : null}
            {readings(job).length ? <text fg={c.text} wrapMode="word">{readings(job).join(" · ")}</text> : null}
            {job.provider === "colab" && job.usage?.computeUnits === undefined ? <text fg={c.muted} wrapMode="word">Colab has reported no job-level compute units.</text> : null}
          </Card>
          <box height={1} flexShrink={0} marginTop={1} flexDirection="row">
            {DETAILS.filter(tab => tab !== "Decision" || job.decision).map(tab => <Control key={tab} active={tab === detail} onPress={() => show(tab)}>{tab[0]} {tab}</Control>)}
            {detail === "Artifacts" && width >= 62 ? <Control onPress={chooseArtifact}>E Copy</Control> : null}
          </box>
          <JobDetails service={service} job={job} detail={detail} width={inner} height={Math.max(9, height - 12)} onExport={exportArtifact} />
        </> : null}
      </> : null}
    </scrollbox>
    <box flexDirection="row" flexShrink={0} flexWrap="wrap" backgroundColor={c.panel}>
      {page === "Resources" && colab?.status !== "available" ? <Control onPress={connect}>C Connect Colab</Control> : null}
      {page === "Resources" && allocatable ? <Control onPress={allocate}>A Allocate</Control> : null}
      {canSubmit ? <Control onPress={newJob}>N {page === "Resources" ? "Run locally" : "Run job"}</Control> : null}
      {page === "Runtimes" && releasable ? <Control onPress={release}>D Release</Control> : null}
      {page === "Jobs" && job && activeJob(job) ? <Control onPress={stop}>S Stop job</Control> : null}
      {page === "Jobs" ? <Control onPress={() => setAllProjects(value => !value)}>P {allProjects ? "This project" : "All projects"}</Control> : null}
      {recoverId ? <Control onPress={recover}>K Recover</Control> : null}
    </box>
  </box>
}
