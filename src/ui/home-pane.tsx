import { availableParallelism } from "node:os"
import { useEffect, useMemo, useState, type ReactNode } from "react"
import type { NativeSessionRef, SessionRecord, Space, Target } from "../core/types"
import { judgeFor, readScoreFile } from "../board/judge"
import { SCORE_FILE } from "../core/name"
import { preciseAll } from "../core/format"
import { RenderedPicture, type ImageMode } from "./kit/chart"
import { hexRgb } from "./kit/raster"
import { drawName, nameInk, nameRows } from "./kit/welcome-art"
import { agentMark } from "../core/marks"
import { capture } from "../core/process"
import { tildify } from "../store/paths"
import { ActiveContext, chordLabel, plain, useActive, useApp, useKeys, useTheme, useTopic } from "./context"
import { Composer, MAX_ROWS } from "./composer"
import { ago, BlockName, BOLD, crop, cropStart, listKeys, pad, Spinner, UNDERLINE } from "./primitives"
import { openColabSetup } from "./actions"
import { AgentIcon } from "./agent-icon"
import { MascotPicture } from "./mascot-picture"
import { CardIcon, MarkTile, type IconKind } from "./welcome-icons"
import { targetLabel } from "./session-pane"
import { forget, paneKey, remember } from "./memory"
import { useAccounts } from "./accounts"
import { BOARD_MARGIN, detectedCount, detectedShown, foldRepeats, gitFacts, nameCols, PILL_W, recentPlan, ART, standingOf, STAGE_NAME, taglineRows, TAGLINE, welcomeBoard, welcomeShape, welcomeTop } from "./status-text"

/** The name is drawn in the halves of characters: the pixels every terminal has. */
const HALVES: ImageMode = { protocol: "blocks" }
const KAGGLE_ONLY = ["kaggle"] as const
const CHECKING = "Checking model providers…", COLAB = "Set up Google Colab"
/** What the board's message box gives as a task of the kind it takes, while nothing is written. */
const EXAMPLE = "e.g. Pack 1000 squares into the smallest square, or improve this Kaggle solution"

type Recent = { key: string; /** How many more there are of it, where one thing asked several times is one row. */ more?: number; title: string; provider: string; cwd: string; updatedAt: number; status?: SessionRecord["status"]; roguescientist?: SessionRecord; native?: NativeSessionRef }

/** Rogue Scientist-created and discovered sessions merged by recency, without duplicates. */
export function recentSessions(app: ReturnType<typeof useApp>, limit: number): Recent[] {
  const own = app.lab.recentSessions(limit).filter(s => s.title !== "New conversation" || s.status !== "idle")
  const seen = new Set(own.filter(s => s.nativeId).map(s => `${s.provider}:${s.nativeId}`))
  const native = app.lab.store.native({ limit }).filter(n => !seen.has(`${n.provider}:${n.nativeId}`))
  return [
    ...own.map(s => ({ key: s.id, title: s.title, provider: s.provider, cwd: s.cwd, updatedAt: s.updatedAt, status: s.status, roguescientist: s })),
    ...native.map(n => ({ key: `${n.provider}:${n.nativeId}`, title: n.title, provider: n.provider, cwd: n.cwd, updatedAt: n.updatedAt, native: n })),
  ].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, limit)
}

/** What the score file of a directory says was done there, in one line; nothing when it has no attempt that counts. */
export function beforeHere(cwd: string): string {
  try {
    const read = readScoreFile(cwd, SCORE_FILE)
    if (!read?.goal || !read.tried) return ""
    const [best, base] = preciseAll([read.best?.score, read.baseline])
    return [`${read.tried} ${read.tried === 1 ? "attempt" : "attempts"}${read.name ? ` at ${read.name}` : ""}`, read.best ? `best ${best}` : "none that counts", read.baseline !== undefined ? `baseline ${base}` : ""].filter(Boolean).join("  ·  ")
  } catch { return "" }
}

/** One directory under two spellings: with or without a closing slash, and macOS's /private in front of /tmp and /var. */
const sameDir = (a: string, b: string) => { const n = (p: string) => p.replace(/\/+$/, "").replace(/^\/private(?=\/(tmp|var)\b)/, ""); return n(a) === n(b) }

/** The branch of a directory and how many of its files have changes. Asked once, off the drawing path; nothing when it is not a git repository. */
function useGit(cwd: string): { branch: string; changed: number } | undefined {
  const [facts, setFacts] = useState<{ branch: string; changed: number } | undefined>()
  useEffect(() => {
    let gone = false
    setFacts(undefined)
    void capture(["git", "-C", cwd, "status", "--porcelain", "--branch"], 4000).then(r => { if (!gone && r.ok) setFacts(gitFacts(r.out)) }, () => {})
    return () => { gone = true }
  }, [cwd])
  return facts
}

export function HomePane({ paneId, target, draft, width, height }: { paneId: string; target?: Target; draft?: string; width: number; height: number }) {
  const app = useApp()
  const c = useTheme()
  const active = useActive()
  useTopic("providers"); useTopic("sessions"); useTopic("discovery"); useTopic("config"); useTopic("attention")
  const [area, setArea] = useState<"composer" | "recent">("composer")
  const [index, setIndex] = useState(0)
  const mem = remember(paneKey(paneId))
  const cwd = app.workspace.tab.cwd
  const git = useGit(cwd)

  const usable = app.lab.usable()
  const natives = usable.filter(p => p.kind !== "simulated")
  const effective = app.lab.defaultTarget(target)
  const connectHint = (app.lab.providers.has("codex-cli") || app.lab.providers.has("claude-cli"))
    ? "Sign in through Antigravity, Codex or Claude Code, or choose a model in Settings."
    : undefined
  const wanted = app.lab.config.default_agent
  const wantedMissing = wanted !== "auto" && !usable.some(p => p.id === wanted) && !app.lab.discovering
  const checking = app.lab.discovering && !natives.length

  // Opened with a summary to read before it is sent: the rows go to that message, not to the name and the list of conversations.
  const reviewing = !!draft
  const shape = welcomeShape(width, height, app.lab.config.mascot, reviewing)
  const { mainW, headH } = shape
  const narrow = mainW < 19
  // the mode of this tab, and in Laboratory mode what the score file of this directory says was done here before
  const space = app.workspace.spaceOf()
  const inLab = space === "laboratory"
  const before = useMemo(() => (inLab && shape.here ? beforeHere(cwd) : ""), [inLab, shape.here, cwd, app.lab.bus.version("sessions")])
  // the judge of this directory: the person's own command, which Rogue Scientist runs on the best attempt. A small file, read
  // whenever this is drawn, so that it is there the moment it has been set
  const judge = inLab && shape.here ? judgeFor(cwd)?.command ?? "" : ""
  const offerColab = !!app.compute && !reviewing && height >= 15
  const accounts = useAccounts(app, KAGGLE_ONLY)
  const localLogins = [...app.lab.providers.keys()].flatMap(id => app.lab.availability.get(id)?.localLogin ?? [])
  const showLogins = localLogins.length > 0 && height >= 15
  const changes = !git ? "" : git.changed === 0 ? "nothing changed" : git.changed === 1 ? "1 file changed" : `${git.changed} files changed`
  const gitW = git ? 5 + Bun.stringWidth(git.branch) + 5 + changes.length : 0
  const providerName = (id: string) => app.lab.providers.get(id)?.name ?? (id === "antigravity" ? "Antigravity" : id.replace(/^acp:/, ""))
  // the agents that were found, named as far as the row has room: whole names, then how many more
  const found = natives.map(p => ({ id: p.id, name: p.name, version: (mainW >= 70 && app.lab.availability.get(p.id)?.version) || "" }))

  // ── what can be picked up: one thing asked several times is one row, unless one of them has something to say ──
  const open = app.lab.openAttention()
  const standing = (r: Recent) => { const st = r.roguescientist ? standingOf(r.roguescientist.status, open.filter(a => a.sessionId === r.roguescientist!.id).map(a => a.kind)) : undefined; return st && st.glyph !== "·" ? st : undefined }
  const all = useMemo(() => (reviewing ? [] : recentSessions(app, 60)), [reviewing, app.lab.bus.version("sessions"), app.lab.bus.version("discovery")])
  const fold = (rows: Recent[]): Recent[] => foldRepeats(rows, r => (standing(r) ? undefined : `${r.provider}\u0000${r.cwd}\u0000${r.title}`))
  const here = fold(all.filter(r => sameDir(r.cwd, cwd))), elsewhere = fold(all.filter(r => !sameDir(r.cwd, cwd)))
  const both = here.length > 0 && elsewhere.length > 0

  // ── the board, where the pane has the room for it ───────────────────────────────────────────────────────────
  const dirSaid = tildify(cwd)
  // under its cards a row each for what is said only sometimes
  const noAgent = !natives.length && !checking
  const boardSaid = Number(noAgent) + Number(!!before) + Number(!!judge) + (wantedMissing ? 2 : 0)
  const stage = reviewing ? undefined : welcomeBoard(width, height, app.lab.config.mascot, boardSaid)
  const boxW = Math.max(1, Math.floor(width) - 2 * BOARD_MARGIN)
  // the machines as they were last found: the Compute pane looks every half minute while it is open, and a command an agent runs looks too
  const machines = useMemo(() => { try { return app.compute?.lastDiscovered(Number.POSITIVE_INFINITY) ?? [] } catch { return [] } }, [app.lab.bus.version("compute")])

  // ── the smaller screen: the name, the message box and the facts, and the conversations under them ───────────
  const composerH = 3 + (shape.roomy ? 2 : 0)
  const factsH = 3 + Number(showLogins) + Number(offerColab) + (shape.here ? 1 : 0) + (before ? 1 : 0) + (judge ? 1 : 0)
  const warnH = wantedMissing ? 2 : 0
  const mainH = headH + 1 + composerH + factsH + warnH
  // every row of the list, the names of its groups included
  const budget = reviewing ? 0 : Math.max(0, Math.min(10, height - mainH - 2))
  const draftRows = reviewing ? Math.max(MAX_ROWS, height - mainH - 3) : MAX_ROWS
  const plan = recentPlan(here.length, elsewhere.length, budget)
  const hereN = stage ? Math.min(here.length, stage.list) : plan.here
  const shown = [...here.slice(0, hereN), ...elsewhere.slice(0, stage ? stage.list - hereN : plan.elsewhere)]
  const listH = !budget ? 0 : shown.length ? plan.heads + shown.length : 2

  // one thing worth knowing, a different one as the conversations add up
  const L = chordLabel(app.keys.leader)
  const tips: Array<[string, string]> = [
    [`${L} n`, "opens a second agent beside this one"],
    [`${L} c`, "runs agents together: one builds, another reviews"],
    [chordLabel(app.keys.inbox), "shows everything that is waiting for you"],
    [`${L} z`, "gives one pane the whole screen, and back"],
    [chordLabel(app.keys.palette), "lists everything Rogue Scientist can do"],
  ]
  const tip = tips[all.length % tips.length]!
  const tipFits = (room: number) => 5 + tip[0].length + 1 + tip[1].length <= room
  const underH = listH ? 1 + listH : 0
  const tipShown = stage ? stage.tip && tipFits(boxW - 20) : !reviewing && height >= 30 && tipFits(mainW - 4) && height - mainH - underH >= 4
  const topPad = stage ? stage.gaps[0] : reviewing ? (height - mainH - 2 > MAX_ROWS ? 1 : 0) : welcomeTop(height, mainH + underH + (tipShown ? 2 : 0))

  const openIt = (r: Recent | undefined, where: "current" | "split" | "tab" = "current") => {
    if (!r) return
    const id = r.roguescientist ? r.roguescientist.id : app.lab.openNative(r.native!).record.id
    if (where === "current" && !app.workspace.locate(id)) { app.workspace.setContent(paneId, { type: "session", sessionId: id }); app.workspace.follow(r.cwd, app.lab.session(id)?.record.space) }
    else app.did(app.workspace.openSession(id, where, undefined, r.cwd, ...(app.lab.session(id)?.record.space ? [app.lab.session(id)!.record.space] : [])))
  }
  useKeys(e => {
    if (plain(e, "tab")) { if (shown.length) { e.preventDefault(); setArea(area === "composer" ? "recent" : "composer") } return }
    if (area !== "recent") return
    if (listKeys(e, index, shown.length, setIndex)) return
    if (plain(e, "return")) { e.preventDefault(); openIt(shown[index]) }
    else if (plain(e, "escape")) { e.preventDefault(); setArea("composer") }
  })

  // ── pieces both screens are made of ─────────────────────────────────────────────────────────────────────────
  const modeWord = (which: Space, name: string) => <box flexShrink={0} onMouseDown={e => { if (e.button === 0) { e.stopPropagation(); app.setSpace(which) } }}>
    <text wrapMode="none" selectable={false} fg={space === which ? c.bg : c.muted} bg={space === which ? c.accent : undefined} attributes={space === which ? BOLD : 0}>{` ${name} `}</text>
  </box>
  const colab = <box flexShrink={0} onMouseDown={e => { if (e.button === 0) { e.stopPropagation(); openColabSetup(app) } }}>
    <text fg={c.agent} attributes={BOLD} selectable={false} wrapMode="none">{COLAB}</text>
  </box>
  // Kaggle, where it is not connected yet: said here, where a run is started, and a click opens its row of the settings
  const kaggle = offerColab && accounts.kaggle?.state === "not connected" ? <box flexShrink={0} onMouseDown={e => { if (e.button === 0) { e.stopPropagation(); app.open("settings", { goTo: "Kaggle" }) } }}>
    <text fg={c.warn} selectable={false} wrapMode="none">Kaggle: not connected</text>
  </box> : null
  const connectSaid = connectHint ?? "Connect a provider or add a model endpoint in settings."
  const warnSaid = `! Your default agent "${wanted}" is unavailable: ${app.lab.availability.get(wanted)?.detail ?? "not configured"}. Using ${effective ? providerName(effective.provider) : "nothing"} for now. Change it in settings.`
  const emptySaid = app.discovery.state.running ? "Reading your Claude Code and Codex history…" : `${effective ? "Type above to start. " : ""}Earlier Claude Code and Codex conversations will appear here.`
  const tipSaid = <text wrapMode="none" selectable={false}><span fg={c.accent} attributes={BOLD}>{"Tip  "}</span><span fg={c.text}>{tip[0]}</span><span fg={c.muted}>{" " + tip[1]}</span></text>
  const composing = active && area === "composer"
  const composerOf = (w: number, bare: boolean, airy: boolean, board?: { example: boolean }) => <ActiveContext.Provider value={composing}>
    <Composer width={w} bare={bare} placeholder={effective ? (inLab ? "What should we investigate?" : "What should we work on?") : "No agent available yet. See below."}
      targetLabel={effective ? targetLabel(app, effective.provider, effective.model) : app.lab.discovering ? "Looking for agents…" : "No agent selected"}
      targetTone={effective ? "agent" : "muted"} onTarget={() => app.open("models")} roomy={airy}
      {...(board ? { hints: [], placeholderTone: effective ? "text" as const : "faint" as const, ...(board.example && effective ? { example: EXAMPLE } : {}) } : {})}
      draft={mem.draft || draft} draftAt={draft && (mem.draft || draft) === draft ? "start" : "end"} pageKeys maxRows={draftRows} onDraft={text => { mem.draft = text }} disabled={!effective}
      whyDisabled={app.lab.discovering ? "Still checking model providers. Try again in a moment." : connectHint ?? `Choose a model provider with ${chordLabel(app.keys.models)}, or press ${chordLabel(app.keys.leader)} then e to add a model endpoint in settings.`}
      onSubmit={text => { forget(paneKey(paneId)); app.startConversation(paneId, text, effective) }} />
  </ActiveContext.Provider>

  // A row of the list in a column `w` wide. On the stage a column goes from edge to edge of what stands above it;
  // on the smaller screen it is set in by two.
  const pads = stage ? 0 : 3
  const cells = (w: number) => {
    const agent = w >= 40, age = w >= 26, moreW = w >= 70 ? 22 : 0 // where it is, or how it stands
    return { agent, age, moreW, title: (more: number) => Math.max(4, w - pads - 2 - (agent ? 14 : 0) - (more ? more + 1 : 0) - (age ? 5 : 0)) }
  }
  const hereMarked = shown.slice(0, hereN).some(r => standing(r))
  const row = (r: Recent, i: number, group: "here" | "elsewhere", w: number) => {
    const cell = cells(w)
    const sel = active && area === "recent" && i === index
    const marked = standing(r)
    // a conversation of this directory has a column for how it stands only when one of them has something to say
    const more = group === "elsewhere" ? cell.moreW : cell.moreW && hereMarked ? 18 : 0
    const said = group === "elsewhere" ? cropStart(tildify(r.cwd), cell.moreW) : marked?.short ?? ""
    // a conversation that was a study is marked: reopening it brings back its board and its mode
    const lab = r.roguescientist?.space === "laboratory" && cell.title(0) >= 24
    const times = r.more ? ` ×${r.more + 1}` : ""
    return <box key={r.key} height={1} flexDirection="row" paddingLeft={stage ? 0 : 2} paddingRight={stage ? 0 : 1} backgroundColor={sel ? c.raised : undefined}
      onMouseDown={e => { if (e.button === 0) { e.stopPropagation(); openIt(r) } }}>
      <text wrapMode="none" selectable={false}>
        <span fg={sel ? c.accent : marked ? c[marked.tone] : c.faint}>{sel ? "▸ " : marked ? marked.glyph + " " : "  "}</span>
        <span fg={c.text}>{pad(r.title, cell.title(more) - (lab ? 4 : 0) - times.length)}</span>
        {times ? <span fg={c.muted}>{times}</span> : null}
        {lab ? <span fg={c.accent}>{" LAB"}</span> : null}
        {cell.agent ? <span fg={c.agent}>{" " + pad(providerName(r.provider), 13)}</span> : null}
        {more ? <span fg={group === "elsewhere" || !marked ? c.muted : c[marked.tone]}>{" " + pad(said, more)}</span> : null}
        {cell.age ? <span fg={c.faint}>{" " + ago(r.updatedAt).padStart(4)}</span> : null}
      </text>
    </box>
  }
  const groupHead = (name: string, hint: string) => <box flexDirection="row" justifyContent="space-between" paddingLeft={stage ? 0 : 2} paddingRight={stage ? 0 : 1} height={1} flexShrink={0}>
    <text fg={c.muted} attributes={BOLD} selectable={false} wrapMode="none">{name}</text>
    <text fg={c.faint} selectable={false} wrapMode="none">{hint}</text>
  </box>
  const allKey = `${chordLabel(app.keys.sessions)} all conversations`

  // ── the board ───────────────────────────────────────────────────────────────────────────────────────────────
  if (stage) {
    const paper = hexRgb(c.bg), who = stage.who
    const air = (n = 1) => (n > 0 ? <box height={n} flexShrink={0} /> : null)
    const say = (text: string, fg: string, w: number, attributes = 0) => <text fg={fg} attributes={attributes} wrapMode="none" selectable={false}>{crop(text, Math.max(1, w))}</text>
    const L = chordLabel(app.keys.leader)

    // how Rogue Scientist stands, in a pill: ready, still looking for agents, or with none
    const [pillTone, pillSaid] = effective ? [c.good, "Ready to research"] : checking ? [c.warn, "Checking agents"] : noAgent ? [c.warn, "No agent yet"] : [c.warn, "No agent selected"]
    const pill = <box width={PILL_W} height={3} border borderStyle="rounded" borderColor={pillTone} flexShrink={0} alignItems="center">
      <text wrapMode="none" selectable={false}><span fg={pillTone}>{"● "}</span><span fg={pillTone}>{pillSaid}</span></text>
    </box>
    const tagline = <text fg={c.text} attributes={UNDERLINE} selectable={false} wrapMode="none">{TAGLINE}</text>
    const name = stage.size
      ? <RenderedPicture mode={HALVES} id={`welcome-name-${stage.size}-${c.bg}-${c.text}`} width={nameCols(stage.size)} height={nameRows(stage.size)}
          draw={w => drawName(STAGE_NAME, w, paper, nameInk(paper), stage.size, hexRgb(c.text))} />
      : <><BlockName color={c.accent} />{air()}<text fg={c.text} attributes={BOLD} selectable={false} wrapMode="none">S C I E N T I S T</text></>
    // the pill beside the name stands over the top right corner, so that the line under the name keeps the whole width
    const head = <box flexDirection="row" width={boxW} height={stage.headH} flexShrink={0} position="relative">
      {who ? <><MascotPicture cols={who.cols} rows={who.rows} /><box width={3} flexShrink={0} /></> : null}
      <box flexGrow={1} flexShrink={1} justifyContent="center">
        {name}
        {air()}
        {stage.pill === "under"
          ? <box flexDirection="row" height={3} flexShrink={0}><box flexGrow={1} justifyContent="center">{tagline}</box>{pill}</box>
          : tagline}
      </box>
      {stage.pill === "beside" ? <box position="absolute" top={0} right={0}>{pill}</box> : null}
    </box>

    // the message box across the whole width: a large chevron, the box, and at the right the key that sends
    const enterW = 17
    const box = <box width={boxW} flexDirection="row" border borderStyle="rounded" borderColor={composing ? c.accent : c.border} flexShrink={0}>
      <box width={7} flexShrink={0} alignItems="center" justifyContent="center"><CardIcon kind="chevron" color={composing ? c.accent : c.faint} cols={3} rows={3} /></box>
      <box width={boxW - 2 - 7 - enterW} flexShrink={0}>{composerOf(boxW - 2 - 7 - enterW, true, false, { example: stage.example })}</box>
      <box width={enterW} flexShrink={0} justifyContent="center" paddingRight={1}>
        <box border borderStyle="rounded" borderColor={c.border} height={3} alignItems="center"><text fg={c.text} selectable={false} wrapMode="none">↵ Press Enter</text></box>
      </box>
    </box>

    // ── the cards: what this tab is, who is ready, where it is, where work can run ──
    const GAP = 2, cardW = Math.floor((boxW - 3 * GAP) / 4), lastW = boxW - 3 * (cardW + GAP), innerOf = (w: number) => w - 4
    const card = (w: number, icon: IconKind, tone: string, title: string, count: string, body: ReactNode) => <box width={w} height={stage.tall ? 8 : 4} border borderStyle="rounded" borderColor={c.border} paddingLeft={1} paddingRight={1} flexShrink={0}>
      <box height={1} flexDirection="row" flexShrink={0}>
        <CardIcon kind={icon} color={tone} />
        <text wrapMode="none" selectable={false}><span fg={c.text} attributes={BOLD}>{" " + title}</span>{count ? <span fg={c.good} attributes={BOLD}>{"  " + count}</span> : null}</text>
      </box>
      {body}
    </box>
    const row = (children: ReactNode, h = 1) => <box height={h} flexShrink={0} flexDirection="row">{children}</box>
    // a mark on its tile with its name under it, in a place eight columns wide; a click does what the place needs
    const slot = (key: string, mark: ReactNode, label: string, tone: string, onClick?: () => void) => <box key={key} width={8} height={3} flexShrink={0} alignItems="center"
      onMouseDown={onClick ? e => { if (e.button === 0) { e.stopPropagation(); onClick() } } : undefined}>
      {mark}
      <text fg={tone} selectable={false} wrapMode="none">{crop(label, 7)}</text>
    </box>

    const chip = (which: Space, label: string) => {
      const on = space === which
      return <box border borderStyle="rounded" borderColor={on ? c.accent : c.border} height={3} flexShrink={0} onMouseDown={e => { if (e.button === 0) { e.stopPropagation(); app.setSpace(which) } }}>
        <text wrapMode="none" selectable={false} fg={on ? c.bg : c.muted} bg={on ? c.accent : undefined} attributes={on ? BOLD : 0}>{` ${label} `}</text>
      </box>
    }
    const modeIn = innerOf(cardW)
    const modeSaid = inLab ? "an experiment or a study you follow as it runs" : "talk to agents, write code, use tools"
    const modeCard = card(cardW, "gear", c.muted, "Mode", "", stage.tall
      ? <>{row(<>{chip("general", "General")}<box width={2} flexShrink={0} />{chip("laboratory", "Laboratory")}</>, 3)}{row(say(modeSaid, c.text, modeIn))}{row(say(`${L} o changes it`, c.faint, modeIn))}</>
      : row(<>{modeWord("general", "General")}<text selectable={false}>{" "}</text>{modeWord("laboratory", "Laboratory")}</>))

    const agentsIn = innerOf(cardW)
    const tiles = stage.tall ? Math.max(0, Math.floor((agentsIn - (found.length > 1 ? 4 : 0)) / 8)) : Math.max(0, Math.floor((agentsIn - 4) / 3))
    const named = found.slice(0, found.length > tiles ? tiles : found.length), rest = found.length - named.length
    // in one row: each mark with its name where all the names fit, the marks alone where they do not
    const withNames = found.reduce((n, p) => n + 2 + 1 + Bun.stringWidth(agentMark(p.name).short) + 2, 0)
    const compactNames = withNames <= agentsIn, compactNamed = compactNames ? found : named
    const agentsCard = checking ? card(cardW, "sparkles", c.agent, "Agents", "", row(<><Spinner /><text fg={c.muted} wrapMode="none" selectable={false}>{" " + crop(CHECKING, agentsIn - 2)}</text></>))
      : noAgent ? card(cardW, "sparkles", c.agent, "Agents ready", "0", row(say("none yet", c.warn, agentsIn)))
      : card(cardW, "sparkles", c.agent, "Agents ready", String(found.length), stage.tall
        ? <>{row(<>{named.map(p => slot(p.id, <MarkTile agent={p.name} />, agentMark(p.name).short, c.muted))}{rest ? <box height={3} justifyContent="flex-start" paddingTop={1}><text fg={c.faint} selectable={false} wrapMode="none">{` +${rest}`}</text></box> : null}</>, 3)}
            {air()}
            {row(rest ? say(`and ${rest} more signed in`, c.faint, agentsIn) : showLogins ? say("signed in: " + localLogins.join(" · "), c.faint, agentsIn) : null)}</>
        : row(<>{compactNamed.map(p => <box key={p.id} flexDirection="row" flexShrink={0}><MarkTile agent={p.name} big={false} /><text fg={c.muted} selectable={false} wrapMode="none">{compactNames ? " " + agentMark(p.name).short + "  " : " "}</text></box>)}{found.length > compactNamed.length ? <text fg={c.faint} selectable={false} wrapMode="none">{`+${found.length - compactNamed.length}`}</text> : null}</>))

    const folderIn = innerOf(cardW)
    const branch = !git ? null : <text wrapMode="none" selectable={false}>
      <span fg={c.text}>{crop(git.branch, Math.max(4, folderIn - changes.length - 3))}</span><span fg={c.faint}>{" · "}</span><span fg={git.changed ? c.warn : c.faint}>{changes}</span>
    </text>
    const folderCard = card(cardW, "folder", c.warn, "Folder", "", stage.tall
      ? <>{air()}{row(say(cropStart(dirSaid, folderIn), c.agent, folderIn))}{air()}{row(branch)}{row(say(git ? "git repository" : "", c.faint, folderIn))}</>
      : row(say(cropStart(dirSaid, folderIn), c.agent, folderIn)))

    // where work can run: this computer always, the services where compute is on; what each needs is said in its colour
    const computeIn = innerOf(lastW)
    const found2 = (id: string) => machines.find(m => m.id === id)
    const cores = found2("local")?.cpuCount ?? availableParallelism()
    const kaggleOff = accounts.kaggle?.state === "not connected", colabOff = found2("colab")?.status === "connect"
    const places: Array<{ id: string; label: string; tone: string; onClick?: () => void }> = [
      { id: "local", label: process.platform === "darwin" ? "Mac" : "Here", tone: c.muted },
      ...(app.compute ? [
        { id: "kaggle", label: "Kaggle", tone: kaggleOff ? c.warn : c.muted, onClick: () => app.open("settings", { goTo: "Kaggle" }) },
        { id: "colab", label: "Colab", tone: colabOff ? c.warn : c.muted, onClick: () => openColabSetup(app) },
        { id: "hf", label: "HF", tone: found2("hf")?.status === "available" ? c.muted : c.faint },
      ] : []),
    ]
    const kaggleHours = found2("kaggle")?.gpuHoursLeft
    const computeSaid = `${cores} cores here` + (kaggleOff ? "" : kaggleHours !== undefined ? ` · Kaggle GPU ${Math.round(kaggleHours)} h left` : "")
    const computeCard = card(lastW, "chip", c.agent, "Compute", "", stage.tall
      ? <>{row(places.slice(0, Math.max(1, Math.floor(computeIn / 8))).map(p => slot(p.id, <MarkTile place={p.id} />, p.label, p.tone, p.onClick)), 3)}
          {air()}
          {row(<text wrapMode="none" selectable={false}><span fg={c.text}>{crop(computeSaid, computeIn)}</span>{kaggleOff && computeSaid.length + 26 <= computeIn ? <span fg={c.warn}>{" · Kaggle: not connected"}</span> : null}</text>)}</>
      : row(<>{places.slice(0, Math.max(1, Math.floor((computeIn - 10) / 3))).map(p => <box key={p.id} flexDirection="row" flexShrink={0} onMouseDown={p.onClick ? e => { if (e.button === 0) { e.stopPropagation(); p.onClick!() } } : undefined}><MarkTile place={p.id} big={false} /><text selectable={false}>{" "}</text></box>)}{say(`${cores} cores`, c.text, 10)}</>))

    const cards = <box flexDirection="row" gap={GAP} width={boxW} height={stage.tall ? 8 : 4} flexShrink={0}>{modeCard}{agentsCard}{folderCard}{computeCard}</box>
    const under = (label: string, text: string) => <box height={1} width={boxW} flexShrink={0} paddingLeft={1}>
      <text wrapMode="none" selectable={false}><span fg={c.faint}>{pad(label, 8)}</span><span fg={c.text}>{crop(text, Math.max(1, boxW - 10))}</span></text>
    </box>

    // ── the conversations beside the keys ──
    const recentW = Math.round(boxW * 0.47), keysW = boxW - recentW - 3, listH = stage.list + 3
    const recentIn = recentW - 4
    const recentRow = (r: Recent, i: number) => {
      const sel = active && area === "recent" && i === index
      const marked = standing(r)
      const elsewhereRow = i >= hereN
      const said = marked ? marked.short : elsewhereRow ? tildify(r.cwd) : ""
      const times = r.more ? ` ×${r.more + 1}` : ""
      const lab = r.roguescientist?.space === "laboratory" ? " LAB" : ""
      const age = ago(r.updatedAt), ageSaid = age ? (age === "now" ? "now" : age + " ago") : ""
      const room = recentIn - 3 - 8
      // the title first: what is said after it has what the title leaves, and a third of the row at most when the title is long
      const full = Bun.stringWidth(r.title) + times.length + lab.length
      const titleW = Math.min(full, Math.max(8, room - (said ? Math.min(Bun.stringWidth(said) + 2, Math.max(0, room - full), Math.floor(room / 3)) : 0)))
      const saidW = Math.max(0, room - titleW - 2)
      return <box key={r.key} height={1} flexDirection="row" flexShrink={0} backgroundColor={sel ? c.raised : undefined} onMouseDown={e => { if (e.button === 0) { e.stopPropagation(); openIt(r) } }}>
        <MarkTile agent={providerName(r.provider)} big={false} />
        <text wrapMode="none" selectable={false} flexGrow={1}>
          <span fg={sel ? c.accent : c.text}>{" " + crop(r.title, Math.max(4, titleW - times.length - lab.length))}</span>
          {times ? <span fg={c.muted}>{times}</span> : null}
          {lab ? <span fg={c.accent}>{lab}</span> : null}
          {said && saidW >= 6 ? <span fg={marked ? c[marked.tone] : c.faint}>{"  " + (marked ? crop(said, saidW) : cropStart(said, saidW))}</span> : null}
        </text>
        <text fg={c.good} wrapMode="none" selectable={false}>{ageSaid.padStart(8)}</text>
      </box>
    }
    const recentCard = <box width={recentW} height={listH} border borderStyle="rounded" borderColor={area === "recent" && active ? c.accent : c.border} paddingLeft={1} paddingRight={1} flexShrink={0}>
      <box height={1} flexDirection="row" justifyContent="space-between" flexShrink={0}>
        <box flexDirection="row"><CardIcon kind="clock" color={c.accent} /><text fg={c.text} attributes={BOLD} selectable={false} wrapMode="none">{" Recent"}</text></box>
        {shown.length ? say(`Tab to pick · ${chordLabel(app.keys.sessions)} all`, c.faint, recentIn - 10) : null}
      </box>
      {shown.length ? shown.map(recentRow)
        : <>{row(say("No conversations yet", c.muted, recentIn, BOLD))}<text fg={c.faint} wrapMode="word">{emptySaid}</text></>}
    </box>
    const keyList: Array<[string, string]> = [
      [L, "menu: modes, panes, settings"],
      [chordLabel(app.keys.palette), "commands: everything it can do"],
      [chordLabel(app.keys.sessions), "all conversations"],
      [chordLabel(app.keys.models), "pick the model"],
      [chordLabel(app.keys.inbox), "inbox: what waits for you"],
      [`${L} n`, "a second agent beside this one"],
      [`${L} c`, "agents together: one builds, one reviews"],
      [`${L} z`, "one pane the whole screen, and back"],
      [chordLabel(app.keys.help), "help"],
      [chordLabel(app.keys.quit), "quit"],
    ]
    const keyW = Math.max(...keyList.map(k => Bun.stringWidth(k[0]))) + 4
    const keysCard = <box width={keysW} height={listH} border borderStyle="rounded" borderColor={c.border} paddingLeft={1} paddingRight={1} flexShrink={0}>
      <box height={1} flexDirection="row" flexShrink={0}><CardIcon kind="key" color={c.accent} /><text fg={c.text} attributes={BOLD} selectable={false} wrapMode="none">{" Keys"}</text></box>
      {keyList.slice(0, stage.list).map(([k, what]) => <text key={k} wrapMode="none" selectable={false}><span fg={c.accent} attributes={BOLD}>{pad(k, keyW)}</span><span fg={c.text}>{crop(what, Math.max(1, keysW - 4 - keyW))}</span></text>)}
    </box>
    const lists = stage.list ? <box flexDirection="row" gap={3} width={boxW} height={listH} flexShrink={0}>{recentCard}{keysCard}</box> : null

    // one thing worth knowing, in a frame of its own at the foot
    const tipBar = tipShown ? <box width={boxW} height={3} flexShrink={0} alignItems="center">
      <box border borderStyle="rounded" borderColor={c.accent} height={3} flexDirection="row" paddingLeft={1} paddingRight={1}>
        <CardIcon kind="bulb" color={c.accent} />
        <text wrapMode="none" selectable={false}>
          <span fg={c.accent} attributes={BOLD}>{" Tip: "}</span><span fg={c.text}>{tip[0] + " " + tip[1]}</span>
          <span fg={c.faint}>{"  │  "}</span><span fg={c.text}>{chordLabel(app.keys.help) + " help"}</span>
        </text>
      </box>
    </box> : null

    return <box flexGrow={1} paddingLeft={BOARD_MARGIN} paddingRight={BOARD_MARGIN} paddingTop={topPad} overflow="hidden">
      {head}
      {air(stage.gaps[1])}
      {box}
      {air(stage.gaps[2])}
      {cards}
      {noAgent ? <box height={1} width={boxW} flexShrink={0} paddingLeft={1}><text fg={c.warn} wrapMode="none" selectable={false}>{crop(connectSaid, boxW - 2)}</text></box> : null}
      {before ? under("Before", before) : null}
      {judge ? under("Judge", tildify(judge)) : null}
      {wantedMissing ? <box width={boxW} height={2} flexShrink={0} paddingLeft={1} paddingRight={1}><text fg={c.warn} wrapMode="word">{warnSaid}</text></box> : null}
      {lists ? air(stage.gaps[3]) : null}
      {lists}
      {tipBar ? air(stage.gaps[4]) : null}
      {tipBar}
    </box>
  }

  // ── the smaller screen ──────────────────────────────────────────────────────────────────────────────────────
  // the column the name stands in: the pane less the character and the space beside it
  const tagline = taglineRows(mainW - (shape.block ? 2 : 0) - (shape.art ? ART[shape.art].cols + (shape.art === "medium" ? 4 : 3) : 0))
  const naming = detectedShown(found.map(f => Bun.stringWidth(f.name) + (f.version ? 1 + Bun.stringWidth(f.version) : 0)), mainW - 2)
  const head = <box flexDirection="row" alignItems="center" justifyContent={shape.block ? "flex-start" : "center"} paddingLeft={shape.block ? 2 : 0}
    gap={shape.art === "medium" ? 4 : 3} height={headH} flexShrink={0}>
    {shape.art ? <MascotPicture {...ART[shape.art]} /> : null}
    <box flexShrink={0}>
      {shape.block ? <>
          <BlockName color={c.accent} />
          <text selectable={false}>{" "}</text>
          <text selectable={false} wrapMode="none">
            <span fg={c.text} attributes={BOLD}>{"S C I E N T I S T"}</span>
            {tagline.beside ? <span fg={c.muted}>{"     " + TAGLINE}</span> : null}
          </text>
          {tagline.beside ? null : tagline.lines.map((l, i) => <text key={i} fg={c.muted} selectable={false} wrapMode="none">{l}</text>)}
        </>
        : <>
          <text fg={c.accent} attributes={BOLD} selectable={false}>{narrow ? "Rogue" : height < 14 ? "Rogue Scientist" : "R O G U E"}</text>
          {narrow ? <text fg={c.text} attributes={BOLD} selectable={false}>Scientist</text>
            : height >= 14 ? <text fg={c.text} attributes={BOLD} selectable={false}>S C I E N T I S T</text> : null}
          {shape.art ? <text fg={c.muted} selectable={false}>{"\n" + tagline.lines.join("\n")}</text> : null}
        </>}
    </box>
  </box>

  // where this is, and who is here
  const dirRoom = mainW - 4 - 10 - gitW
  const hereRow = !shape.here ? null : <text wrapMode="none" selectable={false}>
    <span fg={c.faint}>{"Here      "}</span>
    <span fg={c.text}>{dirRoom >= 12 ? cropStart(dirSaid, dirRoom) : cropStart(dirSaid, Math.max(1, mainW - 14))}</span>
    {git && dirRoom >= 12 ? <><span fg={c.faint}>{"  ·  "}</span><span fg={c.text}>{git.branch}</span><span fg={c.faint}>{"  ·  "}</span><span fg={git.changed ? c.warn : c.faint}>{changes}</span></> : null}
  </text>
  const modeKey = `${chordLabel(app.keys.leader)} o`
  const modeSaid = inLab ? "an experiment or a study you follow as it runs" : "talk to agents, write code, use tools"
  const modeRoom = mainW - 2 - 10 - 9 - 1 - 12
  const modeNote = [`${modeSaid}  ·  ${modeKey}`, modeKey, ""].find(t => Bun.stringWidth(t) + 2 <= modeRoom) ?? ""
  const modeRow = <box height={1} flexShrink={0} flexDirection="row">
    <text fg={c.faint} wrapMode="none" selectable={false}>{"Mode      "}</text>
    {modeWord("general", "General")}
    <text selectable={false}>{" "}</text>
    {modeWord("laboratory", "Laboratory")}
    {modeNote ? <text fg={c.faint} wrapMode="none" selectable={false}>{"  " + modeNote}</text> : null}
  </box>
  const beforeRow = before ? <text wrapMode="none" selectable={false}><span fg={c.faint}>{"Before    "}</span><span fg={c.text}>{crop(before, Math.max(1, mainW - 14))}</span></text> : null
  const judgeRow = judge ? <text wrapMode="none" selectable={false}><span fg={c.faint}>{"Judge     "}</span><span fg={c.text}>{crop(tildify(judge), Math.max(1, mainW - 14))}</span></text> : null
  const facts = <box flexShrink={0} paddingTop={1} paddingLeft={2} height={factsH}>
    {modeRow}
    <box height={1} flexShrink={0} flexDirection="row" gap={1}>
      {checking ? <><Spinner /><text fg={c.muted}>{CHECKING}</text></>
        : natives.length ? naming ? <text wrapMode="none" selectable={false}>
            <span fg={c.faint}>{showLogins ? "Ready     " : "Detected  "}</span>
            {found.slice(0, naming).map((p, i) => <span key={p.id}><span fg={c.good}>{i ? "   ● " : "● "}</span><span fg={c.text}>{p.name}</span><span fg={c.faint}>{p.version ? ` ${p.version}` : ""}</span></span>)}
            {found.length > naming ? <span fg={c.faint}>{`   +${found.length - naming}`}</span> : null}
          </text>
          : <text fg={c.faint} wrapMode="none" selectable={false}>{detectedCount(found.length, Math.max(1, mainW - 2))}</text>
        : <text fg={c.warn} wrapMode="none">{crop(connectSaid, Math.max(1, mainW - 4))}</text>}
    </box>
    {showLogins ? <text wrapMode="none" selectable={false}>
      <span fg={c.faint}>{"Signed in "}</span>
      <span fg={c.text}>{crop(localLogins.join(" · "), Math.max(1, mainW - 14))}</span>
    </text> : null}
    {offerColab ? <box height={1} flexDirection="row">
      <text fg={c.faint} selectable={false}>{"Optional  "}</text>
      {colab}
      {kaggle ? <><text selectable={false}>{"   "}</text>{kaggle}</> : null}
    </box> : null}
    {hereRow}
    {beforeRow}
    {judgeRow}
  </box>
  const warning = wantedMissing ? <box paddingLeft={2} flexShrink={0}><text fg={c.warn} wrapMode="word" width={Math.max(1, mainW - 4)}>{warnSaid}</text></box> : null
  const tipRow = tipShown ? <box flexShrink={0} paddingTop={1} paddingLeft={2} height={2}>{tipSaid}</box> : null

  const headName = (group: "here" | "elsewhere") => (group === "elsewhere" ? (plan.here ? "Elsewhere" : "Recent") : "Recent here")
  const firstHead = shown.length ? headName(plan.here ? "here" : "elsewhere") : "No conversations yet"
  const hintRoom = mainW - 3 - firstHead.length - 2
  const recentHint = !shown.length ? "" : [`${allKey} · Tab to pick`, "Tab to pick"].find(h => h.length <= hintRoom) ?? ""
  const list = !budget ? null : <box flexShrink={0} width={mainW}>
    {groupHead(firstHead, recentHint)}
    {shown.slice(0, plan.here).map((r, i) => row(r, i, "here", mainW))}
    {plan.heads === 2 ? groupHead("Elsewhere", "") : null}
    {shown.slice(plan.here).map((r, i) => row(r, plan.here + i, "elsewhere", mainW))}
    {!shown.length ? <box paddingLeft={2}><text fg={c.faint} wrapMode="word">{emptySaid}</text></box> : null}
  </box>

  return <box flexGrow={1} alignItems="center" paddingTop={topPad} overflow="hidden">
    <box width={mainW} flexShrink={0}>
      {head}
      <box height={1} flexShrink={0} />
      {composerOf(mainW, false, shape.roomy)}
      {facts}
      {warning}
      {list ? <box height={1} flexShrink={0} /> : null}
      {list}
      {tipRow}
    </box>
  </box>
}
