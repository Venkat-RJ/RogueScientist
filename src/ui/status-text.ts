import { nameRows, nameWidth } from "./kit/welcome-art"
import type { Item, PermissionMode } from "../core/types"
import { chordLabel } from "./context"
import { crop, fitParts } from "./primitives"
import { wrapLine } from "./request-text"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { rogueScientistHome } from "../store/paths"
import { toolSaid } from "./kit/acts"

const SEP = "  ·  "

/**
 * The key hints at the right end of the status bar, for the room there is. The menu that leads to every command and the way to
 * help are what a newcomer needs, so those two are the last to go; the others are dropped first, from the right.
 * With a shell in the focused pane the bar says so: the shell takes every key but the menu key and the function keys.
 */
export function statusHints(room: number, keys: Record<string, string | undefined>, opts: { terminal?: boolean } = {}): string {
  const hint = (action: string, word: string) => `${chordLabel(keys[action])} ${word}`
  const leader = hint("leader", "menu"), help = hint("help", "help")
  const optional = opts.terminal ? [] : [hint("palette", "commands"), hint("sessions", "conversations"), hint("models", "model"), hint("inbox", "inbox")]
  const tries = [
    ...(opts.terminal ? [["Terminal has the keyboard", leader, help]] : []),
    ...Array.from({ length: optional.length + 1 }, (_, dropped) => [leader, ...optional.slice(0, optional.length - dropped), help]),
    [help],
  ]
  return tries.map(parts => parts.join(SEP)).find(text => Bun.stringWidth(text) <= room) ?? ""
}

/**
 * The left end of the status bar, for the room there is. What is unusual about the tab is what must stay: that agents may
 * edit without asking, that a pane is maximized and the others are behind it. So whole parts give way, the directory first,
 * then the key that restores, then the number of panes; nothing is cut in the middle of a word while a shorter form fits.
 */
/** What each permission mode means, for Settings and the command list. */
export const MODE_HELP: Record<PermissionMode, string> = {
  "allow-all": "agents edit and run commands without asking",
  ask: "you confirm every edit and command",
  "accept-edits": "file edits are allowed without asking, commands still ask",
  "read-only": "agents may only read",
}
/** How the status bar names the mode of the conversation in focus. `ask` is the quiet one and is not named. */
export const MODE_SAID: Record<PermissionMode, string> = { "allow-all": "allow-all: agents do not ask", ask: "ask", "accept-edits": "accept-edits", "read-only": "read-only" }

/**
 * Which allowances the status bar says. A limit reached or nearly reached, of any agent, is `urgent`: it comes first
 * and is kept in every width. `calm` is the allowance of the agent in focus (or, with no agent in focus, the first
 * known) when it is not that one: a limit of another agent no longer puts it off the bar. On run sr2 (2026-12-17)
 * "GPT via Codex limit reached" stood there for hours, while the Gemini lead's own windows were said nowhere.
 */
export function allowancesSaid<A extends { id: string; urgent: boolean }>(all: A[], inFocus: string | undefined): { urgent?: A; calm?: A } {
  const urgent = all.find(a => a.urgent && a.id === inFocus) ?? all.find(a => a.urgent)
  const own = all.find(a => a.id === inFocus)
  const calm = own ? (own.urgent ? undefined : own) : urgent ? undefined : all[0]
  return { ...(urgent ? { urgent } : {}), ...(calm ? { calm } : {}) }
}

export function statusInfo(room: number, p: { dir: string; panes?: string; zoom?: { long: string; short: string }; mode?: string; limit?: string; limitShort?: string }): string {
  const join = (...parts: Array<string | undefined>) => parts.filter(Boolean).join(SEP)
  const forms = [
    // how much of an agent's allowance is used changes as agents work, and the directory does not: the directory
    // gives way first, then every window of the allowance but its most used (while it is not pressing; then the
    // caller keeps it apart), then the allowance
    join(p.dir, p.panes, p.zoom?.long, p.mode, p.limit),
    join(p.panes, p.zoom?.long, p.mode, p.limit),
    join(p.panes, p.zoom?.long, p.mode, p.limitShort ?? p.limit),
    join(p.panes, p.zoom?.long, p.mode),
    join(p.panes, p.zoom?.short, p.mode),
    join(p.zoom?.short, p.mode),
    join(p.mode) || join(p.zoom?.short),
  ].filter(Boolean)
  return forms.find(text => Bun.stringWidth(text) <= room) ?? forms[forms.length - 1] ?? ""
}

/** A length of time in its two largest units, the second left out when it is nothing: "52s", "6m 52s", "20m", "1h 2m". */
export function span(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000))
  const two = (a: number, x: string, b: number, y: string) => (b ? `${a}${x} ${b}${y}` : `${a}${x}`)
  if (sec < 60) return `${sec}s`
  const min = Math.floor(sec / 60)
  if (min < 60) return two(min, "m", sec % 60, "s")
  const h = Math.floor(min / 60)
  return h < 24 ? two(h, "h", min % 60, "m") : two(Math.floor(h / 24), "d", h % 24, "h")
}

/** Nothing from an agent for this long, while no tool of its runs, is said. */
export const QUIET_MS = 60_000
/** Nothing from it for this long, while no tool runs, is shown as a possible stall. */
export const STALL_MS = 180_000

type Tool = Extract<Item, { kind: "tool" }>
const isTool = (i: Item): i is Tool => i.kind === "tool"
/** What a command is for, in the agent's own words, when it said: Claude Code gives each command a `description`. */
export function purposeOf(item: Tool): string {
  const input = item.input && typeof item.input === "object" ? (item.input as Record<string, unknown>) : {}
  return item.toolKind === "exec" && typeof input.description === "string" ? input.description.replace(/\s+/g, " ").trim() : ""
}
/**
 * A call's title without the name of the subagent whose call it is, where the title begins with it ("↳ sweep_a: make",
 * as Codex titles one). The row and the status line say that name themselves, and once is enough.
 */
export function titleOf(item: Tool): string {
  const prefix = item.by ? `↳ ${item.by}` : ""
  if (!prefix || !item.title.startsWith(prefix)) return item.title
  return item.title.slice(prefix.length).replace(/^:?\s+/, "") || item.title
}
/**
 * A command as a row shows it: a program named by its whole path is named by its file, and the person's home is "~".
 * "/Users/me/project/.venv/bin/python train.py" leaves no room for what is run; where the program lives is in the
 * opened row, which shows the command as it was.
 */
export function calmCommand(text: string, home = process.env.HOME ?? "", command?: string): string {
  // settings a command is started with (THREADS=1 python ...) come before what is run, and are not what is run
  let short = text.replace(/(^|[;&|(↵]\s*)(?:[A-Za-z_][A-Za-z0-9_]*=(?:"[^"]*"|'[^']*'|[^\s"']*)\s+)+(?=[^\s=]+(?:\s|$))/g, "$1")
  short = short.replace(/(^|[;&|(↵]\s*)(?:~|\$HOME)?(?:\/[^\s\/'"]+)+\/([^\s\/'"]+)(?=\s|$)/g, "$1$2")
  // Rogue Scientist's own commands, which an agent runs through a variable that holds where Rogue Scientist is: "$D" compute wait "$j"
  // is "roguescientist compute wait $j". The quotes of the shell around a lone variable say nothing to a person, and neither
  // does what the shell is told to do when a command fails.
  short = short.replace(/(^|[;&|(↵]\s*)"?\$\{?[A-Za-z_]\w*\}?"?(?=\s+(?:compute|research)\s)/g, "$1roguescientist")
  short = short.replace(/"(\$\{?[A-Za-z_]\w*\}?)"/g, "$1").replace(/^set -[A-Za-z]+(?:\s+(?:-o\s+)?pipefail)?\s*(?:;|&&|↵)\s*(?=\S)/, "")
  // a script handed to a program inline: its first words ("from hashlib imp…") say nothing, what it is given to does
  const here = HERE.exec(short)
  if (here && here[1]!.trim()) {
    const n = command ? inlineLines(command, here[3]!) : 0
    short = `${here[1]!.replace(/\s+-$/, "")} · ${n ? `${n} ${n === 1 ? "line" : "lines"}` : "text"} given inline`
  }
  return home.length > 1 ? short.replaceAll(home, "~") : short
}
/** A command whose first line ends in a here-document: what comes before the mark, and the word that ends the text. */
const HERE = /^([^↵\n]*?)\s*<<-?\s*(['"]?)([A-Za-z_]\w*)\2[^↵\n]*(?:↵|\n|…|$)/
/** How many lines a here-document holds: those after the line that opens it, up to the line that is its closing word. */
function inlineLines(command: string, word: string): number {
  const lines = command.split("\n")
  const from = lines.findIndex(l => l.includes("<<"))
  if (from < 0) return 0
  const to = lines.findIndex((l, i) => i > from && l.trim() === word)
  return (to < 0 ? lines.length : to) - from - 1
}
/**
 * A call's title as its row shows it. A command that ended well and was one of Rogue Scientist's own says what it did
 * to the run or what it read of it (src/ui/kit/acts.ts); any other command is made calm; anything else is as it is.
 */
const jobNames = new Map<string, string | undefined>()
/** The name the agent gave a job of Rogue Scientist's (compute submit --name), by the job's id; undefined when it has none on record. */
function jobNameOf(id: string): string | undefined {
  if (jobNames.has(id)) return jobNames.get(id)
  let name: string | undefined
  try { const said = JSON.parse(readFileSync(join(rogueScientistHome(), "compute", "jobs", id, "record.json"), "utf8")).name; if (typeof said === "string" && said.trim()) name = said.trim() } catch { /* no record: the job is spoken of without a name */ }
  // a job that has no record yet may get one: only a name that was found is kept
  if (name) jobNames.set(id, name)
  return name
}
/**
 * A command that is about one of Rogue Scientist's own jobs, in words, with the job by its name: "waiting for job: Optimal
 * packing splices". As the shell had it ("roguescientist compute wait job-70074e5a9c364d5a --seconds 90; $D co") it told the
 * person nothing, and stood there twice, in the row and in the status line.
 */
export function jobWords(command: string): string | undefined {
  const verbs = [...command.matchAll(/(?:\broguescientist|\$\{?[A-Za-z_]\w*\}?)\s+compute\s+(submit|wait|status|logs|result|cancel|jobs|resources)\b/g)].map(m => m[1]!)
  if (!verbs.length) return undefined
  const id = /\bjob-[0-9a-f]{6,}\b/.exec(command)?.[0]
  const named = /--name\s+(?:'([^']+)'|"([^"]+)"|(\S+))/.exec(command)
  const name = named ? named[1] ?? named[2] ?? named[3] : id ? jobNameOf(id) : undefined
  const what = verbs.includes("submit") ? "starting job" : verbs.includes("wait") ? "waiting for job" : verbs.includes("cancel") ? "stopping job"
    : verbs.some(v => v === "status" || v === "logs" || v === "result") ? "checking job" : verbs.includes("jobs") ? "listing jobs" : "checking this machine"
  return name ? `${what}: ${name}` : what
}
export const shownTitle = (item: Tool) => (item.toolKind === "exec" ? toolSaid(item)?.title ?? jobWords(item.command ?? titleOf(item)) ?? calmCommand(titleOf(item), undefined, item.command) : titleOf(item))
/** A subagent or a background command whose last report says it runs, on a row that was not closed off: as far as anyone knows, it runs. */
export const runsOn = (t: Tool, what: "subagent" | "job") => t[what]?.state === "running" && t.status !== "cancelled" && t.status !== "unreported"
const several = (n: number, one: string, many = one + "s") => `${n} ${n === 1 ? one : many}`

/**
 * What an agent is doing in the turn under way, said after "Working 6m 52s · Esc to stop": the command or tool that
 * runs (the latest, how long, how many more, and how long it has printed nothing when that is a while), the subagents
 * it waits on, a command it left running in the background, that it is writing or thinking, or how long nothing has
 * come from it. `stalled` when nothing has come for STALL_MS and no tool of its runs: the model may have stopped
 * answering. Nothing when there is nothing to add.
 *
 * A command's quiet is its own: an agent that checks on a command in the background (Codex does, about once a
 * minute) is heard from while the command prints nothing.
 */
export function doingNow(items: Item[], o: {
  now: number; heardAt?: number; agent: string; quietLimitMs?: number
  /** Where the entries of the agent's current process begin: what an earlier process left in the background ended with it. */
  from?: number
}): { text: string; stalled: boolean } | undefined {
  let from = items.length
  while (from > 0 && !(items[from - 1]!.kind === "user")) from--
  const turn = items.slice(from)
  const quiet = o.heardAt !== undefined ? o.now - o.heardAt : 0
  const running = turn.filter((i): i is Tool => isTool(i) && i.status === "running")
  // The subagents it started that are at work. Its own commands come first; a call that only waits for them (Claude
  // Code's Task, Codex's wait) or that is one of theirs is said as their work.
  const subagents = turn.filter(isTool).filter(t => runsOn(t, "subagent"))
  const own = subagents.length ? running.filter(t => !t.by && !t.subagent && t.toolKind !== "agent") : running
  const theirs = running.filter(t => t.by)
  const working = subagents.length ? `${several(subagents.length, "subagent")} working` : ""
  const said = (t: Tool, many: Tool[]) => {
    const jobSaid = t.toolKind === "exec" ? jobWords(t.command ?? titleOf(t)) : undefined
    const what = jobSaid ?? (t.toolKind === "exec" ? `running ${shownTitle(t)}` : titleOf(t))
    const more = many.length > 1 ? ` (and ${many.length - 1} more)` : ""
    // An agent that does not pass a command's output on while it runs (Claude Code) says now and then that it still
    // runs: then how long it has said nothing is told, and not that nothing was printed, which nobody can know.
    const reports = t.reportedAt !== undefined && t.outputAt === undefined
    const since = t.runningSince ?? t.ts
    const still = o.now - (reports ? t.reportedAt! : t.outputAt ?? since)
    const silent = still < 2 * QUIET_MS ? "" : reports ? `, no word on it for ${span(still)}` : `, no output for ${span(still)}`
    const long = o.now - since
    return `${what}${long >= 5000 ? ` for ${span(long)}` : ""}${more}${silent}`
  }
  if (own.length) return { text: said(own[own.length - 1]!, own) + (working ? `; ${working}` : ""), stalled: false }
  if (working) return { text: working + (theirs.length ? `, ${theirs[theirs.length - 1]!.by} ${said(theirs[theirs.length - 1]!, theirs)}` : ""), stalled: false }
  // when Rogue Scientist will stop the turn, if nothing comes, is said once it may matter
  const until = o.quietLimitMs && quiet >= STALL_MS ? `; Rogue Scientist stops the turn at ${span(o.quietLimitMs)}` : ""
  const nothing = quiet >= QUIET_MS ? `nothing from ${o.agent} for ${span(quiet)}${until}` : ""
  // a command it left running in the background, in its own words for it when it gave any: "training in the background, 4m"
  const jobs = items.slice(o.from ?? 0).filter(isTool).filter(t => runsOn(t, "job"))
  if (jobs.length) {
    const job = jobs[jobs.length - 1]!, long = o.now - (job.job!.startedAt ?? job.runningSince ?? job.ts)
    const text = `${purposeOf(job) || job.title} in the background${long >= 5000 ? `, ${span(long)}` : ""}${jobs.length > 1 ? ` (and ${jobs.length - 1} more)` : ""}`
    return { text: nothing ? `${text}; ${nothing}` : text, stalled: quiet >= STALL_MS }
  }
  if (nothing) return { text: nothing, stalled: quiet >= STALL_MS }
  const tail = turn[turn.length - 1]
  if (tail?.kind === "assistant" && tail.streaming) return { text: "writing", stalled: false }
  if (tail?.kind === "reasoning" && tail.streaming) return { text: "thinking", stalled: false }
  return undefined
}

/**
 * The row between a conversation and its message box, for the room there is. On the left: what the agent is doing
 * or needs, or the keys that work here. On the right: how full the context is, or that there is more below.
 * What gives way, in this order: the count of output tokens, then a key hint in whole parts, then the context
 * count beside something the row has to say. A key hint is whole keys or nothing: half a hint names no key. To
 * keep its first key whole the context count gives up its word ("1.4k / 200k"); after that the hint is left out.
 */
export function conversationStatus(room: number, o: {
  /** What the row says on the left. */
  status: string
  /** It says what the agent is doing or needs: nothing on the row outranks it. */
  urgent: boolean
  /** It only names keys. */
  hint: boolean
  /** "1.4k / 200k context", or nothing when the agent reports none. */
  context: string
  /** "180 out", or nothing. */
  out: string
  /** Ways of saying there is more below, longest first. None at the end of the conversation. */
  cues: string[]
}): { left: string; right: string; cue: boolean } {
  const cols = Bun.stringWidth
  const { status, urgent, hint, cues } = o
  const all = [o.context, o.out].filter(Boolean).join(" · ")
  const wide = all && cols(status) + cols(all) + (status ? 1 : 0) <= room ? all : o.context
  // in the narrowest panes the count alone is wider than the row: then the figures without the word, or nothing
  const figures = o.context.replace(/ context$/, ""), first = status.split(" · ")[0]!
  const fitting = [wide, figures].find(t => cols(t) <= room) ?? ""
  // beside a key hint the figures go without the word when that is what keeps the first key whole
  const usage = hint && fitting && cols(first) + 1 + cols(fitting) > room && cols(first) + 1 + cols(figures) <= room ? figures : fitting
  // a count stands beside a key hint whatever happens to the hint; beside anything else only when both are whole
  const showUsage = !!usage && (hint || !status || cols(status) + cols(usage) + 1 <= room)
  const beside = (t: string) => cols(status) + cols(t) + 1 <= room
  // it stands beside what the agent is doing; a hint that cannot stay whole next to it gives way to it
  const cue = !cues.length ? undefined : cues.find(beside) ?? (urgent ? cues[cues.length - 1] : cues.find(t => cols(t) <= room) ?? cues[cues.length - 1])
  const shown = cue && !urgent && !beside(cue) ? "" : status
  const right = cue ?? (showUsage ? usage : "")
  const avail = room - (right ? cols(right) + 1 : 0)
  const left = !shown ? "" : hint ? (cols(first) <= avail ? fitParts(shown.split(" · "), avail) : "") : crop(shown, Math.max(cue ? 4 : 10, avail))
  return { left, right, cue: !!cue }
}

/**
 * Rows left empty above what the welcome screen shows: a third of the rows it does not need, at every height, so
 * that it stands a little above the middle of a tall terminal as it does of a short one. (It used to stop at six
 * rows, which left a tall terminal with its content at the top and most of the screen empty under it.)
 */
export const welcomeTop = (height: number, used: number) => Math.max(0, Math.floor((height - used) / 3))

/** The name in solid block letters: its columns and rows. */
export const NAME_BLOCK = { cols: 66, rows: 5 }

/** What Rogue Scientist is, in one line under its name. */
export const TAGLINE = "An AI research lab running LLMs, CPUs, and GPUs across providers at once."
/** "S C I E N T I S T" and the space before the line beside it, where the name is in block letters. */
const BESIDE = "S C I E N T I S T".length + 5

/**
 * The line of what Rogue Scientist is, in a column `room` wide: whole where it fits, otherwise in two rows broken
 * before "across". `beside` is true where it fits on the row of "S C I E N T I S T" under the block letters.
 */
export function taglineRows(room: number): { beside: boolean; lines: string[] } {
  if (room >= BESIDE + TAGLINE.length) return { beside: true, lines: [TAGLINE] }
  if (room >= TAGLINE.length) return { beside: false, lines: [TAGLINE] }
  const at = TAGLINE.indexOf(" across")
  return { beside: false, lines: [TAGLINE.slice(0, at), TAGLINE.slice(at + 1)] }
}
/** The character at the two sizes the welcome screen uses, in columns and rows of text. Each of its pixels is two columns wide. */
export const ART = { medium: { cols: 24, rows: 16 }, small: { cols: 18, rows: 12 } }

export interface WelcomeShape {
  /** The column with the name, the message box and the conversations under it. */
  mainW: number
  /** The name in block letters six rows tall. Otherwise it is in small letters or plain text, as the pane allows. */
  block: boolean
  art: "medium" | "small" | undefined
  headH: number
  /** The message box has a row of air above and below what is typed. */
  roomy: boolean
  /** A row says where this is: the directory, its branch, what has changed. */
  here: boolean
}

/**
 * How the welcome screen is laid out in a pane too small for the stage (see `welcomeStage`), or one opened with a
 * summary to read before it is sent (`reviewing`): the rows of that pane go to the message. The message box is
 * what the screen is for, so the character is drawn small beside the name and never larger than the name can
 * balance.
 */
export function welcomeShape(width: number, height: number, art: boolean, reviewing = false): WelcomeShape {
  const mainW = Math.max(1, Math.min(width - 4, reviewing ? 88 : 104))
  const room = mainW - 2
  if (reviewing) return { mainW, block: false, art: undefined, headH: 2, roomy: false, here: false }
  const roomy = height >= 34, here = height >= 27
  if (art && height >= 44 && room >= ART.medium.cols + 4 + NAME_BLOCK.cols) return { mainW, block: true, art: "medium", headH: ART.medium.rows, roomy, here }
  if (height >= 30 && room >= NAME_BLOCK.cols) {
    const small = art && room >= ART.small.cols + 3 + NAME_BLOCK.cols
    // without the character, the rows of the line under the name, where it does not fit beside "S C I E N T I S T"
    const tag = taglineRows(room), under = tag.beside ? 0 : tag.lines.length
    return { mainW, block: true, art: small ? "small" : undefined, headH: small ? ART.small.rows : NAME_BLOCK.rows + 2 + under, roomy, here }
  }
  // a pane too small for the big letters: the name is ordinary text, and the character is there only when the rows can be spared
  const small = art && height >= 27 && width >= 64
  return { mainW, block: false, art: small ? "small" : undefined, headH: small ? ART.small.rows : 2, roomy, here }
}

/** The name as the stage writes it: one line of letters drawn in pixels. */
export const STAGE_NAME = "ROGUE SCIENTIST"
/** The smallest pane that has the board: the character beside the name, a card for each fact, and the conversations beside the keys. */
export const BOARD_MIN = { cols: 110, rows: 30 }
/** Columns at each side of the board. */
export const BOARD_MARGIN = 2
/** Columns of the character at so many rows: its picture is 742 by 800, and a cell is twice as tall as it is wide. */
export const mascotCols = (rows: number) => Math.round((rows * 2 * 742) / 800)
/** The width of the pill that says how Rogue Scientist stands, with its frame. */
export const PILL_W = " ● Ready to research ".length + 2
/** Rows of the keys card under its heading: as many as there are keys to show. */
export const KEY_ROWS = 10
/** Columns of the name: in letters of pixels at `size`, or in block letters at 0. */
export const nameCols = (size: number) => (size ? Math.round(nameWidth(STAGE_NAME) * size) : NAME_BLOCK.cols)

export interface WelcomeBoard {
  /** The cells of the character; none where it is turned off. */
  who?: { cols: number; rows: number }
  /** The size of the name's letters (1.5 or 1), or 0: block letters, the second word spaced out under them. */
  size: number
  /** Rows of the character and the name beside it. */
  headH: number
  /** Where the pill stands: at the top right beside the name, at the right of the line under the name where the name leaves no room beside it, or nowhere where neither has the room (the Agents card says the same). */
  pill: "beside" | "under" | "none"
  /** The message box shows an example under its question. */
  example: boolean
  /** The cards of facts with tiles and two lines (8 rows), or a heading and one line (4). */
  tall: boolean
  /** Rows of the conversations and of the keys under their headings; 0: no room for them. */
  list: number
  tip: boolean
  /** Empty rows above it all, and after the head, the message box, the cards and the conversations. */
  gaps: [number, number, number, number, number]
}

/**
 * The welcome screen as a board, in a pane with the room for it: the character and the name at the top, the
 * message box across the whole width, four cards of facts (the mode, the agents, the folder, compute), the
 * conversations beside the keys, and a tip. Nothing where the pane is smaller than `BOARD_MIN`: `welcomeShape`
 * lays that one out. `said` is how many rows stand under the cards for what is said only sometimes (no agent
 * yet, a warning, what was done in this folder before).
 *
 * What a short pane cannot hold goes in this order: the tip, the example in the message box, then the tiles of
 * the cards. The rows left over are shared out between the gaps.
 */
export function welcomeBoard(width: number, height: number, art: boolean, said = 0): WelcomeBoard | undefined {
  width = Math.floor(width); height = Math.floor(height)
  if (width < BOARD_MIN.cols || height < BOARD_MIN.rows) return undefined
  const inner = width - 2 * BOARD_MARGIN
  const rows = !art ? 0 : height >= 54 ? 19 : height >= 42 ? 13 : 10
  const who = rows ? { cols: mascotCols(rows), rows } : undefined
  const left = who ? who.cols + 3 : 0
  const size = height >= 42 && left + nameCols(1.5) <= inner ? 1.5 : left + nameCols(1) <= inner ? 1 : 0
  const nameH = size ? nameRows(size) : NAME_BLOCK.rows + 2
  const pill = left + nameCols(size) + 2 + PILL_W <= inner ? "beside" : left + TAGLINE.length + 2 + PILL_W <= inner ? "under" : "none"
  const headH = Math.max(who?.rows ?? 0, nameH + 1 + (pill === "under" ? 3 : 1))
  const wide = (inner - 6) / 4 >= 30
  const tries: Array<[boolean, boolean, boolean]> = [[true, true, true], [true, true, false], [false, true, false], [false, false, false]]
  for (let t = 0; t < tries.length; t++) {
    const [example, tallWanted, tip] = tries[t]!
    const tall = tallWanted && wide
    const fixed = headH + (example ? 6 : 5) + (tall ? 8 : 4) + said + (tip ? 3 : 0)
    const gaps: WelcomeBoard["gaps"] = [1, 1, 1, 1, tip ? 1 : 0]
    const room = height - fixed - gaps.reduce((a, b) => a + b, 0) - 3
    if (room < Math.min(6, KEY_ROWS) && t < tries.length - 1) continue
    const list = Math.max(0, Math.min(KEY_ROWS, room))
    let spare = height - fixed - gaps.reduce((a, b) => a + b, 0) - (list ? list + 3 : 0)
    // the rows left over: after the head, the message box and the cards first, then above it all and before the tip
    for (const i of [1, 2, 3, 0, 4, 1, 2, 3, 0, 4] as const) { if (spare <= 0) break; if (i === 4 && !tip) continue; gaps[i]++; spare-- }
    return { who, size, headH, pill, example, tall, list, tip, gaps }
  }
  return undefined
}

/**
 * Conversations that are one thing asked again, as one row: the latest, and how many more there are of it. `same`
 * gives what makes two rows one (nothing for a row that stands alone, as one that waits for an answer does).
 */
export function foldRepeats<T>(rows: T[], same: (row: T) => string | undefined): Array<T & { more: number }> {
  const out: Array<T & { more: number }> = [], at = new Map<string, number>()
  for (const r of rows) {
    const key = same(r), i = key === undefined ? undefined : at.get(key)
    if (i !== undefined) { out[i]!.more++; continue }
    if (key !== undefined) at.set(key, out.length)
    out.push({ ...r, more: 0 })
  }
  return out
}

/**
 * How the rows for conversations are shared between this directory and the others. `budget` counts every row of
 * the list, the names of the groups included. With both groups and too few rows for a row under each name, the
 * rows go to this directory.
 */
export function recentPlan(here: number, elsewhere: number, budget: number): { here: number; elsewhere: number; heads: 0 | 1 | 2 } {
  if (budget < 2 || here + elsewhere === 0) return { here: 0, elsewhere: 0, heads: 0 }
  if (!here || !elsewhere || budget < 4) { const n = Math.min(here || elsewhere, budget - 1); return { here: here ? n : 0, elsewhere: here ? 0 : n, heads: 1 } }
  const rows = budget - 2
  const e = Math.min(elsewhere, Math.max(1, Math.floor(rows / 3)))
  const h = Math.min(here, rows - e)
  return { here: h, elsewhere: Math.min(elsewhere, rows - h), heads: 2 }
}

/** The branch and the number of changed files, from `git status --porcelain --branch`. Nothing when that is not what the text is. */
export function gitFacts(porcelain: string): { branch: string; changed: number } | undefined {
  const lines = porcelain.split("\n").filter(l => l.length)
  const head = lines[0]
  if (!head?.startsWith("## ")) return undefined
  const name = head.slice(3)
  const branch = name.startsWith("No commits yet on ") ? name.slice(18) : name.startsWith("HEAD (no branch)") ? "no branch" : name.split("...")[0]!.trim()
  return { branch, changed: lines.length - 1 }
}

/**
 * How a conversation stands, in the marks the tab bar and the pane titles use. `kinds` are the kinds of what is
 * still open for it in the Inbox.
 */
export function standingOf(status: string, kinds: string[]): { glyph: string; tone: "warn" | "agent" | "error" | "good" | "faint"; said: string; short: string } {
  if (status === "waiting" || kinds.some(k => k === "permission" || k === "question" || k === "blocked")) return { glyph: "●", tone: "warn", said: "● Waiting for you", short: "waiting for you" }
  if (status === "working") return { glyph: "◐", tone: "agent", said: "◐ Working now", short: "working" }
  if (status === "error" || kinds.includes("failed")) return { glyph: "✗", tone: "error", said: "✗ Its last turn failed", short: "failed" }
  if (kinds.length) return { glyph: "✓", tone: "good", said: "✓ Finished since you last looked", short: "finished, not read" }
  return { glyph: "·", tone: "faint", said: "", short: "" }
}

/**
 * How many of the agents that were found the "Detected" row of the welcome screen has room to name: whole entries
 * from the first, then "+N" for the rest. None when not even one fits. The row then says how many there are:
 * a mark whose name the pane's edge has cut off says nothing.
 */
export function detectedShown(widths: number[], room: number, max = 5): number {
  for (let n = Math.min(widths.length, max); n > 0; n--) {
    const rest = widths.length - n
    const used = "Detected  ".length + widths.slice(0, n).reduce((sum, w, i) => sum + (i ? 5 : 2) + w, 0) + (rest ? 4 + String(rest).length : 0)
    if (used <= room) return n
  }
  return 0
}
/** What that row says when it can name none of them. */
export function detectedCount(n: number, room: number): string {
  const forms = [n === 1 ? "1 agent found" : `${n} agents found`, n === 1 ? "1 agent" : `${n} agents`]
  return forms.find(text => text.length <= room) ?? crop(forms[1]!, room)
}

/** What the command modes say about Esc: in the two that change the layout as you go, it ends the mode and keeps the change. */
export const modeEscape = (mode: string) => (mode === "resize" || mode === "move" ? "Esc done" : "Esc cancel")

/**
 * A message laid out for the bar. A message is there to be read, so it is not cut where it says what to do:
 * one that fits is a single row in the bar, and the key hints give way to it; a longer one is whole on the rows
 * above the bar, up to `max` of them.
 */
export function messageRows(text: string, width: number, max = 4): string[] {
  const w = Math.max(8, width - 2)
  const rows = text.split("\n").flatMap(line => wrapLine(line.trim(), w)).map(r => r.trimEnd()).filter(Boolean)
  if (rows.length <= max) return rows
  let last = ""
  for (const ch of rows.slice(max - 1).join(" ")) { if (Bun.stringWidth(last + ch) > w - 1) break; last += ch }
  return [...rows.slice(0, max - 1), last.trimEnd() + "…"]
}
