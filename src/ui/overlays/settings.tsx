import { useEffect, useState } from "react"
import { ENDPOINT_PRESETS, DEFAULT_KEYS, DEFAULT_LIMITS, MAX_MINUTES, RESEARCH_ROLES, type ResearchRole } from "../../config/schema"
import { usualThinking } from "../../collab/second"
import { chordProblem } from "../../config/config"
import { PERMISSION_MODES } from "../../core/types"
import { tildify } from "../../store/paths"
import { MODE_HELP } from "../status-text"
import { chordLabel, plain, useApp, useKeys, useTheme, useTopic } from "../context"
import { BOLD, clamp, crop, fitParts, fuzzy, listKeys, pad, SearchField, windowStart } from "../primitives"
import { themeByName } from "../../config/theme"
import { wrapLine } from "../request-text"
import { fit, Frame, Row, type OverlayProps } from "./frame"
import { ACCOUNTS, accountSaid, connectAccount, useAccounts } from "../accounts"

/** `verb`: what Enter does on this row, for the footer. */
type Line = { head: string } | { label: string; value: string; tone?: "text" | "good" | "warn" | "error" | "muted" | "faint"; help?: string; enter?: () => void; verb?: string; cycle?: (delta: number) => void }
const LIMIT_HELP: Record<string, string> = {
  max_concurrent_agents: "Agents allowed to run a turn at the same time", max_turn_minutes: "A turn is cancelled after this many minutes, whatever runs in it (0 = never)",
  max_quiet_minutes: "A turn is cancelled when nothing has come from the agent for this many minutes: no word, no output, no model call (0 = never)",
  max_retries: "Times a failed workflow step is retried", max_messages: "Agent-to-agent messages allowed in one workflow run",
  max_review_rounds: "Review and revise rounds before a workflow stops", max_run_minutes: "A workflow run is cancelled after this many minutes (0 = never)",
  max_tool_rounds: "Tool-call rounds allowed in one direct-model turn (0 = no limit)",
}
// Rows are named for what they do. The name in the config file is given in the explanation, for whoever edits the file.
const LIMIT_LABEL: Record<string, string> = {
  max_concurrent_agents: "Agents running at once", max_turn_minutes: "Minutes per turn", max_quiet_minutes: "Quiet minutes before a turn is stopped", max_retries: "Retries of a failed step", max_messages: "Messages between agents",
  max_review_rounds: "Review rounds", max_run_minutes: "Minutes per collaboration", max_tool_rounds: "Tool rounds per turn",
}
const KEY_LABEL: Record<string, string> = {
  leader: "Menu", palette: "Commands", sessions: "Conversations", models: "Agent and model", inbox: "Inbox", logs: "Activity log", help: "Help",
  cancel: "Stop a turn", newline: "New line in a message", quit: "Quit",
}
/** The same, as they read inside a sentence. */
const KEY_SAID: Record<string, string> = {
  leader: "the menu", palette: "the command list", sessions: "the list of conversations", models: "the agent and model picker", inbox: "the inbox", logs: "the activity log", help: "help",
  cancel: "stopping a turn", newline: "a new line in a message", quit: "quitting",
}
/** What an agent does in research, as a row says it (`research_roles` in the config file). */
export const ROLE_WORDS: Record<ResearchRole, string> = { both: "paths and thinking", think: "thinking only", paths: "paths only", off: "not used" }
/** The same as a sentence about one agent. */
export const roleSaid = (name: string, role: ResearchRole) => (role === "both" ? `${name} is given research paths, and is asked to think when the best score has hardly moved.`
  : role === "think" ? `${name} is asked to think when the best score has hardly moved, and is given no research path.`
  : role === "paths" ? `${name} is given research paths and is not asked to think.`
  : `${name} is not used in research: it is given no path and is not asked to think.`)
/** The choice in force first, then the others: what is read at the moment of choosing is what the current setting means. */
const choiceHelp = <K extends string>(current: K, all: Record<K, string>) => `${current}: ${all[current]}. Other choices: ${(Object.keys(all) as K[]).filter(k => k !== current).map(k => `${k} (${all[k]})`).join("; ")}.`

/** Settings as one scrolling list. Every change is written to the config file immediately. */
export function Settings({ W, H, props }: OverlayProps) {
  const app = useApp()
  const c = useTheme()
  useTopic("config"); useTopic("providers"); useTopic("discovery")
  const { lab } = app
  const cfg = lab.config
  const [index, setIndex] = useState(0)
  const [adding, setAdding] = useState(false)
  // the agent whose models are open, each with what it does in research, and what was typed to find one
  const [picking, setPicking] = useState<string | undefined>()
  const [query, setQuery] = useState("")
  const [back, setBack] = useState(0) // the row the list of models was opened from
  // the row to put the cursor on once it exists: an endpoint that was just added, or the row the settings were opened for
  const [goTo, setGoTo] = useState<string | undefined>(typeof props?.goTo === "string" ? props.goTo : undefined)
  const accounts = useAccounts(app)
  const cycleOf = <T,>(list: T[], current: T, delta: number) => list[(Math.max(0, list.indexOf(current)) + delta + list.length) % list.length] as T
  /** The next of the four things an agent does in research. What it does without a word of the person's is not written: the file then says only what was changed. */
  const setRole = (p: { id: string }, delta: number) => app.configure(raw => {
    const usual: ResearchRole = (cfg.thinks_only ?? []).includes(p.id) ? "think" : "both"
    const next = cycleOf([...RESEARCH_ROLES], lab.roleOf(p.id), delta), all = { ...((raw.research_roles as Record<string, ResearchRole> | undefined) ?? {}) }
    if (next === usual) delete all[p.id]; else all[p.id] = next
    raw.research_roles = all
  })

  const lines: Line[] = []
  if (adding) {
    lines.push({ head: "Add a model endpoint" })
    for (const [id, p] of Object.entries(ENDPOINT_PRESETS)) {
      const has = !!cfg.endpoints[id]
      // the variable to set comes first: it is the part to act on, and the end of the row is what a narrow window cuts
      lines.push({ label: p.name ?? id, value: has ? "already added" : `${p.api_key_env ? `key from $${p.api_key_env}` : "no key needed"}  ·  ${p.base_url}`, tone: has ? "faint" : "muted", verb: "add",
        help: p.api_key_env ? `Uses your own ${p.name} account. Rogue Scientist reads the key from the ${p.api_key_env} environment variable and never stores it. Usage is billed by ${p.name}.` : `Talks to a server on this machine. Start ${p.name} yourself; Rogue Scientist does not download models.`,
        enter: has ? undefined : () => { if (!app.configure(raw => { raw.endpoints = { ...(raw.endpoints ?? {}), [id]: { ...p } } })) return; setAdding(false); setGoTo(p.name ?? id); app.toast(`${p.name} added${p.api_key_env && !process.env[p.api_key_env] ? `. Set ${p.api_key_env} in your shell to enable it` : ""}`, "good") } })
    }
    lines.push({ label: "Custom address…", value: "any server that speaks the OpenAI chat completions API", tone: "muted", help: "You give its address and a short name. Rogue Scientist asks it which models it has; nothing else is sent until you use it.", verb: "add", enter: () => app.prompt({ title: "Base URL", placeholder: "for example http://localhost:8000/v1", onSubmit: url => {
      if (!/^https?:\/\/[^\s/]/.test(url.trim())) return "That is not a URL Rogue Scientist can use. It has to start with http:// or https://."
      // a name is suggested from the address, as a placeholder: the field starts empty, so nothing typed lands after the URL
      const suggested = (/^https?:\/\/([^/\s]+)/.exec(url.trim())?.[1] ?? "custom").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "custom"
      app.prompt({ title: "Short name for this endpoint", placeholder: `${suggested} (Enter alone uses this name)`, allowEmpty: true, onSubmit: name => {
        const shown = name.trim() || suggested
        const id = shown.toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "") || "custom"
        if (cfg.endpoints[id] || lab.providers.has(id)) return `There is already an agent or endpoint called "${id}". Choose another name.`
        // not written: the reason is on screen, and the name stays in the field for another try
        if (!app.configure(raw => { raw.endpoints = { ...(raw.endpoints ?? {}), [id]: { name: shown, base_url: url.trim(), category: /localhost|127\.0\.0\.1/.test(url) ? "local" : "custom" } } })) return "Not added."
        setAdding(false); setGoTo(shown)
        app.toast(`${shown} added`, "good")
      } })
    } }) })
  } else if (picking && lab.providers.get(picking)) {
    // One agent in research: what all its models do, and each model with a word of its own where the person gave
    // it one. The person wanted, 2026-12-09, to set this by model in Claude and Codex too, and in Claude every model
    // to think except the Sonnet models.
    const p = lab.providers.get(picking)!, models = lab.models.get(p.id) ?? [], mine = lab.thinkModels(p.id), own = cfg.model_roles?.[p.id] ?? {}, role = lab.roleOf(p.id)
    const name = (next: string[]) => app.configure(raw => { const all = { ...((raw.think_models as Record<string, string[]> | undefined) ?? {}) }; if (next.length) all[p.id] = next; else delete all[p.id]; raw.think_models = all })
    const setModel = (model: string, next: ResearchRole | undefined) => app.configure(raw => {
      const all = { ...((raw.model_roles as Record<string, Record<string, ResearchRole>> | undefined) ?? {}) }, its = { ...(all[p.id] ?? {}) }
      if (next) its[model] = next; else delete its[model]
      if (Object.keys(its).length) all[p.id] = its; else delete all[p.id]
      raw.model_roles = all
    })
    const asked = mine.filter(id => lab.mayThink(p.id, id) && (!models.length || models.some(m => m.id === id)))
    lines.push({ head: p.name })
    if (fuzzy(query, "all its models")) lines.push({ label: "All its models", value: ROLE_WORDS[role],
      help: `${roleSaid(p.name, role)} ← → changes that. A model below does the same unless it has a word of its own.`, cycle: d => setRole(p, d) })
    if (models.length) lines.push({ head: "Its models" })
    for (const m of models.filter(m => fuzzy(query, `${m.id} ${m.label}`))) {
      const set = own[m.id], r = set ?? role, thinks = r === "both" || r === "think", on = thinks && mine.includes(m.id)
      lines.push({ label: m.id, value: `${set ? ROLE_WORDS[set] : `as ${p.name}: ${ROLE_WORDS[role]}`}${on ? "  ·  ● asked to think" : ""}`, tone: r === "off" ? "faint" : set ? "text" : "muted", verb: on ? "take back the mark" : "mark",
        help: `${roleSaid(m.id, r)} ← → changes that.${!thinks ? "" : on ? ` It is marked: each marked model gives one answer when ${p.name} is asked to think. Enter takes the mark back.` : ` Enter marks it as one that is asked to think.${asked.length ? "" : ` With none marked ${p.name} is asked on ${usualThinking(lab, p).replace(/^its usual model \((.*)\)$/, "$1")}.`}`}`,
        enter: thinks ? () => { name(on ? mine.filter(x => x !== m.id) : [...mine, m.id]) } : undefined,
        cycle: d => { setModel(m.id, cycleOf<ResearchRole | undefined>([undefined, ...RESEARCH_ROLES], set, d)) } })
    }
    // a model that was named and is not in the agent's list now: nothing is done with it, and it is shown so that it can be taken back
    const gone = [...new Set([...mine, ...Object.keys(own)])].filter(id => models.length > 0 && !models.some(m => m.id === id))
    for (const id of gone) lines.push({ label: id, value: `○ named  ·  ${p.name} does not list it now`, tone: "warn", verb: "take back",
      help: `${id} was named for ${p.name} and is not among its models now, so nothing is done with it. Enter takes it back.`, enter: () => { if (mine.includes(id)) name(mine.filter(x => x !== id)); if (own[id]) setModel(id, undefined) } })
  } else {
    const agents = ["auto", ...lab.usable().map(p => p.id)]
    const modes = PERMISSION_MODES
    lines.push({ head: "General" })
    lines.push({ label: "Theme", value: themeByName(cfg.theme).label, help: "Enter to preview and choose", verb: "preview", enter: () => app.open("themes") })
    lines.push({ label: "Default agent", value: cfg.default_agent === "auto" ? "Automatic (first available)" : `${lab.providers.get(cfg.default_agent)?.name ?? cfg.default_agent}${cfg.default_model ? ` · ${cfg.default_model}` : ""}`,
      help: "Used for new conversations. ← → to change; pick a specific model with Ctrl+D in the model picker.", cycle: d => app.configure(raw => { raw.default_agent = cycleOf(agents, cfg.default_agent, d); delete raw.default_model }) })
    lines.push({ label: "Permission mode", value: cfg.permission_mode, help: choiceHelp(cfg.permission_mode, MODE_HELP),
      cycle: d => app.configure(raw => { raw.permission_mode = cycleOf([...modes], cfg.permission_mode, d) }) })
    lines.push({ label: "On launch", value: cfg.startup === "restore" ? "restore last layout" : "new conversation",
      help: cfg.startup === "restore" ? "restore last layout: the tabs and panes from last time are reopened. Other choice: new conversation (start clean; earlier ones are in Recent and under Conversations)."
        : "new conversation: start clean; earlier ones are in Recent and under Conversations. Other choice: restore last layout (reopen the tabs and panes from last time).",
      cycle: () => app.configure(raw => { raw.startup = cfg.startup === "restore" ? "new" : "restore" }) })
    lines.push({ label: "Agents asking for help", value: cfg.helpers === "off" ? "off" : "ask me each time",
      help: (cfg.helpers === "off" ? "off: agents are not told they can ask Rogue Scientist for another agent. Other choice: ask me each time (you approve every request; each helper gets its own pane)."
        : "ask me each time: an agent may ask Rogue Scientist to bring in another agent for part of the work, each in its own pane, and you approve every request. Other choice: off.") + " Applies to agents started from now on.",
      cycle: () => app.configure(raw => { raw.helpers = cfg.helpers === "off" ? "ask" : "off" }) })
    lines.push({ label: "Mascot", value: cfg.mascot ? "shown" : "hidden", cycle: () => app.configure(raw => { raw.mascot = !cfg.mascot }) })
    lines.push({ label: "While agents or jobs work", value: cfg.keep_awake ? "this computer is kept awake" : "this computer may sleep", cycle: () => app.configure(raw => { raw.keep_awake = !cfg.keep_awake }) })
    lines.push({ label: "Agents' commands", value: process.platform !== "darwin" ? "not fenced (macOS only)" : cfg.sandbox ? "write in their project only" : "write anywhere you can",
      help: (cfg.sandbox ? "write in their project only: the commands, searches and jobs on this computer of every agent may write in its project, Rogue Scientist's home, the temporary folders and the caches, and nowhere else. What they read and the network are open. Other choice: write anywhere you can."
        : "write anywhere you can: the commands of agents may write wherever you can. Other choice: write in their project only.") + " Applies to commands started from now on.",
      cycle: () => app.configure(raw => { raw.sandbox = !cfg.sandbox }) })

    lines.push({ head: "Agents and models" })
    const hidden: string[] = []
    for (const p of lab.providers.values()) {
      const a = lab.availability.get(p.id)
      if (p.kind === "acp" && !a?.installed) { hidden.push(p.name); continue }
      if (p.kind === "simulated") continue
      if (p.login) {
        const login = p.login
        lines.push({ label: p.name, value: a?.auth === "ok" ? "Connected · free models" : "Sign in with your browser",
          help: `Connect ${p.name} and choose a model in the model picker.`, verb: "sign in",
          enter: async () => {
            app.toast(`Finish ${p.name} sign-in in your browser`, "info")
            try { await login(); await lab.refreshProviders(); app.toast(`${p.name} connected`, "good") }
            catch (error) { app.toast((error as Error).message, "error") }
          } })
        continue
      }
      const ok = a?.installed && !a.blocked
      lines.push({ label: p.name, value: !a ? "checking…" : `${ok ? "● " : "○ "}${a.version ? a.version + "  " : ""}${a.blocked ?? a.detail}`, tone: !a ? "faint" : ok ? "good" : "warn",
        help: `${p.description}${cfg.endpoints[p.id] ? " · Enter removes this endpoint" : ""}`, verb: "remove",
        enter: cfg.endpoints[p.id] ? () => app.confirm({ title: `Remove ${p.name}?`, body: "This removes the endpoint from the config file. Conversations that used it stay readable.", confirm: "Remove", danger: true, onConfirm: () => app.configure(raw => { delete raw.endpoints?.[p.id] }) }) : undefined })
    }
    if (hidden.length) lines.push({ label: "Not installed", value: hidden.join(", "), tone: "faint", help: "ACP agents Rogue Scientist knows how to start once they are on your PATH" })
    lines.push({ label: "Add a model endpoint…", value: "OpenAI, Anthropic, Gemini, DeepSeek, Qwen, Kimi, Ollama, LM Studio, MLX, custom", tone: "muted", help: "Nothing is contacted until you choose one", verb: "see the list", enter: () => { setAdding(true); setIndex(0) } })
    lines.push({ label: "Rescan", value: lab.discovering ? "checking…" : "look for agents and earlier conversations again", tone: "muted", verb: "rescan", enter: () => { void lab.refreshProviders(); void app.discovery.refresh() } })

    // What each agent does in research, and the model it thinks with. The person wanted, 2026-12-09, every model able
    // to think by default and all of it open to change: Codex to think, Claude not to research, and so on, the Gemini
    // models too.
    const inResearch = lab.modelChoices()
    if (inResearch.length) lines.push({ head: "Agents in research" })
    for (const p of inResearch) {
      const role = lab.roleOf(p.id), listed = (lab.models.get(p.id) ?? []).map(m => m.id), thinks = lab.mayThink(p.id)
      const mine = lab.thinkModels(p.id).filter(id => lab.mayThink(p.id, id) && (!listed.length || listed.includes(id)))
      // the models of its that do another thing than the agent: said on its row, since the row's own word is then not the whole of it
      const differ = listed.filter(m => lab.modelRole(p.id, m) !== role).length
      const apart = differ ? `  ·  ${differ === 1 ? "1 model differs" : `${differ} models differ`}` : ""
      lines.push({ label: p.name, value: thinks ? `${apart ? ROLE_WORDS[role] : pad(ROLE_WORDS[role], 18)}${apart}  ·  ${mine.length ? mine.join(", ") : usualThinking(lab, p)}` : `${ROLE_WORDS[role]}${apart}`, tone: lab.standOf(p.id) === "off" ? "faint" : "text", verb: "its models",
        // kept short: the longest explanation sets how many rows every explanation takes from the list in a small window
        help: `${roleSaid(p.name, role)} ← → changes that. Enter opens its models: each can be set apart. One that leads a run is not asked about that run. Config file: research_roles, model_roles, think_models.`,
        enter: () => { setBack(index); setPicking(p.id); setQuery(""); setIndex(0) },
        cycle: d => setRole(p, d) })
    }

    // The accounts a run goes out through besides the agents': Kaggle and Hugging Face, for jobs and for files that
    // are sent. Connected here, where the person looks for what is set once.
    if (app.compute) {
      lines.push({ head: "Accounts for research" })
      for (const { id, name } of ACCOUNTS) {
        const a = accounts[id], on = a?.state === "connected"
        lines.push({ label: name, value: accountSaid(a), tone: !a || a.state === "checking" ? "faint" : on ? "good" : "warn", verb: on ? "sign in again" : "connect",
          help: id === "kaggle" ? "Kaggle runs jobs on its free machines and takes the files of a competition. Nothing is sent to a competition until you send it from the Inbox. Enter opens the sign-in in a pane."
            : "Hugging Face runs jobs on its credit and holds models and datasets. Nothing is published until you publish it from the Inbox. Enter opens the sign-in in a pane.",
          enter: a?.state === "unavailable" ? undefined : () => { app.close(); connectAccount(app, id) } })
      }
    }

    lines.push({ head: "Earlier conversations from other tools (read-only)" })
    for (const s of app.discovery.state.sources) {
      // what could not be read is said on the row itself, not only under it: a count that is too low looks complete otherwise
      const problem = s.found ? app.discovery.state.errors[s.provider] : undefined
      const n = app.discovery.state.counts[s.provider] ?? 0
      lines.push({ label: s.label, value: s.found ? `${n === 1 ? "1 conversation" : `${n} conversations`}${problem ? "  ·  not all could be read" : ""}  ·  ${tildify(s.location)}` : "not found", tone: problem ? "warn" : s.found ? "muted" : "faint",
        help: problem ? `${problem} Rogue Scientist only reads these files and never writes to them.` : "Rogue Scientist indexes titles and reads a transcript only when you open it. It never writes to these files." })
    }

    lines.push({ head: "Limits" })
    for (const key of Object.keys(DEFAULT_LIMITS) as Array<keyof typeof DEFAULT_LIMITS>) lines.push({ label: LIMIT_LABEL[key] ?? key.replace(/_/g, " "), value: String(cfg.limits[key]), help: `${LIMIT_HELP[key]}. In the config file: limits.${key}`,
      // a refused answer stays in the field with the reason under it, so it is corrected, not typed again
      enter: () => app.prompt({ title: `${LIMIT_HELP[key]}`, initial: String(cfg.limits[key]), onSubmit: v => {
        const n = Number(v.trim())
        if (!v.trim() || !Number.isInteger(n) || n < 0) return "Enter a whole number, 0 or more."
        if (key === "max_concurrent_agents" && n < 1) return "At least one agent has to be allowed to run."
        // a timer cannot run longer than this; the config file says the same when it holds more
        if (key.endsWith("_minutes") && n > MAX_MINUTES) return `At most ${MAX_MINUTES} minutes (a little under 25 days). Enter 0 for no limit.`
        if (!app.configure(raw => { raw.limits = { ...(raw.limits ?? {}), [key]: n } })) return "Not changed."
      } }) })

    lines.push({ head: "Keys" })
    for (const action of Object.keys(DEFAULT_KEYS)) lines.push({ label: KEY_LABEL[action] ?? action, value: chordLabel(cfg.keys[action]), help: `Enter to change. Forms: ctrl+g, f2, alt+x. Avoid Cmd: terminals do not pass it on. In the config file: keys.${action}`,
      enter: () => app.prompt({ title: `Key for ${KEY_SAID[action] ?? action}`, initial: cfg.keys[action], onSubmit: v => {
        const chord = v.trim().toLowerCase()
        // the same check, in the same words, as for a key written into the config file by hand
        const problem = chordProblem(chord)
        if (problem) return problem
        // one key cannot do two things: the second would never be reached
        const taken = Object.keys(DEFAULT_KEYS).find(other => other !== action && chordLabel(cfg.keys[other]) === chordLabel(chord))
        if (taken) return `${chordLabel(chord)} is already the key for ${KEY_SAID[taken] ?? taken}. Change that one first, or choose another.`
        if (!app.configure(raw => { raw.keys = { ...(raw.keys ?? {}), [action]: chord } })) return "Not changed."
      } }) })

    lines.push({ head: "Config file" })
    lines.push({ label: "Location", value: `${tildify(lab.loaded.path)}${lab.loaded.exists ? "" : "  (created on first change)"}`, tone: "muted", help: "Enter opens it in a pane. Collaboration agents and workflows are defined here. A change made in these settings rewrites the file without comments; a file you edited by hand is first kept next to it as config.yaml.bak.", verb: "open in a pane",
      enter: lab.loaded.exists ? () => { app.close(); app.did(app.workspace.splitAuto({ type: "file", path: lab.loaded.path })) } : undefined })
    for (const issue of lab.loaded.issues) lines.push({ label: issue.path || "file", value: issue.message, tone: issue.level === "error" ? "error" : "warn", help: issue.message })
  }

  const selectable = lines.map((l, i) => ("head" in l ? -1 : i)).filter(i => i >= 0)
  // an endpoint that was just added: the cursor goes to its row as soon as the list has it
  const wanted = goTo && !adding ? selectable.findIndex(i => (lines[i] as { label: string }).label === goTo) : -1
  useEffect(() => { if (wanted >= 0) { setIndex(wanted); setGoTo(undefined) } }, [wanted])
  // it is looked for only for a moment: the cursor must not jump to it later, while something else is being read
  useEffect(() => { if (!goTo) return; const t = setTimeout(() => setGoTo(undefined), 2500); return () => clearTimeout(t) }, [goTo])
  const pos = wanted >= 0 ? wanted : Math.min(index, selectable.length - 1)
  const at = selectable[pos] ?? 0
  const sel = lines[at] as Extract<Line, { label: string }> | undefined
  const f = fit(W, H, 104, 40)
  // The explanation wraps: what the choices mean is read at the moment of choosing. It gets the rows the longest one
  // needs at this width (three where the window is wide), so a narrow window does not cut a sentence short, and the
  // list above does not jump as the cursor moves from row to row.
  const HELP_ROWS = clamp(Math.max(...lines.map(l => ("help" in l && l.help ? wrapLine(l.help, f.inner - 4).length : 0))), 3, Math.max(3, Math.floor(f.h / 3)))
  const listH = f.h - 5 - HELP_ROWS - (picking ? 1 : 0)
  const start = windowStart(at, listH, lines.length)
  useKeys(e => {
    if (listKeys(e, pos, selectable.length, setIndex, listH - 4, true)) return
    if (plain(e, "escape")) { e.preventDefault(); if (adding) { setAdding(false); setIndex(0) } else if (picking) { setPicking(undefined); setQuery(""); setIndex(back) } else app.close() }
    // while models are searched for, what is typed goes to the search: only Enter marks
    else if (picking) {
      if (plain(e, "return")) { e.preventDefault(); sel?.enter?.() }
      else if (plain(e, "right")) { e.preventDefault(); sel?.cycle?.(1) }
      else if (plain(e, "left")) { e.preventDefault(); sel?.cycle?.(-1) }
    }
    else if (plain(e, "return") || plain(e, "space")) { e.preventDefault(); if (sel?.enter) sel.enter(); else sel?.cycle?.(1) }
    else if (plain(e, "right")) { e.preventDefault(); sel?.cycle?.(1) }
    else if (plain(e, "left")) { e.preventDefault(); sel?.cycle?.(-1) }
  })
  // the names of models are longer than the labels of settings: their column is as wide as the longest, up to half the window
  const labelW = picking ? clamp(Math.max(...lines.map(l => ("label" in l ? Bun.stringWidth(l.label) : 0))) + 2, 18, Math.floor(f.inner * 0.5)) : Math.min(26, Math.floor(f.inner * 0.34))
  return <Frame W={W} H={H} width={104} height={40} title={adding ? "Settings · add endpoint" : picking ? `Settings · ${lab.providers.get(picking)?.name ?? picking} in research` : "Settings"} right={lab.loaded.issues.length ? `${lab.loaded.issues.length} config issue${lab.loaded.issues.length > 1 ? "s" : ""}` : undefined}
    footer={fitParts([sel?.enter ? `⏎ ${sel.verb ?? "change"}` : "", sel?.cycle ? "← → change" : "", adding || picking ? "Esc back" : "Esc close", "↑↓ choose", picking ? "type to search" : ""].filter(Boolean), f.inner)}
    scroll={{ start, shown: listH, total: lines.length }} onWheel={d => setIndex(clamp(pos + d * 3, 0, Math.max(0, selectable.length - 1)))}>
    {picking ? <SearchField value={query} onChange={v => { setQuery(v); setIndex(0) }} placeholder="Search its models" /> : null}
    {lines.slice(start, start + listH).map((l, k) => {
      const i = start + k
      if ("head" in l) return <box key={"h" + l.head} height={1} flexShrink={0} paddingLeft={1}><text fg={c.faint} attributes={BOLD} selectable={false}>{l.head.toUpperCase()}</text></box>
      const on = i === at
      return <Row key={i + l.label} selected={on} onPress={() => { setIndex(selectable.indexOf(i)); if (on) (l.enter ?? (() => l.cycle?.(1)))() }}>
        <text wrapMode="none" selectable={false}>
          <span fg={on ? c.accent : c.faint}>{on ? " ▸ " : "   "}</span>
          <span fg={c.text}>{pad(l.label, labelW)}</span>
          <span fg={c[l.tone ?? "text"]}>{crop((l.cycle && on ? "‹ " : "") + l.value + (l.cycle && on ? " ›" : ""), f.inner - 4 - labelW)}</span>
        </text>
      </Row>
    })}
    <box flexGrow={1} />
    {/* the rows that were counted are the rows that are drawn: broken at spaces only, so a file name stays in one piece */}
    <box height={HELP_ROWS + 1} flexShrink={0} paddingLeft={3} paddingRight={1} border={["top"]} borderColor={c.border} overflow="hidden">
      {(sel?.help ? wrapLine(sel.help, f.inner - 4) : []).map((row, i) => <text key={i} fg={c.muted} wrapMode="none" selectable={false}>{row}</text>)}
    </box>
  </Frame>
}
