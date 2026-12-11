import { useEffect, useRef, useState } from "react"
import { join } from "node:path"
import { uid } from "../core/types"
import { useActive, useApp, useTheme, useKeys } from "./context"
import { Section } from "./section"
import { tildify } from "../store/paths"
import { BOLD } from "./primitives"
import { openCompute, researchOpens } from "./actions"

import { experiments } from "../research/evidence"
import { releases, requestRow } from "../research/release-state"
import { prepareRelease, sendApproved, dispatchFromWorkspace, withdrawRelease, refreshScores } from "../research/releases"

const launcher = join(import.meta.dir, "../../bin/roguescientist")
type Source = "kaggle" | "model" | "dataset"
type Hit = { id: string; label: string; detail: string }

export function ResearchPane({ cwd, width, boxed }: { cwd: string; width?: number; /** In a frame, with the title of the pane in its edge (kit/section.ts). */ boxed?: boolean }) {
  const app = useApp(), theme = useTheme()
  const focused = useActive()
  const [source, setSource] = useState<Source>("kaggle")
  const [hits, setHits] = useState<Hit[]>([])
  const [selected, select] = useState("")
  const [message, setMessage] = useState("")
  // it opens on the requests where a command asked for them, and where one waits for the person
  const [view, setView] = useState<"browse" | "experiments" | "requests">(() => {
    const asked = researchOpens.on; researchOpens.on = undefined
    try { return asked === "requests" || releases(cwd).some(r => r.status === "pending") ? "requests" : "browse" } catch { return "browse" }
  })
  const [revision, setRevision] = useState("main")
  const [runs, setRuns] = useState<ReturnType<typeof experiments>>([])
  const [requests, setRequests] = useState<ReturnType<typeof releases>>(() => { try { return releases(cwd) } catch { return [] } })
  const sequence = useRef(0)
  useEffect(() => () => { sequence.current++ }, [cwd])
  const provider = source === "kaggle" ? "kaggle" : "hf"
  function pane(args: string[], prefix: string[] = [provider]) {
    app.did(app.workspace.openReadable({ type: "terminal", termId: uid("term"), argv: [launcher, "research", ...prefix, ...args] }, { w: 60, h: 14 }))
  }
  async function search(term: string, filter?: string) {
    const request = ++sequence.current
    setView("browse"); setMessage("Searching…")
    select(""); setHits([])
    const args = source === "kaggle" ? ["search", term, ...(filter ? [filter] : [])] : ["search", source, term]
    try {
      const proc = Bun.spawn([launcher, "research", provider, ...args], { cwd, stdout: "pipe", stderr: "pipe", stdin: "ignore" })
      const [out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited])
      if (request !== sequence.current) return
      if (code) throw new Error(err.trim() || "Search failed")
      const rows: Hit[] = JSON.parse(out).map((row: Record<string, string>) => source === "kaggle" ?
        { id: new URL(row.ref!).pathname.split("/").pop(), label: row.title, detail: [row.deadline?.slice(0,10), row.evaluationMetric, row.reward].filter(Boolean).join(" · ") } :
        { id: row.id, label: row.id, detail: row.pipeline_tag || "" })
      setHits(rows); setMessage(rows.length ? "" : "No matches.")
    } catch (error) { if (request === sequence.current) setMessage(String(error)) }
  }
  const button = (name: string, action: () => void, active = false) =>
    <box key={name} paddingX={1} onMouseDown={event => { if (event.button === 0) { event.stopPropagation(); action() } }}>
      <text fg={active ? theme.text : theme.agent} attributes={BOLD} selectable={false}>{name}</text>
    </box>
  function change(next: Source) {
    sequence.current++; setView("browse"); setRevision("main"); setSource(next); setHits([]); select(""); setMessage("")
  }
  function compare() {
    try { setRuns(experiments(cwd)); setView("experiments") } catch (error) { app.toast(String(error), "error") }
  }
  function review() {
    setRequests(releases(cwd)); setView("requests")
  }
  function promptSearch() {
    setView("browse")
    app.prompt({ title: "Search " + (source === "kaggle" ? "competitions" : source + "s"), allowEmpty: true, onSubmit: text => { void search(text) } })
  }
  useKeys(e => {
    if (app.overlay || app.mode !== "normal" || e.ctrl || e.meta || e.option) return
    if (e.name === "s") promptSearch()
    else if (e.name === "1") change("kaggle")
    else if (e.name === "2") change("model")
    else if (e.name === "3") change("dataset")
    else if (e.name === "down" || e.name === "up") {
      if (view !== "browse" || !hits.length) return
      const ix = hits.findIndex(hit => hit.id === selected)
      select(hits[Math.max(0, Math.min(hits.length-1, ix + (e.name === "down" ? 1 : -1)))]!.id)
    } else if (e.name === "return" && view === "browse" && selected) pane(source === "kaggle" ? ["inspect",selected] : ["inspect",source,selected,"--revision",revision])
    else return
    e.preventDefault()
  })
  if (boxed && width) return <Section title="Research library" glyph="▤" tone="warn" right={tildify(cwd)} width={width} grow active={focused} pad={0}>{body()}</Section>
  return body()
  function body() { return <scrollbox flexGrow={1} paddingX={1}>
    <box flexDirection="row" flexWrap="wrap">
      {button("Kaggle competitions", () => change("kaggle"), source === "kaggle")}
      {button("HF models", () => change("model"), source === "model")}
      {button("HF datasets", () => change("dataset"), source === "dataset")}
    </box>
    <box flexDirection="row" flexWrap="wrap">
      {button("Search", promptSearch)}
      {source === "kaggle" ? button("Active", () => void search("", "--active")) : null}
      {source === "kaggle" ? button("Joined", () => void search("", "--joined")) : null}
      {button("Connect account", () => pane(["connect"]))}
      {button("Compute jobs", () => openCompute(app))}
    </box>
    <box flexDirection="row" flexWrap="wrap">
      {button("Compare runs", compare, view === "experiments")}
      {button("Review requests", review, view === "requests")}
      {source !== "kaggle" ? button("HF hardware", () => pane(["hardware"])) : null}
      {source !== "kaggle" ? button("Cached files", () => pane(["cache"])) : null}
    </box>
    {view === "requests" ? <>
      {requests.length === 0 ? <text fg={theme.muted}>No publication or submission requests in this project.</text> : null}
      {requests.map(r => <box key={r.id}>
        <text fg={theme.text}>{r.destination} · {r.artifact} · {r.status}</text>
        <text fg={theme.muted}>{requestRow(r.id)}</text>
        {r.status === "sent" && r.kind === "kaggle" ? button("Refresh scores", () => {
          void refreshScores(r.id).then(() => { compare() }).catch(error => app.toast(String(error),"error"))
        }) : null}
        {r.status === "pending" ? button("Withdraw " + r.id.slice(-6), () => {
          try { withdrawRelease(r.id,cwd); review() } catch (error) { app.toast(String(error),"error") }
        }) : null}
        {r.status === "pending" ? button("Review " + r.id.slice(-6), () => app.confirm({
          title: r.kind === "kaggle" ? "Submit to Kaggle?" : "Publish this file?",
          body: [r.visibility + " · " + r.destination, r.artifact + " → " + r.remotePath, requestRow(r.id), r.jobId + " · " + r.bytes + " bytes", "SHA-256 " + r.sha256].join("\n"),
          confirm: r.kind === "kaggle" ? "Submit to competition" : "Publish file", cancel: "Keep local", danger: true,
          onConfirm: () => { void sendApproved(r, dispatchFromWorkspace).then(() => app.toast("Provider receipt saved.", "good")).catch(e => app.toast(String(e),"error")).finally(review) }
        })) : null}
      </box>)}
    </> : view === "experiments" ? <>
      {runs.length === 0 ? <text fg={theme.muted}>No compute jobs in this project.</text> : null}
      {runs.map(r => <box key={r.id}>
        {button(r.name + " · " + r.status, () => pane(["evidence",r.id], []))}
        <text fg={theme.muted}>{r.provider} · {r.id.slice(-6)} · local {r.local == null ? "n/a" : Number(Number(r.local).toPrecision(5))} · verified {r.verification ? Number(r.verification.score.toPrecision(5)) : "n/a"}</text>
        {r.releases.filter(req => req.kind === "kaggle" && req.status === "sent").map(req =>
          <text key={req.id} fg={theme.muted}>{req.destination} · public {String(req.scores?.publicScore ?? "pending")} · private {String(req.scores?.privateScore ?? "unavailable")}</text>)}
      </box>)}
    </> : <>
    {message ? <text fg={theme.muted} wrapMode="word">{message}</text> : null}
    {selected ? <>
      <text fg={theme.text} attributes={BOLD}>{selected}</text>
      <box flexDirection="row" flexWrap="wrap">
        {source === "kaggle" ? ["Description", "Evaluation", "Rules"].map(section =>
          button(section, () => pane(["inspect",selected,"--section",section]))) : null}
        {(source === "kaggle" ? ["files","download","submissions","leaderboard","notebooks","discussions"] :
          ["inspect","card","estimate", ...(source === "dataset" ? ["preview"] : [])]).map(op => button(op, () => pane(source === "kaggle" ? [op,selected] : [op,source,selected,"--revision",revision,...(op === "card" ? ["--text"] : [])])))}
        {source !== "kaggle" ? button("Set revision", () => app.prompt({title:"Model or dataset revision",initial:revision,onSubmit:v=>{setRevision(v)}})) : null}
        {source === "kaggle" ? button("Read notebook", () => app.prompt({title:"Notebook owner/name or owner/name/version",onSubmit: value=>pane(["notebook",value])})) : null}
        {source === "kaggle" ? button("Read topic", () => app.prompt({title:"Discussion topic ID",onSubmit: value=>pane(["discussion",selected,value])})) : null}
        {button(source === "kaggle" ? "Prepare submission" : "Prepare publication", () => app.prompt({
          title: "Completed job ID", onSubmit: id => { app.prompt({ title: "Artifact path from that job", onSubmit: path => {
            void prepareRelease(source,selected,id,path,undefined,cwd).then(review).catch(e => app.toast(String(e),"error"))
          } }) }
        }))}
        {source !== "kaggle" ? button("Download file", () => app.prompt({title:"File path in this repository", onSubmit: file => { pane(["download",source,selected,file,"--revision",revision,"--stage"]) }})) : null}
      </box>
    </> : null}
    {hits.map(row => <box key={row.id} onMouseDown={e => { if (e.button === 0) { e.stopPropagation(); setRevision("main"); select(row.id) } }}>
      <text fg={row.id === selected ? theme.accent : theme.text} selectable={false}>{row.label}</text>
      {row.detail ? <text fg={theme.muted} selectable={false}>{row.detail}</text> : null}
    </box>)}
    </>}
  </scrollbox> }
}
