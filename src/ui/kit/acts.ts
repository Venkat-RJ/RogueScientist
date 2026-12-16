/**
 * What a command of an agent did to the run, in words.
 *
 * Most of what an agent runs is Rogue Scientist's own commands, several in one line of shell:
 * `"$R" compute submit --runtime local --minutes 8 --name "…" -- python3 …; "$R" compute jobs | tail -3`. As a row
 * that is a line of shell nobody reads at a glance, and in a real run two rows in three were such lines. Each of
 * those commands is a verb Rogue Scientist knows, so the row can say it: "Started a job on This Mac · 8 min".
 *
 * There are two kinds. An act changes the run: a job, a share of the machines, a direction, a file made ready to be
 * sent, a research path ended. A look only reads how the run stands: the jobs, the shares, the ideas, the goal. An
 * act is worth a row of its own and stays in sight after the turn; looks fold into one row and are not kept.
 *
 * Only what the command says is read here. Whether it ended well is the caller's to know: a row says an act as done
 * only for a command that ended well, and a command that failed is shown as it was written.
 */

import type { Item } from "../../core/types"

/** A place where a job runs, by the name the compute commands give it. */
export type Place = "local" | "kaggle" | "colab" | "hf"
/** The name a person knows each place by. */
export const PLACES: Record<Place, string> = { local: process.platform === "darwin" ? "This Mac" : "This computer", colab: "Google Colab", kaggle: "Kaggle", hf: "Hugging Face" }
/** That name inside a sentence: "on this Mac". */
export const placeName = (place: Place) => PLACES[place].replace(/^This /, "this ")
export type DidKind = "job" | "batch" | "share" | "asked" | "stop" | "ended" | "direction" | "aside" | "answered" | "idea" | "prepared" | "checked" | "question"
/** One thing a command did to the run. */
export interface Did {
  kind: DidKind
  /** How many times the command did it (a loop over named values starts a job for each). */
  times: number
  place?: Place
  /** A job: the minutes it was given. */
  minutes?: number
  /** What it was about: a job's name, a direction's, a path's, the idea. */
  about?: string
  /** A share: what was given, as the command names it ("local:3", "kaggle"). */
  given?: string[]
  /** A job: nothing the command printed names a job, so the row says it was asked for and not that it runs. */
  unseen?: boolean
}
export type Act = { look: string } | Did
export const isDid = (a: Act): a is Did => "kind" in a

/** The program: `roguescientist`, a path that ends in it, or a variable of the shell that holds where it is. */
const PROGRAM = String.raw`"?(?:\$\{?[A-Za-z_]\w*\}?|(?:[^\s"'` + "`" + String.raw`;|&()]*\/)?roguescientist)"?`
/** Its commands, the longer forms first. A variable counts as the program only before one of these words. */
const VERB = /^(compute\s+[a-z]+|research\s+[a-z]+|directions(?:\s+(?:add|aside|done)\b)?|path\s+end\b|paths?|goal|ideas|think|lines|spent|status)(?![\w-])/
const CALL = new RegExp(String.raw`(?:^|[\s;&|(` + "`" + String.raw`])` + PROGRAM + String.raw`[ \t]+(?=(?:compute|research|directions|paths?|goal|ideas|think|lines|spent|status)\b)`, "g")

const LOOKS: Array<[RegExp, string]> = [
  [/^compute (?:jobs|mine)$/, "jobs"], [/^compute (?:now|resources|runtimes)$/, "machines"], [/^compute shares$/, "shares"], [/^compute logs$/, "job logs"],
  [/^compute (?:status|wait|artifacts)$/, "a job"], [/^paths$/, "paths"], [/^path$/, "a path"], [/^goal$/, "the goal"], [/^ideas$/, "ideas"], [/^directions$/, "directions"],
  [/^lines$/, "lines of work"], [/^spent$/, "what was spent"], [/^status$/, "status"], [/^research kaggle$/, "Kaggle"],
]
/** Programs that only pass on or cut what another printed: a command made of looks and these is still a look. */
const FILTERS = new Set(["grep", "egrep", "rg", "tail", "head", "cut", "sed", "awk", "sort", "uniq", "wc", "tr", "cat", "echo", "printf", "date", "sleep", "true", "column", "nl", "tee", "jq"])
const SHELL_WORDS = new Set(["do", "done", "if", "then", "else", "elif", "fi", "while", "until", "{", "}", "(", ")", "!", "time"])

/** The first argument when it is quoted, or the one a flag is given: what it says, with a variable of the shell as "…". */
function quoted(rest: string, flag?: string): string {
  const m = (flag ? new RegExp(`${flag}\\s+(?:'([^']*)'|"([^"]*)"|(\\S+))`) : /^\s*(?:'([^']*)'|"([^"]*)")/).exec(rest)
  const text = (m ? m[1] ?? m[2] ?? m[3] ?? "" : "").replace(/\$\{[^}]*\}|\$\w+/g, "…").replace(/\s+/g, " ").trim()
  // a name that is only a variable says nothing
  return /[A-Za-z]{3}/.test(text) ? text : ""
}
/** The first word after the command, when it is a plain name. */
const firstName = (rest: string) => { const w = /^\s*(?:"([^"\s]+)"|'([^'\s]+)'|(\S+))/.exec(rest); const name = w ? w[1] ?? w[2] ?? w[3] ?? "" : ""; return /^[A-Za-z0-9][\w.-]*$/.test(name) ? name : "" }
const placeOf = (runtime: string | undefined): Place | undefined => (!runtime ? undefined : runtime === "local" || runtime === "kaggle" || runtime === "hf" ? runtime : runtime === "huggingface" ? "hf" : /^[\w-]+$/.test(runtime) ? "colab" : undefined)
/** How many values the loop that a command stands in goes over, where they are named: `for S in 0 1 2; do …`. */
function loopTimes(before: string): number {
  const loop = /for\s+\w+\s+in\s+([^;\n$`]+?)\s*(?:;|\n)\s*do\b(?![\s\S]*\bdone\b)[\s\S]*$/.exec(before)
  return loop ? Math.max(1, loop[1]!.trim().split(/\s+/).length) : 1
}

/**
 * What a command did and looked at, in the order it says it, and whether it also ran something that is not
 * Rogue Scientist's own (a script, a build): such a command is more than its looks.
 */
export function actsOf(command: string, output?: string): { acts: Act[]; other: boolean } {
  const acts: Act[] = []
  for (const m of command.matchAll(CALL)) {
    const from = m.index! + m[0].length, verb = VERB.exec(command.slice(from, from + 40))
    if (!verb) continue
    const name = verb[1]!.replace(/\s+/g, " "), rest = command.slice(from + verb[0].length, from + verb[0].length + 900)
    const here = rest.split(/\n|;|&&|\|\|/)[0]!
    const did = (d: Omit<Did, "times"> & { times?: number }) => acts.push({ times: 1, ...d })
    // A command asked how it is used did nothing to the run: `research verify --help` was said to have checked a
    // result (a live run, 2026-12-16). What stands in quotes, after a pipe, or after the "--" that begins a job's
    // own command is not the command's own argument.
    if (/(?:^|\s)(?:--help|-h)(?=\s|$)/.test(here.replace(/'[^']*'|"(?:[^"\\]|\\.)*"/g, "Q").split("|")[0]!.split(/\s--(?:\s|$)/)[0]!)) { acts.push({ look: `help for ${name}` }); continue }
    if (name === "compute submit" || name === "compute batch") {
      const min = /--minutes\s+(\d+)/.exec(rest)?.[1], named = /\bjob-[0-9a-f]{6,}\b/.test(output ?? ""), hidden = output === undefined || />\s*[^&\s]/.test(command.replace(/2>&1/g, ""))
      did({ kind: name === "compute batch" ? "batch" : "job", times: name === "compute batch" ? 1 : loopTimes(command.slice(0, m.index!)), place: placeOf(/--runtime\s+"?([\w-]+)/.exec(rest)?.[1]), minutes: min ? Number(min) : undefined, about: quoted(rest, "--name").replace(/^lead:\s*/, "") || undefined, unseen: !named && !hidden ? true : undefined })
    } else if (name === "compute allot") {
      const path = firstName(here), given = here.trim().split(/\s+/).slice(1).filter(w => /^(?:local|kaggle|hf|colab)(?::\d+)?$/.test(w))
      did({ kind: "share", about: path || undefined, given: given.length ? given : undefined })
    } else if (name === "compute ask") did({ kind: "asked" })
    else if (name === "compute stop") did({ kind: "stop", times: loopTimes(command.slice(0, m.index!)) })
    else if (name === "path end") did({ kind: "ended", about: firstName(here) || undefined })
    else if (name === "directions add") did({ kind: "direction", about: quoted(here) || firstName(here) || undefined })
    else if (name === "directions aside") did({ kind: "aside", about: quoted(here) || firstName(here) || undefined })
    else if (name === "directions done") did({ kind: "answered", about: quoted(here) || firstName(here) || undefined })
    else if (name === "ideas" && /^\s*["']/.test(here)) did({ kind: "idea", about: quoted(here) || undefined })
    else if (name === "research prepare") did({ kind: "prepared", place: placeOf(firstName(here)) })
    else if (name === "research verify") did({ kind: "checked" })
    else if (name === "think") {
      // with no agent named it lists who can be asked, and asks nobody
      const whom = firstName(here.replace(/--[\w-]+(?:[ =]\S+)?/g, " "))
      if (whom) did({ kind: "question", about: whom }); else acts.push({ look: "who can be asked" })
    }
    else { const look = LOOKS.find(([re]) => re.test(name))?.[1]; if (look) acts.push({ look }) }
  }
  return { acts, other: runsOther(command) }
}

/** Whether a command runs a program that is neither Rogue Scientist's own nor one that only passes text on. */
function runsOther(command: string): boolean {
  // what stands in quotes is text given to a program, not a program; a here-document is the same
  const bare = command.replace(/<<-?\s*(['"]?)(\w+)\1[\s\S]*?\n\s*\2\b/g, " ").replace(/'[^']*'|"(?:[^"\\]|\\.)*"/g, m => (/^["']\$\{?\w+\}?["']$/.test(m) ? m.slice(1, -1) : "Q"))
  const call = new RegExp("^" + PROGRAM + "$")
  // where what is printed goes (2>&1, > file, < file) is not a program either
  const plain = bare.replace(/\d*>&\d+|\d*>>?\s*[^\s;|&)]+|<\s*[^\s;|&)<(]+/g, " ")
  for (const part of plain.split(/\n|;|&&|\|\||\||&|\$\(|`|\)/)) {
    const words = part.trim().split(/\s+/).filter(Boolean)
    // settings before a program (N=1 python …), and the words of the shell itself, are not what is run
    // the head of a loop names values, not a program: for S in 0 1 2
    if (words[0] === "for" || words[0] === "case") continue
    while (words.length && (/^[A-Za-z_]\w*=/.test(words[0]!) || SHELL_WORDS.has(words[0]!))) words.shift()
    const program = words[0]
    if (!program || program === "Q") continue
    if (call.test(program) || FILTERS.has(program.split("/").pop()!)) continue
    return true
  }
  return false
}

const several = (n: number, one: string, many: string) => (n === 1 ? one : `${n} ${many}`)
/** What was given as a share, as a person says it: "3 cores of This Mac and Kaggle". */
function givenSaid(given: string[], name: (place: Place) => string): string {
  const said = given.map(g => { const [place, n] = g.split(":") as [Place, string | undefined]; return n && place === "local" ? `${several(Number(n), "1 core", "cores")} of ${name(place)}` : name(place) })
  return said.length > 1 ? `${said.slice(0, -1).join(", ")} and ${said[said.length - 1]}` : said[0] ?? ""
}
/** One thing a command did, as a sentence without its full stop, and what it was about where that is not in the sentence. */
export function didSaid(d: Did, name: (place: Place) => string): { words: string; about?: string } {
  const on = d.place ? ` on ${name(d.place)}` : "", min = d.minutes ? ` · ${d.minutes} min` : ""
  switch (d.kind) {
    case "job": return { words: `${d.unseen ? several(d.times, "Asked for a job", "jobs asked for") : several(d.times, "Started a job", "jobs started")}${on}${min}`, about: d.about }
    case "batch": return { words: `${d.unseen ? "Asked for a batch of jobs" : "Started a batch of jobs"}${on}${min}`, about: d.about }
    case "share": return { words: d.about ? `Gave ${d.about} ${d.given ? givenSaid(d.given, name) : "its share of the machines"}` : "Set a share of the machines" }
    case "asked": return { words: "Asked for more of the machines" }
    case "stop": return { words: several(d.times, "Stopped a job", "jobs stopped") }
    case "ended": return { words: d.about ? `Ended the research path ${d.about}` : "Ended a research path" }
    case "direction": return { words: "Named a direction", about: d.about }
    case "aside": return { words: "Set a direction aside", about: d.about }
    case "answered": return { words: "Answered a direction", about: d.about }
    case "idea": return { words: "Said what it is about to try", about: d.about }
    case "prepared": return { words: `Made a file ready to send${d.place ? ` to ${name(d.place)}` : ""}` }
    case "checked": return { words: "Checked a result with a separate job" }
    case "question": return { words: `Asked ${d.about ?? "another model"} a question` }
  }
}
/** What was only read, each named once with how often: "jobs ×2 · shares · the goal". */
export function looksSaid(looks: string[]): string {
  const n = new Map<string, number>()
  for (const l of looks) n.set(l, (n.get(l) ?? 0) + 1)
  return [...n].map(([what, times]) => (times > 1 ? `${what} ×${times}` : what)).join(" · ")
}
/** Acts of one kind at one place that follow each other and name nothing are one: three stops are "3 jobs stopped". */
function merged(dids: Did[]): Did[] {
  const out: Did[] = []
  for (const d of dids) {
    const last = out[out.length - 1]
    if (last && last.kind === d.kind && last.place === d.place && last.minutes === d.minutes && !last.about && !d.about && !last.given && !d.given && !!last.unseen === !!d.unseen) out[out.length - 1] = { ...last, times: last.times + d.times }
    else out.push(d)
  }
  return out
}

/** The mark of a row that says an act, by what was done first; each is one column wide. */
const MARK: Record<DidKind, string> = { job: "▶", batch: "▶", share: "◐", asked: "◐", stop: "■", ended: "■", direction: "+", aside: "⊘", answered: "✓", idea: "∴", prepared: "⇪", checked: "✓", question: "?" }
/** The mark of a row that says what was only read. */
export const LOOK_MARK = "◌"
export interface Said { title: string; about?: string; did: boolean; mark: string }

/**
 * A command that ended well, as its row says it: what it did to the run, or, when it only looked, what it read.
 * Undefined for a command that is none of Rogue Scientist's own, and for one that looked and also ran something
 * else: that one is shown as it was written. `about` is what the first act was about (a job's name, a direction's).
 */
export function commandSaid(command: string, output: string | undefined, name: (place: Place) => string): Said | undefined {
  const { acts, other } = actsOf(command, output)
  const dids = merged(acts.filter(isDid))
  if (dids.length) {
    const said = dids.map(d => didSaid(d, name))
    return { title: said.map(s => s.words).join(" · "), about: said.length === 1 ? said[0]!.about : said.map(s => s.about).filter(Boolean).join(" · ") || undefined, did: true, mark: MARK[dids[0]!.kind] }
  }
  const looks = acts.flatMap(a => (isDid(a) ? [] : [a.look]))
  return looks.length && !other ? { title: `Read ${looksSaid(looks)}`, did: false, mark: LOOK_MARK } : undefined
}

const SUMS: Array<[DidKind, string, string]> = [
  ["batch", "a batch of jobs started", "batches of jobs started"], ["stop", "1 job stopped", "jobs stopped"], ["share", "1 share given", "shares given"], ["asked", "more of the machines asked for", "requests for more of the machines"],
  ["ended", "1 research path ended", "research paths ended"], ["direction", "1 direction named", "directions named"], ["aside", "1 direction set aside", "directions set aside"], ["answered", "1 direction answered", "directions answered"],
  ["prepared", "a file made ready to send", "files made ready to send"], ["checked", "1 result checked", "results checked"], ["question", "1 question to another model", "questions to other models"],
]
/**
 * What the commands of a turn changed in the run, in one line: "8 jobs started on This Mac and Kaggle · 3 shares
 * given · a file made ready to send". Empty when they changed nothing: a turn that only read and computed leaves
 * no such line. What a path says it is about to try is its own note and is not counted.
 */
export function turnChanged(commands: Array<{ command: string; output?: string }>, name: (place: Place) => string): string {
  const dids = commands.flatMap(c => actsOf(c.command, c.output).acts.filter(isDid))
  const count = (kind: DidKind) => dids.filter(d => d.kind === kind).reduce((n, d) => n + d.times, 0)
  const jobs = dids.filter(d => d.kind === "job"), started = jobs.filter(d => !d.unseen).reduce((n, d) => n + d.times, 0), asked = jobs.filter(d => d.unseen).reduce((n, d) => n + d.times, 0)
  const places = [...new Set(jobs.filter(d => !d.unseen).flatMap(d => (d.place ? [name(d.place)] : [])))]
  const where = places.length ? ` on ${places.length > 1 ? `${places.slice(0, -1).join(", ")} and ${places[places.length - 1]}` : places[0]}` : ""
  return [
    started ? `${several(started, "1 job started", "jobs started")}${where}` : "",
    asked ? several(asked, "1 job asked for", "jobs asked for") : "",
    ...SUMS.map(([kind, one, many]) => { const n = count(kind); return n ? (n === 1 ? one : `${n} ${many}`) : "" }),
  ].filter(Boolean).join(" · ")
}

// ── the entries of a conversation ────────────────────────────────────────────────────────────────────────────

type Tool = Extract<Item, { kind: "tool" }>
/** What each entry says, kept by the entry itself: an entry is made anew when it changes, and a row is drawn often. */
const SAID = new WeakMap<Tool, Said | null>()
/**
 * The command of an entry, whole, as its shell ran it: where the agent kept it (a command of several lines has only
 * its beginning in the title), else what the tool was given, else the title without the name of the subagent whose
 * call it is. Undefined when only a title that was cut is left: half a command is not read for what it did.
 */
function commandOf(item: Tool): string | undefined {
  if (item.command !== undefined) return item.command
  const given = item.input && typeof item.input === "object" ? (item.input as Record<string, unknown>).command : undefined
  if (typeof given === "string" && given.trim()) return given
  const title = item.by && item.title.startsWith(`↳ ${item.by}`) ? item.title.slice(`↳ ${item.by}`.length).replace(/^:?\s+/, "") : item.title
  return title.endsWith("…") ? undefined : title
}
/** What a command of an agent says of itself once it has ended well, in the names of this computer. Undefined while it runs, when it failed, and for any other tool. */
export function toolSaid(item: Tool): Said | undefined {
  if (item.toolKind !== "exec" || item.status !== "ok") return undefined
  let said = SAID.get(item)
  if (said === undefined) { const command = commandOf(item); said = (command === undefined ? undefined : commandSaid(command, item.output, placeName)) ?? null; SAID.set(item, said) }
  return said ?? undefined
}
/** What an ended command read of the run, when reading is all it did. */
export function toolLooks(item: Tool): string[] | undefined {
  if (!toolSaid(item) || toolSaid(item)!.did) return undefined
  return actsOf(commandOf(item) ?? "", item.output).acts.flatMap(a => (isDid(a) ? [] : [a.look]))
}
/** What the commands among these entries changed in the run, in one line; empty when they changed nothing. */
export const toolsChanged = (items: Item[]): string => turnChanged(items.flatMap(i => (i.kind === "tool" && i.toolKind === "exec" && i.status === "ok" ? [{ command: commandOf(i) ?? "", output: i.output }] : [])), placeName)
