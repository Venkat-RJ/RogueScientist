import { accessSync, chmodSync, constants, existsSync, lstatSync, readFileSync, readlinkSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs"
import { basename, dirname, resolve } from "node:path"
import { EFFORTS, PERMISSION_MODES as ALL_MODES, type Effort } from "../core/types"
import { configPath } from "../store/paths"
import { THEMES } from "./theme"
import { DEFAULT_CONFIG, DEFAULT_KEYS, DEFAULT_LIMITS, MAX_MINUTES, RESEARCH_ROLES, type ResearchRole, type AgentRoleConfig, type Config, type EndpointConfig, type LimitsConfig, type WorkflowConfig } from "./schema"

export interface ConfigIssue { path: string; message: string; level: "error" | "warning"; needsModelSelection?: boolean }
export interface LoadedConfig { config: Config; issues: ConfigIssue[]; path: string; exists: boolean }
/**
 * Whether a change reached the config file. `saved: false` means the file is exactly as it was, and `reason` is a
 * sentence for the person. `backup` is set when the rewrite dropped something Rogue Scientist does not write itself (comments,
 * hand layout): it is where the file as it was is kept.
 */
export type SaveResult = { saved: true; backup?: string } | { saved: false; reason: string }
export type ConfigWrite = LoadedConfig & SaveResult

const YAML = (Bun as any).YAML as { parse(text: string): unknown; stringify(value: unknown, replacer?: null, space?: number): string }
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v)
const isText = (v: unknown): v is string => typeof v === "string"
const isFlag = (v: unknown) => typeof v === "boolean"
const isAmount = (v: unknown) => typeof v === "number" && Number.isFinite(v) && v >= 0
const isTextList = (v: unknown): v is string[] => Array.isArray(v) && v.every(isText)
const isTextMap = (v: unknown) => isObj(v) && Object.values(v).every(isText)
const PERMISSION_MODES: string[] = ALL_MODES
const CATEGORIES = ["hosted", "open-weight", "local", "custom"]
/** Agents that need no entry in the file. sim is the scripted test agent. */
const BUILT_IN_AGENTS = ["claude", "codex", "sim"]
const SECRET_KEY = /^(api_?key|token|secret|password|authorization)$/i
const looksLikeSecret = (v: string) => /^(sk-|sk_|ghp_|xox[bp]-|AIza)[A-Za-z0-9_\-]{12,}/.test(v)
/** No setting nests anywhere near this deep, and the code that copies and serialises config recurses once per level. */
const MAX_DEPTH = 32
const TEXT = "text (put a number in quotes)", FLAG = "true or false (yes and no are read as text)"
/** For an issue whose message ends with what Rogue Scientist did about it on load: the problem alone, which is all that is true of a change that was refused. */
const problemAlone = new WeakMap<ConfigIssue, string>()

/** A value as a message can show it: never throws (a mapping with its own toString entry would), never long. */
function show(value: unknown): string {
  if (typeof value === "string") return JSON.stringify(value.length > 60 ? `${value.slice(0, 57)}...` : value)
  if (typeof value === "number") return String(value) // JSON has no NaN or Infinity and would call them null
  let s: string
  try { s = JSON.stringify(value) ?? String(value) } catch { s = `a value of type ${typeof value}` }
  return s.length > 60 ? `${s.slice(0, 57)}...` : s
}

/**
 * Look through a value for anything that looks like a credential, without recursion: a file can nest deeper than the
 * stack allows. `field` is the entry's own field the credential sits under. `deep` is set when the value nests
 * further than MAX_DEPTH; nothing below that is read.
 */
function scan(path: string, value: unknown): { secrets: Array<{ path: string; field: string }>; deep: boolean } {
  const secrets: Array<{ path: string; field: string }> = [], todo: Array<{ path: string; value: unknown; depth: number; field?: string }> = [{ path, value, depth: 0 }]
  let deep = false
  for (let i = 0; i < todo.length; i++) {
    const at = todo[i]!
    if (typeof at.value !== "object" || at.value === null) continue
    if (at.depth >= MAX_DEPTH) { deep = true; continue }
    const list = Array.isArray(at.value)
    for (const [k, v] of Object.entries(at.value)) {
      const p = list ? `${at.path}[${k}]` : `${at.path}.${k}`, field = at.field ?? k
      if (typeof v === "string" && ((!list && SECRET_KEY.test(k)) || looksLikeSecret(v))) secrets.push({ path: p, field })
      else todo.push({ path: p, value: v, depth: at.depth + 1, field })
    }
  }
  return { secrets, deep }
}

/** One limit, checked the same way at the top level and inside a workflow. `note` says the value was lowered to what a timer can run. */
function checkLimit(name: string, v: unknown): { value: number; note?: string } | { problem: string } {
  if (!isAmount(v)) return { problem: `"${name}" must be a non-negative number, got ${show(v)}.` }
  if (name.endsWith("_minutes") && (v as number) > MAX_MINUTES) return { value: MAX_MINUTES, note: `"${name}" is ${v}, more than a timer can run, so ${MAX_MINUTES} minutes (a little under 25 days) is used. Write 0 for no limit.` }
  return { value: v as number }
}

/**
 * Validate a parsed config. Unknown or malformed parts are reported and dropped
 * so one typo never prevents Rogue Scientist from starting. An entry (an endpoint, an
 * agent, a workflow) with an error in it is left out whole: running it with
 * part of what was written would do something other than what was written.
 */
export function validateConfig(raw: unknown): { config: Config; issues: ConfigIssue[] } {
  const issues: ConfigIssue[] = []
  const report = (level: ConfigIssue["level"]) => (path: string, message: string, onLoad?: string) => {
    const issue: ConfigIssue = { path, level, message: onLoad ? `${message} ${onLoad}` : message }
    if (onLoad) problemAlone.set(issue, message)
    issues.push(issue)
  }
  const err = report("error"), warn = report("warning")
  const config: Config = structuredClone(DEFAULT_CONFIG)
  if (raw == null) return { config, issues }
  if (!isObj(raw)) { err("", "The config file must be a YAML mapping at the top level."); return { config, issues } }

  const known = new Set(Object.keys(DEFAULT_CONFIG).concat("default_model", "instructions"))
  for (const key of Object.keys(raw)) if (!known.has(key)) warn(key, `Unknown setting ${show(key)} is ignored. Known settings: ${[...known].sort().join(", ")}.`)

  const str = (key: keyof Config) => {
    const v = raw[key]
    if (v === undefined) return
    if (typeof v !== "string") err(key, `"${key}" must be text, got ${typeof v}.`)
    else (config as any)[key] = v
  }
  str("theme"); str("default_agent"); str("default_model"); str("instructions")
  if (!THEMES.some(t => t.name === config.theme)) { warn("theme", `Unknown theme ${show(config.theme)}, so ${DEFAULT_CONFIG.theme} is used. Themes: ${THEMES.map(t => t.name).join(", ")}.`); config.theme = DEFAULT_CONFIG.theme }
  if (raw.reasoning_effort !== undefined) { if (!EFFORTS.includes(raw.reasoning_effort as Effort)) err("reasoning_effort", `"reasoning_effort" must be one of ${EFFORTS.join(", ")}.`); else config.reasoning_effort = raw.reasoning_effort as Effort }
  if (raw.mascot !== undefined) { if (typeof raw.mascot !== "boolean") err("mascot", `"mascot" must be true or false.`); else config.mascot = raw.mascot }
  if (raw.keep_awake !== undefined) { if (typeof raw.keep_awake !== "boolean") err("keep_awake", `"keep_awake" must be true or false.`); else config.keep_awake = raw.keep_awake }
  if (raw.sandbox !== undefined) { if (typeof raw.sandbox !== "boolean") err("sandbox", `"sandbox" must be true or false.`); else config.sandbox = raw.sandbox }
  if (raw.default_mode !== undefined) { if (raw.default_mode !== "general" && raw.default_mode !== "laboratory") err("default_mode", `"default_mode" must be general or laboratory.`); else config.default_mode = raw.default_mode }
  if (raw.startup !== undefined) { if (raw.startup !== "new" && raw.startup !== "restore") err("startup", `"startup" must be new or restore.`); else config.startup = raw.startup }
  if (raw.helpers !== undefined) { if (raw.helpers !== "ask" && raw.helpers !== "off") err("helpers", `"helpers" must be ask or off.`); else config.helpers = raw.helpers }
  if (raw.thinks_only !== undefined) { if (!Array.isArray(raw.thinks_only) || raw.thinks_only.some(x => typeof x !== "string")) err("thinks_only", `"thinks_only" must be a list of agent ids, for example ["grok-cli"].`); else config.thinks_only = raw.thinks_only as string[] }
  if (raw.research_roles !== undefined) {
    const o = raw.research_roles as Record<string, unknown>
    if (!o || typeof o !== "object" || Array.isArray(o) || Object.values(o).some(v => !RESEARCH_ROLES.includes(v as ResearchRole))) err("research_roles", `"research_roles" must name for an agent one of ${RESEARCH_ROLES.join(", ")}, for example {"codex-cli": "think"}.`)
    else config.research_roles = { ...(o as Record<string, ResearchRole>) }
  }
  if (raw.model_roles !== undefined) {
    const o = raw.model_roles as Record<string, unknown>
    const roles = (v: unknown) => !!v && typeof v === "object" && !Array.isArray(v) && Object.values(v as object).every(r => RESEARCH_ROLES.includes(r as ResearchRole))
    if (!o || typeof o !== "object" || Array.isArray(o) || !Object.values(o).every(roles)) err("model_roles", `"model_roles" must name for an agent its models, and for each model one of ${RESEARCH_ROLES.join(", ")}, for example {"claude-cli": {"sonnet": "paths"}}.`)
    else config.model_roles = Object.fromEntries(Object.entries(o as Record<string, Record<string, ResearchRole>>).filter(([, m]) => Object.keys(m).length).map(([id, m]) => [id, { ...m }]))
  }
  if (raw.think_models !== undefined) {
    const o = raw.think_models as Record<string, unknown>
    if (!o || typeof o !== "object" || Array.isArray(o) || Object.values(o).some(v => !Array.isArray(v) || v.some(x => typeof x !== "string" || !x.trim()))) err("think_models", `"think_models" must name for an agent a list of its models, for example {"groq": ["openai/gpt-oss-120b"]}.`)
    else config.think_models = Object.fromEntries(Object.entries(o as Record<string, string[]>).map(([id, list]) => [id, [...new Set(list.map(x => x.trim()))]]))
  }
  if (raw.permission_mode !== undefined) {
    if (!PERMISSION_MODES.includes(raw.permission_mode as string)) err("permission_mode", `"permission_mode" must be one of ${PERMISSION_MODES.join(", ")}.`)
    else config.permission_mode = raw.permission_mode as Config["permission_mode"]
  }

  if (raw.keys !== undefined) {
    if (!isObj(raw.keys)) err("keys", `"keys" must map action names to key chords, e.g. palette: ctrl+p.`)
    else for (const [action, chord] of Object.entries(raw.keys)) {
      const parsed = typeof chord === "string" ? parseChord(chord) : null
      // Object.hasOwn, here and below: constructor and toString are in every object, and are not actions, limits or agents
      if (!Object.hasOwn(DEFAULT_KEYS, action)) warn(`keys.${action}`, `Unknown action ${show(action)}. Actions: ${Object.keys(DEFAULT_KEYS).join(", ")}.`)
      else if (!parsed) err(`keys.${action}`, chordProblem(chord)!)
      else if (typesText(parsed)) warn(`keys.${action}`, chordProblem(chord)!, `${action} stays on ${DEFAULT_KEYS[action]}.`)
      else config.keys[action] = chordText(parsed)
    }
  }
  // Two actions on one chord means one of them can never be reached: say so and put one back. Putting an action back
  // can land it on a chord another action took, so this repeats until none is left. It ends because every round
  // returns one more action to its default, and the defaults do not clash with each other.
  for (;;) {
    const taken = new Map<string, string>()
    let clash: [string, string] | undefined
    for (const [action, chord] of Object.entries(config.keys)) {
      if (action === "newline") continue // read by the message box, which also takes Shift+Enter for it: a shared chord does not make it unreachable
      const first = taken.get(chord)
      if (first) { clash = [first, action]; break }
      taken.set(chord, action)
    }
    if (!clash) break
    const [first, second] = clash
    const loser = config.keys[second] !== DEFAULT_KEYS[second] ? second : first
    err(`keys.${loser}`, `${show(config.keys[loser])} is used for both ${first} and ${second}.`, `${loser} was put back to ${DEFAULT_KEYS[loser]}.`)
    config.keys[loser] = DEFAULT_KEYS[loser]!
  }

  const readLimits = (p: string, given: Record<string, unknown>) => {
    const values: Partial<LimitsConfig> = {}
    let ok = true
    for (const [k, v] of Object.entries(given)) {
      if (!Object.hasOwn(DEFAULT_LIMITS, k)) { warn(`${p}.${k}`, `Unknown limit ${show(k)}. Limits: ${Object.keys(DEFAULT_LIMITS).join(", ")}.`); continue }
      const checked = checkLimit(k, v)
      if ("problem" in checked) { err(`${p}.${k}`, checked.problem); ok = false; continue }
      if (checked.note) warn(`${p}.${k}`, checked.note)
      values[k as keyof LimitsConfig] = checked.value
    }
    return { values, ok }
  }
  if (raw.limits !== undefined) {
    if (!isObj(raw.limits)) err("limits", `"limits" must be a mapping.`)
    else Object.assign(config.limits, readLimits("limits", raw.limits).values)
  }

  /** The entries of a section that maps names to mappings, each with what `scan` found in it. */
  const entries = (key: "endpoints" | "acp_agents" | "mcp_servers" | "agents" | "workflows" | "providers", shape: string) => {
    const section = raw[key], out: Array<[name: string, value: unknown, path: string, secrets: Array<{ path: string; field: string }>]> = []
    if (section === undefined) return out
    if (!isObj(section)) { err(key, `"${key}" must ${shape}`); return out }
    for (const [name, value] of Object.entries(section)) {
      const p = `${key}.${name}`, found = scan(p, value)
      // in a plain object __proto__ is not a name: storing an entry under it would replace the prototype of the whole section
      if (name === "__proto__") err(p, `"__proto__" cannot be used as a name.`)
      else if (found.deep) err(p, `Nested more than ${MAX_DEPTH} levels deep, so it was not loaded.`)
      else out.push([name, value, p, found.secrets])
    }
    return out
  }
  /** Optional fields of one entry: each one that is present has to pass its test. */
  const fields = (p: string, entry: Record<string, unknown>, spec: Record<string, [test: (v: unknown) => boolean, expected: string]>) => {
    let ok = true
    for (const [k, [test, expected]] of Object.entries(spec)) if (entry[k] !== undefined && !test(entry[k])) { err(`${p}.${k}`, `"${k}" must be ${expected}, got ${show(entry[k])}.`); ok = false }
    return ok
  }
  /** Report every credential found in an entry. The file's contents reach command lines and logs, so what holds one is not loaded. */
  const credentials = (secrets: Array<{ path: string; field: string }>, lost: string, instead: string) => {
    for (const s of secrets) err(s.path, `This looks like a credential, so ${lost} was not loaded. Keys are not stored in this file: ${instead}`)
    return secrets.length > 0
  }

  for (const [name, e, p, secrets] of entries("endpoints", "map a name to { base_url, api_key_env, models }.")) {
    if (!/^[a-z0-9][a-z0-9_-]*$/i.test(name)) { err(p, `Endpoint names start with a letter or digit and may only use letters, digits, "-" and "_".`); continue }
    if (name === "auto" || BUILT_IN_AGENTS.includes(name)) { err(p, `${show(name)} is reserved. Give this endpoint a different name.`); continue }
    if (!isObj(e)) { err(p, `Must be a mapping with at least base_url.`); continue }
    let ok = !credentials(secrets, "this endpoint", "export it in your shell and give the name of that variable in api_key_env.")
    const bad = (path: string, message: string) => { err(path, message); ok = false }
    if (!isText(e.base_url) || !/^https?:\/\//.test(e.base_url)) bad(`${p}.base_url`, `base_url must be an http(s) URL such as http://localhost:11434/v1.`)
    if (e.api_key_env !== undefined && (!isText(e.api_key_env) || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(e.api_key_env))) bad(`${p}.api_key_env`, `api_key_env must be the NAME of an environment variable, e.g. OPENROUTER_API_KEY.`)
    if (e.models !== undefined && !isTextList(e.models)) bad(`${p}.models`, `models must be a list of model ids.`)
    if (e.category !== undefined && !CATEGORIES.includes(e.category as string)) bad(`${p}.category`, `category must be ${CATEGORIES.slice(0, -1).join(", ")} or ${CATEGORIES.at(-1)}.`)
    if (!fields(p, e, { name: [isText, TEXT], headers: [isTextMap, "a mapping of header names to text"], context_window: [isAmount, "a non-negative number"] })) ok = false
    if (ok) config.endpoints[name] = e as unknown as EndpointConfig
  }

  for (const key of ["acp_agents", "mcp_servers"] as const) for (const [name, e, p, secrets] of entries(key, "map a name to { command, args }.")) {
    if (!isObj(e) || !isText(e.command) || !e.command) { err(p, `Needs a "command" to run.`); continue }
    const typed = fields(p, e, { args: [isTextList, "a list of text, for example args: [--acp]"], env: [isTextMap, "a mapping of variable names to text (put numbers in quotes)"], name: [isText, TEXT] })
    const withKey = key === "acp_agents"
      ? credentials(secrets, "this agent", "export it in your shell before starting Rogue Scientist, and the agent inherits it.")
      : credentials(secrets, "this server", "set the server up in the agent's own MCP settings instead.")
    if (key === "acp_agents" && typed && !withKey) warn(p, "External agent commands are ignored. Configure a model endpoint instead.")
    if (key !== "acp_agents" && typed && !withKey) (config[key] as Record<string, unknown>)[name] = e
  }

  for (const [name, a, p] of entries("agents", "map a role name to { runtime, model }.")) {
    if (!isObj(a) || !isText(a.runtime) || !a.runtime.trim()) { err(p, `Needs a "runtime", e.g. runtime: openai.`); continue }
    let ok = fields(p, a, { model: [isText, TEXT], instructions: [isText, TEXT] })
    if (a.permission_mode !== undefined && !PERMISSION_MODES.includes(a.permission_mode as string)) { err(`${p}.permission_mode`, `Must be one of ${PERMISSION_MODES.join(", ")}.`); ok = false }
    if (ok) config.agents[name] = a as unknown as AgentRoleConfig
  }

  for (const [name, w, p] of entries("workflows", "map a name to { steps: [...] }.")) {
    if (!isObj(w) || !Array.isArray(w.steps) || !w.steps.length) { err(p, `Needs a non-empty "steps" list.`); continue }
    let ok = fields(p, w, { description: [isText, TEXT], peer_messages: [isFlag, FLAG] })
    const bad = (path: string, message: string) => { err(path, message); ok = false }
    const ids = new Set<string>()
    w.steps.forEach((s: unknown, i: number) => {
      const sp = `${p}.steps[${i}]`
      if (!isObj(s)) { bad(sp, `Each step is a mapping with agent and task.`); return }
      if (!isText(s.agent)) bad(`${sp}.agent`, `Step needs an "agent" (a name under agents:).`)
      else if (!Object.hasOwn(config.agents, s.agent)) bad(`${sp}.agent`, `Agent ${show(s.agent)} is not defined under agents:. Defined: ${Object.keys(config.agents).join(", ") || "none"}.`)
      if (!isText(s.task) || !s.task.trim()) bad(`${sp}.task`, `Step needs a "task" prompt.`)
      // the runner uses an id as written, so one that is not text would be a different id there than here
      if (s.id !== undefined && (!isText(s.id) || !s.id.trim())) bad(`${sp}.id`, `"id" must be a name in text, for example id: review. Got ${show(s.id)}.`)
      const id = isText(s.id) ? s.id : `step${i + 1}`
      if (ids.has(id)) bad(`${sp}.id`, `Duplicate step id ${show(id)}.`)
      // a step can only build on the steps before it: nothing later has an output yet
      const earlier = (ref: unknown) => isText(ref) && ref !== id && ids.has(ref)
      if (s.revise !== undefined && !earlier(s.revise)) bad(`${sp}.revise`, `"revise" must name an earlier step id.`)
      if (isText(s.task)) for (const m of s.task.matchAll(/\{\{\s*steps\.([\w-]+)\.output\s*\}\}/g))
        if (!earlier(m[1])) bad(`${sp}.task`, `Refers to step "${m[1]}", which is not an earlier step.`)
      if (s.share !== undefined) {
        // a word instead of a list is read letter by letter by the runner, and a name it does not know shares nothing
        if (!isTextList(s.share)) bad(`${sp}.share`, `"share" must be a list, for example share: [diff]. Got ${show(s.share)}.`)
        else for (const item of s.share) if (item !== "diff" && item !== "input" && !earlier(item.replace(/\.output$/, ""))) bad(`${sp}.share`, `"share" lists ${show(item)}, which is not diff, input or the id of an earlier step.`)
      }
      // any text counts as yes where the runner tests these, so "optional: no" would make the step optional
      if (!fields(sp, s, { parallel: [isText, TEXT], until: [v => isText(v) && !!v.trim() && !/[\r\n]/.test(v.trim()), "a single final decision line (for example until: APPROVED)"], optional: [isFlag, FLAG] })) ok = false
      ids.add(id)
    })
    if (w.isolation !== undefined && !["shared", "worktree"].includes(w.isolation as string)) bad(`${p}.isolation`, `isolation must be shared or worktree.`)
    let limits: Partial<LimitsConfig> | undefined
    if (w.limits !== undefined) {
      if (!isObj(w.limits)) bad(`${p}.limits`, `"limits" must be a mapping, for example limits: { max_retries: 2 }. Got ${show(w.limits)}.`)
      else { const read = readLimits(`${p}.limits`, w.limits); limits = read.values; if (!read.ok) ok = false }
    }
    if (ok) config.workflows[name] = { ...(w as unknown as WorkflowConfig), ...(limits ? { limits } : {}) }
  }

  for (const [name, settings, p, secrets] of entries("providers", "be a mapping.")) {
    // every line under the name commented out, as one does to go back to the defaults, leaves the name with nothing
    if (settings === null) { warn(p, `Nothing is set under ${show(name)}, so its defaults are used. Remove the line or put a setting under it.`); continue }
    if (!isObj(settings)) { err(p, `Must be a mapping of settings, for example enabled: true. Got ${show(settings)}.`); continue }
    // these are separate switches (command, effort, approval_policy): dropping them all for one stray key would loosen what the rest asked for
    const kept = { ...settings }
    for (const s of secrets) delete kept[s.field]
    credentials(secrets, "it", "agents sign in on their own. The other settings here are kept.")
    if (name === "claude" || name === "codex") { if (!secrets.length) warn(p, "Legacy CLI settings are ignored. Select a model provider instead.") }
    else config.providers[name] = kept
  }

  const agents = ["auto", "sim", "codex-cli", "claude-cli", "antigravity", "openai", "anthropic", "openrouter", ...Object.keys(config.endpoints)]
  if (process.env.ROGUESCIENTIST_SIM_STANDINS === "1") agents.push("claude", "codex")
  if (!agents.includes(config.default_agent)) {
    warn("default_agent", `${show(config.default_agent)} is unavailable. Choose codex-cli, claude-cli, antigravity, openai, anthropic, openrouter, or a configured model endpoint.`)
    if (config.default_agent === "chatgpt" || config.default_agent === "claude" || config.default_agent === "codex" || config.default_agent.startsWith("acp:"))
      issues[issues.length - 1]!.needsModelSelection = true
    delete config.default_model
    config.default_agent = DEFAULT_CONFIG.default_agent
  }
  return { config, issues }
}

export function parseChord(chord: string): { ctrl: boolean; alt: boolean; shift: boolean; name: string } | null {
  const parts = chord.toLowerCase().trim().split("+").map(s => s.trim())
  const name = parts.pop()
  if (!name) return null
  const mods = new Set(parts)
  for (const m of mods) if (!["ctrl", "alt", "shift", "meta", "option"].includes(m)) return null
  if (!/^(f\d{1,2}|[a-z0-9]|space|tab|escape|return|up|down|left|right|pageup|pagedown|home|end|[\[\]\\\/,.;'`=-])$/.test(name)) return null
  return { ctrl: mods.has("ctrl"), alt: mods.has("alt") || mods.has("meta") || mods.has("option"), shift: mods.has("shift"), name }
}
type Chord = NonNullable<ReturnType<typeof parseChord>>
/** One spelling per chord (ctrl, alt, shift, then the key). "Ctrl + K" and "ctrl+k", or "option+x" and "alt+x", are then the same text, and the text is what key presses are matched against. */
const chordText = (c: Chord) => [c.ctrl && "ctrl", c.alt && "alt", c.shift && "shift", c.name].filter(Boolean).join("+")
/** A key that types a character, with nothing held that stops it typing. As a shortcut it would take that character away from every message box. */
const typesText = (c: Chord) => !c.ctrl && !c.alt && (c.name.length === 1 || c.name === "space")
/** Why this cannot be a shortcut, or undefined when it can. The validator and the settings prompt say the same thing. */
export function chordProblem(chord: unknown): string | undefined {
  const parsed = typeof chord === "string" ? parseChord(chord) : null
  if (!parsed) return `${show(chord)} is not a key chord. Use forms like ctrl+g, f2, alt+x.`
  if (typesText(parsed)) return `${show(chordText(parsed))} types a character, so it cannot be a shortcut. Add ctrl or alt, or use a key such as f6.`
  return undefined
}

const systemReason = (e: unknown) => String((e as Error)?.message ?? e).split(", ")[0]!
/** The file as text and as a parsed document, or why there is neither. Undefined when there is no file. */
function readDoc(path: string): { text: string; doc: unknown } | { failed: "read" | "parse"; why: string } | undefined {
  if (!existsSync(path)) return undefined
  let text: string
  try { text = readFileSync(path, "utf8") } catch (e) { return { failed: "read", why: systemReason(e) } }
  try { return { text, doc: YAML.parse(text) } } catch (e) { return { failed: "parse", why: (e as Error).message } }
}

export function loadConfig(path = configPath()): LoadedConfig {
  const file = readDoc(path)
  if (!file) return { config: structuredClone(DEFAULT_CONFIG), issues: [], path, exists: false }
  if ("failed" in file) return { config: structuredClone(DEFAULT_CONFIG), path, exists: true, issues: [{ path: "", level: "error", message: `Could not ${file.failed} ${path}: ${file.why}. Defaults are in use until it is fixed.` }] }
  return { ...validateConfig(file.doc), path, exists: true }
}

const FIRST_LINE = "# Rogue Scientist configuration. See docs/configuration.md.\n"
const HEADER = FIRST_LINE + "# Changing a setting in the app rewrites this file without comments. A file with hand edits is first kept next to it under a .bak name.\n"
/**
 * The settings as Rogue Scientist writes them under its header. The text is read back and written again until it reads back
 * as itself, because Bun spells a floating-point 0 as "+0" and reads that as a plain 0: without this a file Rogue Scientist
 * wrote could look hand-edited the next time.
 */
function render(doc: unknown): string {
  let text = YAML.stringify(doc, null, 2)
  for (let i = 0; i < 3; i++) { const again = YAML.stringify(YAML.parse(text), null, 2); if (again === text) break; text = again }
  return `${text}\n`
}
/** Where a write has to land for the path to keep meaning what it means now: a config file that is a link (into a dotfiles repository, say) stays one. */
function writeTarget(path: string): string {
  try { return realpathSync(path) } catch { /* no file yet, or a link to one that is not there yet */ }
  try { if (lstatSync(path).isSymbolicLink()) return resolve(dirname(path), readlinkSync(path)) } catch { /* no file yet */ }
  return path
}
/** Keep `text` beside the config file, under the first .bak name that is free or already holds exactly this. An earlier backup is never overwritten. */
function keepCopy(path: string, text: string): string {
  for (let n = 1; ; n++) {
    const copy = n === 1 ? `${path}.bak` : `${path}.bak.${n}`
    if (!existsSync(copy)) { writeFileSync(copy, text, { flag: "wx" }); return copy }
    try { if (readFileSync(copy, "utf8") === text) return copy } catch { /* not a file Rogue Scientist can read: leave it and take the next name */ }
  }
}

/**
 * Change settings from inside the app. Reads the current file, applies the
 * edit to the raw document (so settings Rogue Scientist does not know stay intact),
 * validates, and writes atomically.
 *
 * The file is never replaced by less than it held. One that cannot be read or
 * parsed is left alone and the change is refused. Comments and hand layout
 * do not survive the YAML serializer, so a file that has any is first copied
 * to a .bak name beside it. An error that was already in the file does not
 * block a change; an error the change itself adds does.
 *
 * When the change is refused, `config` and `issues` describe the document as
 * edited, to show what was wrong with it. None of that is in effect.
 */
export function updateConfig(edit: (raw: Record<string, any>) => void, path = configPath()): ConfigWrite {
  const name = basename(path)
  const refuse = (reason: string, shown: LoadedConfig = loadConfig(path)): ConfigWrite => ({ ...shown, saved: false, reason: `Not saved: ${reason}` })
  const file = readDoc(path)
  if (file && "failed" in file) return refuse(file.failed === "parse" ? `${name} has a syntax error (${file.why.replace(/^YAML Parse error: /, "")}). Fix it in the file, then try again.` : `${name} could not be read (${file.why}).`)
  if (file && file.doc != null && !isObj(file.doc)) return refuse(`${name} does not hold settings as "name: value" lines. Fix it in the file, then try again.`)
  const target = writeTarget(path)
  // replacing a file by renaming another over it does not ask the file's own permissions, so ask them here
  if (file) try { accessSync(target, constants.W_OK) } catch { return refuse(`${name} is read-only. Make it writable, or change the setting in the file by hand.`) }

  const doc = ((file?.doc ?? {}) as Record<string, any>), asItIs = render(doc)
  let backup: string | undefined
  // Anything in the file that Rogue Scientist would not write itself is lost by a rewrite, so it is copied before going further.
  if (file && file.text.trim() && file.text !== HEADER + asItIs && file.text !== FIRST_LINE + asItIs) {
    try { backup = keepCopy(path, file.text) } catch (e) { return refuse(`a copy of ${name} as it is could not be kept (${systemReason(e)}), and saving would lose its comments.`) }
  }

  const errors = (found: ConfigIssue[]) => found.filter(i => i.level === "error")
  const had = new Set(errors(validateConfig(doc).issues).map(i => `${i.path}\n${i.message}`))
  edit(doc)
  const result = validateConfig(doc), added = errors(result.issues).filter(i => !had.has(`${i.path}\n${i.message}`))
  if (added.length) return refuse(`${added[0]!.path}: ${problemAlone.get(added[0]!) ?? added[0]!.message}${added.length > 1 ? ` (and ${added.length - 1} more)` : ""}`, { ...result, path, exists: !!file })

  const next = render(doc)
  if (file && next === asItIs) return { ...result, path, exists: true, saved: true } // the file already says this: nothing to write, nothing lost
  const tmp = `${target}.${process.pid}.tmp`
  try {
    writeFileSync(tmp, HEADER + next)
    if (file) chmodSync(tmp, statSync(target).mode & 0o7777)
    renameSync(tmp, target)
  } catch (e) {
    rmSync(tmp, { force: true })
    return refuse(`${name} could not be written (${systemReason(e)}).`)
  }
  return { ...result, path, exists: true, saved: true, backup }
}
