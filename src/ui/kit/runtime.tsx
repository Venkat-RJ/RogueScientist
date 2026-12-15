import { useState } from "react"
/**
 * Rogue Scientist UI: what Rogue Scientist itself knows, shown with the shared components. A request for help, the task a helper was
 * handed, the results that came back, an agent's plan and what a turn did are all things the runtime recorded, so
 * the runtime decides how they are drawn. Nothing here comes from an agent's say-so, and nothing is estimated.
 */
import { useTheme } from "../context"
import { BOLD, Markdown, clock } from "../primitives"
import { REPLY_SHOWN, excerpt, type ReportRow } from "../../core/handoff"
import { Card, Checklist, FoldCue, FoldedText, Tree, cardHead, cardInner } from "./components"
import { localLinks, overall, type Delegation, type HelperView, type Outcome, type Step } from "./derive"
import { type FileChange } from "../../core/stretch"
import { agentMark } from "../../core/marks"
import { FOLD_TASK, fit, padTo, wrapText } from "./layout"
import { STATE, type State, type TreeNode } from "../../core/blocks"
import { distinct, span } from "../../core/format"

const count = (n: number, one: string, many = one + "s") => `${n} ${n === 1 ? one : many}`
/** A pane at least this wide says when a handoff happened, in its heading. */
const TIME_FROM = 60

// ── a request for help ──────────────────────────────────────────────────────────────────────────────────────────

/** How several helpers stand, in a few words: "2 working", "1 finished, 1 failed". */
export function standing(helpers: HelperView[]): string {
  const order: State[] = ["waiting", "running", "failed", "stopped", "queued", "done"]
  const word: Partial<Record<State, string>> = { waiting: "waiting for your answer", queued: "not started" }
  return order.flatMap(s => { const n = helpers.filter(h => h.state === s).length; return n ? [`${helpers.length > 1 ? n + " " : ""}${word[s] ?? STATE[s].word}`] : [] }).join(", ")
}
/** One row for each helper. What a row says of the task is where it differs from the others' tasks. */
export function helperNodes(helpers: HelperView[]): TreeNode[] {
  const tasks = distinct(helpers.map(h => h.task))
  return helpers.map((h, i) => ({ key: h.key, state: h.state, name: h.name, detail: h.model && h.model !== "default" ? h.model : undefined, note: h.error ?? tasks[i], right: span(h.elapsedMs) }))
}

/** The width of the picture a row of the conversation begins with, and of the space after it. */
export const MARK_W = 2
/** Under a row's first line: the line that hangs off it, and the indent of what is under that. */
export const HANG = "  └ ", UNDER = "    "
/**
 * What another model was asked for, by how its task begins, in the words of its row. A row says what it is in
 * words and begins with a plain mark in a colour: pictures in that place read as a toy and made the app look childish.
 */
export function askedFor(task: string): { words: string; roguescientist: boolean } {
  return /^A check is wanted/.test(task) ? { words: "to check a claim", roguescientist: true }
    : /^It is your turn/.test(task) ? { words: "to take a turn at the work", roguescientist: true }
    : /^A second opinion is wanted/.test(task) ? { words: "for ideas", roguescientist: true }
    : { words: "for help", roguescientist: false }
}
/** Who works on a path, in one word: the model it was given ("gpt-6.2-astra"), or the agent's short name when none was named. */
export const pathAgent = (name: string, model?: string) => (model && model !== "default" ? model : agentMark(name).short)
const rowInner = (width: number) => Math.max(10, width - 2 - MARK_W - 1)
const pressed = (onPress?: () => void) => (onPress ? { onMouseDown: (e: any) => { if (e.button === 0) { e.stopPropagation(); onPress() } } } : {})

/**
 * An agent asked other agents for help: one row that says so, and a line for each of them with how it stands.
 * Opened, every task word for word. What they do is in their own conversations, beside this one.
 */
export function DelegationCard({ id, delegation, width, open, selected, onPress }: {
  id?: string; delegation: Delegation; lead?: { name: string; detail?: string }; width: number; open: boolean; selected?: boolean; onPress?: () => void
}) {
  const c = useTheme()
  const inner = rowInner(width), { helpers } = delegation
  // Research paths are named as the agent that leads named them, with the model each was given: "Asked 2 agents for
  // help · GPT via Codex · finished" twice over hid which approach ran on which model (a live run, 2026-12-07).
  const paths = helpers.filter(h => h.path).length
  // "Started" only of what did start: a request that nothing came of read as paths at work (a live run, 2026-12-07)
  const began = helpers.some(h => h.state !== "queued")
  const head = paths && paths === helpers.length ? (began ? (paths === 1 ? "Started a research path" : `Started ${paths} research paths, side by side`) : (paths === 1 ? "Asked for a research path" : `Asked for ${paths} research paths, side by side`))
    : helpers.length === 1 ? `Asked ${helpers[0]!.name} for help` : `Asked ${helpers.length} agents for help`
  const named = (h: HelperView) => h.path ? `${h.path} · ${pathAgent(h.name, h.model)}` : helpers.length > 1 ? h.name : ""
  return <box id={id} flexShrink={0} marginTop={1} paddingLeft={2} paddingRight={1} backgroundColor={selected ? c.raised : undefined} {...pressed(onPress)}>
    <text wrapMode="none" selectable={false}><span fg={c.agent}>{"↳ "}</span><span fg={c.text}>{fit(head, inner)}</span></text>
    {helpers.map((h, i) => <text key={h.key} wrapMode="none" selectable={false}>
      <span fg={c.border}>{i ? UNDER : HANG}</span>
      <span fg={h.state === "failed" ? c.error : c.faint}>{fit([named(h), STATE[h.state].word, h.elapsedMs && h.elapsedMs >= 1000 ? span(h.elapsedMs) : "", i === helpers.length - 1 ? (open ? "close" : "open") : ""].filter(Boolean).join(" · "), inner - 2)}</span>
    </text>)}
    {open ? helpers.map(h => <box key={h.key} flexShrink={0} marginTop={1} paddingLeft={MARK_W + 2}>
      <text fg={c.muted} attributes={BOLD} wrapMode="none" selectable={false}>{fit(`Task for ${h.name}`, inner - 2)}</text>
      {wrapText(h.task, inner - 2).map((row, i) => <text key={i} fg={c.text} wrapMode="none">{row || " "}</text>)}
    </box>) : null}
  </box>
}

// ── the task a helper was handed ────────────────────────────────────────────────────────────────────────────────

/** The task this conversation was started with, by Rogue Scientist or another agent: what was asked, and its first rows; the rest is one key away. */
export function TaskCard({ id, from, task, width, open, selected, onPress }: { id?: string; from?: string; task: string; ts: number; width: number; open: boolean; selected?: boolean; onPress?: () => void }) {
  const c = useTheme()
  const inner = rowInner(width), asked = askedFor(task)
  const head = asked.roguescientist ? `${from ?? "Another agent"} asks ${asked.words}` : `Task from ${from ?? "another agent"}`
  const rows = wrapText(task, inner - 2), shown = open ? rows : rows.slice(0, 3)
  return <box id={id} flexShrink={0} marginTop={1} paddingLeft={2} paddingRight={1} backgroundColor={selected ? c.raised : undefined} {...pressed(onPress)}>
    <text wrapMode="none" selectable={false}><span fg={c.agent}>{"↳ "}</span><span fg={c.text} attributes={BOLD}>{fit(head, inner)}</span></text>
    {shown.map((row, i) => <text key={i} fg={c.muted} wrapMode="none">{UNDER + (row || " ")}</text>)}
    {rows.length > 3 ? <text fg={c.faint} wrapMode="none" selectable={false}>{UNDER + (open ? "▾ fewer" : `▸ ${rows.length - 3} more lines`)}</text> : null}
  </box>
}

// ── the results that came back ──────────────────────────────────────────────────────────────────────────────────

/**
 * What the helpers answered, carried back by Rogue Scientist: a row for each that says who was asked for what, and under it
 * how that ended. Opened, every reply in full. These are the helpers' own reports, and the opened row says so.
 */
export function ResultsCard({ id, rows, extra, delegation, width, open, selected, onPress, cwd }: {
  id?: string; from?: string; rows: ReportRow[]; extra: string[]; delegation?: Delegation; ts: number; width: number; open: boolean; selected?: boolean; onPress?: () => void; cwd?: string
}) {
  const c = useTheme()
  const inner = rowInner(width)
  // Paths that all answered are one row until it is opened: the request above it names each of them already, and a
  // row and a blank line for each said the same a second time, round after round.
  const paths = delegation?.helpers.length === rows.length && rows.length > 1 && delegation.helpers.every(h => h.path) && rows.every(r => r.status === "finished" && r.reply) && !extra.length
  if (paths && !open) return <box id={id} flexShrink={0} paddingLeft={2} paddingRight={1} backgroundColor={selected ? c.raised : undefined} {...pressed(onPress)}>
    <text wrapMode="none" selectable={false}><span fg={c.border}>{HANG}</span><span fg={c.faint}>{fit(`${rows.length === 2 ? "both" : `all ${rows.length}`} reported back · open`, inner - 2)}</span></text>
  </box>
  return <box id={id} flexShrink={0} marginTop={1} paddingLeft={2} paddingRight={1} backgroundColor={selected ? c.raised : undefined} {...pressed(onPress)}>
    {rows.map((r, i) => {
      const asked = askedFor(r.task), bad = r.status === "failed", who = agentMark(r.name)
      const state = bad ? `failed${r.error ? ": " + r.error : ""}` : r.status === "stopped" ? "stopped" : r.reply ? "answered" : "sent no reply"
      const reply = localLinks(r.reply, cwd)
      // the rows of a report are in the order the agents were asked in, which is the order of the request's own rows
      const on = delegation?.helpers.length === rows.length ? delegation.helpers[i] : undefined
      const what = on?.path ? ` · path ${on.path}${on.model && on.model !== "default" ? ` · ${on.model}` : ""}` : ` was asked ${asked.words}`
      return <box key={i} flexShrink={0} marginTop={i ? 1 : 0}>
        <text wrapMode="none" selectable={false}><span fg={bad ? c.error : who.color}>{(bad ? "✗" : who.glyph) + " "}</span><span fg={who.color} attributes={BOLD}>{who.short}</span><span fg={c.text}>{fit(what, Math.max(4, inner - who.short.length))}</span></text>
        {wrapText(state + (reply ? (open ? " · close" : " · open") : ""), inner - 2).map((line, k) => <text key={k} wrapMode="none" selectable={false}><span fg={c.border}>{k ? UNDER : HANG}</span><span fg={bad ? c.error : c.faint}>{line}</span></text>)}
        {open && reply ? <box paddingLeft={MARK_W + 2} flexShrink={0} marginTop={1}><Markdown content={reply} /></box> : null}
      </box>
    })}
    {extra.map((line, i) => <text key={`x${i}`} fg={c.warn} wrapMode="word">{"! " + line}</text>)}
    {open && rows.some(r => r.reply) ? <box paddingLeft={MARK_W + 2} flexShrink={0} marginTop={1}><text fg={c.faint} wrapMode="word" selectable={false}>These are the agents' own reports. Nobody has checked them.</text></box> : null}
  </box>
}

// ── an agent's plan ─────────────────────────────────────────────────────────────────────────────────────────────

/** How many of a plan's steps are done, in words. */
export const planCount = (steps: Step[]) => `${steps.filter(s => s.state === "done").length} of ${steps.length} done`
/** The plan an agent keeps for itself, as it last wrote it. Its steps and their states are the agent's own. */
export function PlanCard({ id, steps, width, live }: { id?: string; steps: Step[]; width: number; live?: boolean }) {
  return <Card id={id} kind="muted" glyph="∴" title="Plan" note="as the agent last wrote it" right={planCount(steps)} width={width}>
    <Checklist items={steps} width={cardInner(width)} live={live} />
  </Card>
}

// ── what a turn did ─────────────────────────────────────────────────────────────────────────────────────────────

/** Names in a line: the first three, then how many more. */
const named = (names: string[]) => (names.length <= 3 ? names.join(", ") : `${names.slice(0, 3).join(", ")} and ${names.length - 3} more`)
/** What a turn did, in the fewest words that say it: only what was counted, and nothing for what did not happen. */
export function outcomeLine(o: Outcome): string {
  const subagents = o.subagents ?? []
  return [
    o.commands ? count(o.commands, "command") + (o.failed ? ` (${o.failed} failed)` : "") : "",
    o.lookups ? count(o.lookups, "lookup") : "",
    // the subagents the agent started by itself, and how much of the work was theirs
    subagents.length ? `${count(subagents.length, "subagent")}: ${named(subagents)}${o.theirs ? `; ${o.theirs} of ${count(o.commands, "command")} theirs` : ""}` : "",
    o.helpers ? count(o.helpers, "agent") + " asked" : "",
    o.files.length ? count(o.files.length, "file") + " changed" : "",
    // a tool the agent never said the end of is neither a success nor a failure
    o.unreported ? `${count(o.unreported, "tool")} with no report` : "",
  ].filter(Boolean).join(" · ")
}

const CHANGE: Record<FileChange["change"], { glyph: string; tone: "good" | "agent" | "error"; word: string }> = {
  created: { glyph: "+", tone: "good", word: "new" }, modified: { glyph: "±", tone: "agent", word: "modified" }, deleted: { glyph: "−", tone: "error", word: "removed" },
}
/** How many lines went in and out of a file, as a row of the turn card says it. */
export const lineCounts = (f: FileChange) => [f.added ? `+${f.added}` : "", f.removed ? `−${f.removed}` : ""].filter(Boolean).join(" ")
/**
 * The files a turn's edits changed, a row each: a new file reads "new +41", a removed one "removed −18". The end of a
 * path is the file's name, so that is the end that stays when the row is narrow.
 */
function TurnFiles({ files, width, max }: { files: FileChange[]; width: number; max: number }) {
  const c = useTheme()
  const shown = files.slice(0, max), w = (s: string) => Bun.stringWidth(s)
  const statW = Math.max(0, ...shown.map(f => w(lineCounts(f))))
  const pathW = Math.max(8, Math.min(Math.max(...shown.map(f => w(f.path)), 8), width - 2 - 10 - (statW ? statW + 2 : 0)))
  const keepWord = width >= pathW + 2 + 10 + (statW ? statW + 2 : 0)
  return <box flexShrink={0}>
    {shown.map((f, i) => {
      const path = w(f.path) <= pathW ? f.path : "…" + [...f.path].slice(-(pathW - 1)).join("")
      const said = keepWord ? [CHANGE[f.change].word.padEnd(8), lineCounts(f)].join("  ").trimEnd() : lineCounts(f) || CHANGE[f.change].word
      return <text key={i} wrapMode="none">
        <span fg={c[CHANGE[f.change].tone]}>{CHANGE[f.change].glyph + " "}</span>
        <span fg={c.text}>{padTo(path, pathW)}</span>
        {said ? <span fg={c.muted}>{"  " + said}</span> : null}
      </text>
    })}
    {files.length > shown.length ? <text fg={c.faint} wrapMode="none" selectable={false}>{`… ${files.length - shown.length} more`}</text> : null}
  </box>
}
/** The files a turn's edits changed: one row that says how many and which, and opens to each with what went in and out. */
export function ChangedRow({ files, width }: { files: FileChange[]; width: number }) {
  const c = useTheme()
  const [open, setOpen] = useState(false)
  const inner = rowInner(width)
  if (!files.length) return null
  const names = files.map(f => [f.path.split("/").pop(), lineCounts(f)].filter(Boolean).join(" ")).join(" · ")
  return <box flexShrink={0} marginTop={1} paddingLeft={2} paddingRight={1} onMouseDown={(e: any) => { if (e.button === 0) { e.stopPropagation(); setOpen(v => !v) } }}>
    <text wrapMode="none" selectable={false}><span fg={c.agent}>{"± "}</span><span fg={c.text}>{`Changed ${files.length} ${files.length === 1 ? "file" : "files"}`}</span></text>
    {open ? <box paddingLeft={MARK_W + 2} flexShrink={0}><TurnFiles files={files} width={inner - 2} max={12} /></box>
      : <text wrapMode="none" selectable={false}><span fg={c.border}>{HANG}</span><span fg={c.faint}>{fit(names, Math.max(4, inner - 9)) + " · open"}</span></text>}
  </box>
}
/**
 * Under the last answer of a turn that did something: how long it took, what it ran, whom it asked, the subagents it
 * started, which files its edits left changed and which its commands wrote. It is a count of what happened, not a
 * judgement of how well it went.
 */
/** How many files a "Written by commands: …" line names: each file is one, "12 new files in runs/" is twelve, "and 3 more files" is three. */
export function writtenCount(text: string): number {
  return text.replace(/^Written by commands:\s*/, "").split(/,\s*/).filter(p => p.trim()).reduce((n, p) => n + Number(/^(?:and )?(\d+) (?:more|new|changed|removed)\b/.exec(p.trim())?.[1] ?? 1), 0)
}
export function OutcomeCard({ outcome, width, open = false, bare = false }: { outcome: Outcome; width: number; /** The files its commands wrote are named from the start. */ open?: boolean; /** What the turn took is said in the line of its work: only the files it changed are listed here. */ bare?: boolean }) {
  const c = useTheme()
  const inner = cardInner(width)
  // the files the turn's commands wrote are a count on the rule, and a click away: named in full under every turn,
  // they took as many rows as a paragraph of the answer
  const [listed, setListed] = useState(open)
  const wrote = outcome.written ? writtenCount(outcome.written.text) : 0
  // a turn that took no time to speak of does not say "0s"
  // A rule across the pane closes the turn and says what it took: where one turn ends and the next request begins is
  // then seen without reading. It was a band of its own, the third at the end of every turn.
  const said = ["This turn", outcomeLine(outcome), outcome.elapsedMs >= 1000 ? span(outcome.elapsedMs) : "", wrote ? `${wrote} ${wrote === 1 ? "file" : "files"} written ${listed ? "▾" : "▸"}` : ""].filter(Boolean).join(" · ")
  const room = Math.max(8, width - 3), fill = room - Bun.stringWidth(said) - 4, fits = fill >= -1
  if (bare) return outcome.files.length ? <box flexShrink={0} marginTop={1} paddingLeft={2} paddingRight={1}><TurnFiles files={outcome.files} width={inner} max={6} /></box> : null
  return <box flexShrink={0} marginTop={1} paddingLeft={2} paddingRight={1} onMouseDown={wrote ? (e: any) => { if (e.button === 0) { e.stopPropagation(); setListed(v => !v) } } : undefined}>
    {fits ? <text wrapMode="none" selectable={false}><span fg={c.border}>{"── "}</span><span fg={outcome.failed ? c.warn : c.muted}>{said}</span>{fill > 0 ? <span fg={c.border}>{" " + "─".repeat(fill)}</span> : null}</text>
      // in a narrow pane the counts take the rows they need, and the rule is left out
      : wrapText(said, room).map((row, i) => <text key={i} fg={outcome.failed ? c.warn : c.muted} wrapMode="none" selectable={false}>{row}</text>)}
    {outcome.files.length ? <TurnFiles files={outcome.files} width={inner} max={6} /> : null}
    {/* what the turn's commands wrote, found in the directory: the edits above are what the agent reported */}
    {/* broken at spaces here: the terminal's own wrapping ended a row with "roguescientist-score." and began the next with "jsonl" */}
    {outcome.written && listed ? wrapText(outcome.written.text, room).map((row, i) => <text key={i} fg={c.faint} wrapMode="none">{row}</text>) : null}
  </box>
}
