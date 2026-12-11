import { describe, expect, test } from "bun:test"
import { chmodSync, lstatSync, mkdirSync, readFileSync, readdirSync, statSync, symlinkSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { chordProblem, loadConfig, parseChord, updateConfig, validateConfig, type ConfigIssue, type SaveResult } from "../src/config/config"
import { DEFAULT_KEYS, DEFAULT_LIMITS, MAX_MINUTES } from "../src/config/schema"
import { buildProviders } from "../src/providers/registry"
import { matches } from "../src/ui/context"
import { makeLab, tempDir } from "./helpers"

const YAML = (Bun as any).YAML as { parse(text: string): any }
const ev = (o: any) => ({ name: "", ctrl: false, meta: false, option: false, shift: false, ...o }) as any
const where = (issues: ConfigIssue[]) => issues.map(i => `${i.level} ${i.path}`)
const said = (issues: ConfigIssue[], path: string) => issues.find(i => i.path === path)?.message ?? `(no issue at ${path})`

describe("config", () => {
  test("defaults when the file is missing", () => {
    const loaded = loadConfig(join(tempDir(), "nope.yaml"))
    expect(loaded.exists).toBe(false); expect(loaded.issues).toHaveLength(0)
    expect(loaded.config.theme).toBe("roguescientist"); expect(loaded.config.keys.leader).toBe(DEFAULT_KEYS.leader)
  })
  test("bad values are reported with a way forward and do not stop the rest loading", () => {
    const { config, issues } = validateConfig({ theme: "nord", permission_mode: "yolo", mascot: "yes", limits: { max_retries: -1, max_messages: 5 }, keys: { palette: "ctrl+k", nonsense: "x", leader: "banana+" }, wat: 1 })
    expect(config.theme).toBe("nord"); expect(config.permission_mode).toBe("allow-all"); expect(config.limits.max_messages).toBe(5); expect(config.limits.max_retries).toBe(1)
    expect(config.keys.palette).toBe("ctrl+k"); expect(config.keys.leader).toBe("ctrl+g")
    const text = issues.map(i => `${i.path}: ${i.message}`).join("\n")
    expect(text).toContain("permission_mode"); expect(text).toContain("allow-all, ask, accept-edits, read-only")
    expect(text).toContain("mascot"); expect(text).toContain("limits.max_retries"); expect(text).toContain("keys.leader"); expect(text).toContain('Unknown setting "wat"')
  })
  test("what an agent does in research and the models it thinks with are read, and a wrong word is said and left out", () => {
    const ok = validateConfig({ research_roles: { "codex-cli": "think", google: "both", zai: "off", "grok-cli": "paths" }, think_models: { groq: ["a/b", " a/b ", "c"] } })
    expect(ok.issues).toEqual([])
    expect(ok.config.research_roles).toEqual({ "codex-cli": "think", google: "both", zai: "off", "grok-cli": "paths" }); expect(ok.config.think_models).toEqual({ groq: ["a/b", "c"] })
    const none = validateConfig({})
    expect(none.config.research_roles).toEqual({}); expect(none.config.think_models).toEqual({})
    const bad = validateConfig({ research_roles: { claude: "researcher" }, think_models: { groq: "one" } })
    expect(bad.issues.map(i => [i.path, i.level])).toEqual([["research_roles", "error"], ["think_models", "error"]])
    expect(bad.issues[0]!.message).toContain('"research_roles" must name for an agent one of both, think, paths, off'); expect(bad.issues[1]!.message).toContain('"think_models" must name for an agent a list of its models')
    expect(bad.config.research_roles).toEqual({}); expect(bad.config.think_models).toEqual({})
    // what one model of an agent does: by agent, then by model, the same four words; an agent with nothing under it is left out
    const models = validateConfig({ model_roles: { "claude-cli": { "claude-sonnet-5-5": "paths", sonnet: "paths" }, groq: {} } })
    expect(models.issues).toEqual([]); expect(models.config.model_roles).toEqual({ "claude-cli": { "claude-sonnet-5-5": "paths", sonnet: "paths" } })
    expect(none.config.model_roles).toEqual({})
    for (const wrong of [{ "claude-cli": "paths" }, { "claude-cli": { sonnet: "researcher" } }, ["sonnet"], "paths"]) {
      const r = validateConfig({ model_roles: wrong })
      expect(r.issues.map(i => [i.path, i.level, i.message])).toEqual([["model_roles", "error", '"model_roles" must name for an agent its models, and for each model one of both, think, paths, off, for example {"claude-cli": {"sonnet": "paths"}}.']])
      expect(r.config.model_roles).toEqual({})
    }
  })
  test("credentials in the file are rejected, never loaded", () => {
    const { config, issues } = validateConfig({ endpoints: { openai: { base_url: "https://api.openai.com/v1", api_key: "sk-abcdefghijklmnopqrstuvwxyz123456" } } })
    expect(issues.some(i => i.level === "error" && /credential/i.test(i.message))).toBe(true)
    expect(JSON.stringify(config)).not.toContain("sk-abcdefghijklmnop")
  })
  test("endpoint names cannot replace a built-in agent or the automatic selection", () => {
    const endpoint = { base_url: "http://localhost:11434/v1" }
    const { config, issues } = validateConfig({ endpoints: { auto: endpoint, claude: endpoint, codex: endpoint, sim: endpoint, ollama: endpoint } })
    expect(where(issues)).toEqual(["error endpoints.auto", "error endpoints.claude", "error endpoints.codex", "error endpoints.sim"])
    expect(config.endpoints).toEqual({ ollama: endpoint })
  })
  test("workflows are checked against the agents they name", () => {
    const { issues, config } = validateConfig({
      agents: { builder: { runtime: "codex" }, critic: { runtime: "claude", permission_mode: "read-only" } },
      workflows: { good: { steps: [{ id: "a", agent: "builder", task: "{{input}}" }, { agent: "critic", task: "review {{steps.a.output}}", until: "APPROVED", revise: "a" }] }, bad: { steps: [{ agent: "nobody", task: "x" }] } },
    })
    expect(Object.keys(config.workflows)).toContain("good")
    expect(issues.some(i => i.path.startsWith("workflows.bad") && i.message.includes("nobody"))).toBe(true)
  })
  test("updateConfig writes atomically, keeps other settings and re-validates", () => {
    const path = join(tempDir(), "config.yaml")
    writeFileSync(path, "theme: nord\nlimits:\n  max_retries: 3\n")
    const next = updateConfig(raw => { raw.default_agent = "openai" }, path)
    expect(next.config.default_agent).toBe("openai"); expect(next.config.theme).toBe("nord"); expect(next.config.limits.max_retries).toBe(3)
    expect(readFileSync(path, "utf8")).toContain("default_agent: openai")
    expect(loadConfig(path).config.default_agent).toBe("openai")
  })
  test("a file that is not YAML is reported instead of crashing", () => {
    const path = join(tempDir(), "config.yaml")
    writeFileSync(path, "theme: [unclosed\n  : :")
    const loaded = loadConfig(path)
    expect(loaded.issues.length).toBeGreaterThan(0); expect(loaded.config.theme).toBe("roguescientist")
  })
  test("the example files pass their own check", () => {
    for (const name of ["config.yaml", "collaboration.yaml"]) expect(loadConfig(join(import.meta.dir, "../examples", name)).issues).toEqual([])
  })
})

describe("what the config check catches", () => {
  test("an unknown theme or default agent is reported with what is accepted, and what is used instead is in the settings", () => {
    const { config, issues } = validateConfig({ theme: "banana", default_agent: "nonexistent" })
    expect(config.theme).toBe("roguescientist"); expect(config.default_agent).toBe("auto"); expect(where(issues)).toEqual(["warning theme", "warning default_agent"])
    expect(said(issues, "theme")).toContain('Unknown theme "banana"'); expect(said(issues, "theme")).toContain("tokyo-night")
    expect(said(issues, "default_agent")).toContain('"nonexistent" is unavailable'); expect(said(issues, "default_agent")).toContain("anthropic")
    for (const raw of [{ theme: "lab-coat" }, { default_agent: "openai" }, { default_agent: "anthropic" }, { default_agent: "ollama", endpoints: { ollama: { base_url: "http://localhost:11434/v1" } } }]) {
      const ok = validateConfig(raw)
      expect(ok.issues).toEqual([]); expect(ok.config).toMatchObject({ theme: raw.theme ?? "roguescientist", default_agent: raw.default_agent ?? "auto" })
    }
  })
  test("`roguescientist config check` lists them instead of saying that no problems were found", async () => {
    const home = tempDir()
    writeFileSync(join(home, "config.yaml"), "theme: banana\ndefault_agent: nonexistent\n")
    const p = Bun.spawn(["bun", join(import.meta.dir, "../src/main.tsx"), "config", "check"], { env: { ...process.env, HOME: home, ROGUESCIENTIST_HOME: home }, stdin: "ignore", stdout: "pipe", stderr: "pipe" })
    const [out] = await Promise.all([new Response(p.stdout).text(), p.exited])
    expect(out).toContain('theme: Unknown theme "banana"'); expect(out).toContain('default_agent: "nonexistent" is unavailable'); expect(out).not.toContain("no problems found")
  })
  test("a time limit longer than a timer can run is lowered to the longest that works, with a warning", () => {
    expect(MAX_MINUTES).toBe(35791); expect(MAX_MINUTES * 60_000).toBeLessThanOrEqual(2 ** 31 - 1); expect((MAX_MINUTES + 1) * 60_000).toBeGreaterThan(2 ** 31 - 1)
    const { config, issues } = validateConfig({ limits: { max_turn_minutes: 99999, max_run_minutes: 1e9, max_messages: 1e9 }, agents: { dev: { runtime: "sim" } }, workflows: { w: { limits: { max_run_minutes: 99999 }, steps: [{ agent: "dev", task: "go" }] } } })
    expect(config.limits).toMatchObject({ max_turn_minutes: MAX_MINUTES, max_run_minutes: MAX_MINUTES, max_messages: 1e9 }); expect(config.workflows.w!.limits).toEqual({ max_run_minutes: MAX_MINUTES })
    expect(where(issues)).toEqual(["warning limits.max_turn_minutes", "warning limits.max_run_minutes", "warning workflows.w.limits.max_run_minutes"])
    expect(said(issues, "limits.max_turn_minutes")).toContain("35791 minutes"); expect(said(issues, "limits.max_turn_minutes")).toContain("0 for no limit")
    // at the bound, and with 0 for no limit, there is nothing to say
    expect(validateConfig({ limits: { max_turn_minutes: MAX_MINUTES, max_run_minutes: 0 } }).issues).toEqual([])
  })
  test("a turn under a time limit from the file that no timer can hold runs to its end instead of being cancelled at once", async () => {
    const { lab } = await makeLab({ limits: validateConfig({ limits: { max_turn_minutes: 99999 } }).config.limits })
    const s = lab.createSession({ target: { provider: "sim" }, cwd: "/tmp" })
    await lab.send(s.record.id, "summarize the project"); await lab.waitForTurn(s.record.id)
    expect(s.record.status).toBe("idle"); expect(s.items.filter(i => i.kind === "notice")).toEqual([]); expect(s.items.at(-1)!.kind).toBe("assistant")
  })
  test("an entry holding a credential is not loaded in any section, and the message says what to do in that section", () => {
    const { config, issues } = validateConfig({
      endpoints: { x: { base_url: "http://localhost:1/v1", api_key: "sk-abcdefghijklmnopqrstuv" } },
      mcp_servers: { gh: { command: "npx", env: { GITHUB_TOKEN: "ghp_abcdefghijklmnopqrstuv" } }, files: { command: "npx", args: ["-y", "server-filesystem"] } },
      acp_agents: { helper: { command: "helper", env: { TOKEN: "hunter2hunter2" } } },
      providers: { claude: { token: "hunter2hunter2", command: "/opt/claude" }, codex: { approval_policy: "untrusted", env: { api_key: "hunter2hunter2" } } },
    })
    expect(JSON.stringify(config)).not.toMatch(/abcdefghijklmnop|hunter2/)
    expect(config.endpoints).toEqual({}); expect(config.acp_agents).toEqual({}); expect(config.mcp_servers).toEqual({ files: { command: "npx", args: ["-y", "server-filesystem"] } })
    // a provider's other settings are separate switches and stay: losing approval_policy along with the key would loosen what was asked for
    expect(config.providers).toEqual({})
    expect(where(issues).sort()).toEqual(["error acp_agents.helper.env.TOKEN", "error endpoints.x.api_key", "error mcp_servers.gh.env.GITHUB_TOKEN", "error providers.claude.token", "error providers.codex.env.api_key"])
    expect(said(issues, "endpoints.x.api_key")).toContain("api_key_env")
    // api_key_env exists for endpoints only, so the other sections do not send the person there
    expect(said(issues, "mcp_servers.gh.env.GITHUB_TOKEN")).toContain("the agent's own MCP settings"); expect(said(issues, "mcp_servers.gh.env.GITHUB_TOKEN")).not.toContain("api_key_env")
    expect(said(issues, "acp_agents.helper.env.TOKEN")).toContain("export it in your shell"); expect(said(issues, "acp_agents.helper.env.TOKEN")).not.toContain("api_key_env")
    expect(said(issues, "providers.claude.token")).toContain("The other settings here are kept"); expect(said(issues, "providers.claude.token")).not.toContain("api_key_env")
    // arguments end up on a command line as much as env does, so a key among them counts too
    const inArgs = validateConfig({ mcp_servers: { cli: { command: "server", args: ["--key", "sk-abcdefghijklmnopqrstuv"] } } })
    expect(inArgs.config.mcp_servers).toEqual({}); expect(where(inArgs.issues)).toEqual(["error mcp_servers.cli.args[1]"])
  })
  test("a number that is not one is named as what it is", () => {
    const { issues } = validateConfig(YAML.parse("limits:\n  max_retries: .nan\n  max_messages: .inf\n"))
    expect(said(issues, "limits.max_retries")).toContain("got NaN"); expect(said(issues, "limits.max_messages")).toContain("got Infinity")
  })
  test("a provider entry with nothing under it is reported and left out, so the providers can still be built", () => {
    // every line under the name commented out, as one does to go back to the defaults
    const empty = validateConfig(YAML.parse("providers:\n  claude:\n    # command: /opt/claude\n  codex:\n    approval_policy: untrusted\n"))
    expect(empty.config.providers).toEqual({}); expect(where(empty.issues)).toEqual(["warning providers.claude", "warning providers.codex"])
    expect(() => buildProviders(empty.config)).not.toThrow()
    const wrong = validateConfig({ providers: { claude: "/opt/claude", codex: ["x"], sim: 5 } })
    expect(wrong.config.providers).toEqual({}); expect(where(wrong.issues)).toEqual(["error providers.claude", "error providers.codex", "error providers.sim"])
    expect(said(wrong.issues, "providers.claude")).toContain("enabled: true"); expect(() => buildProviders(wrong.config)).not.toThrow()
  })
  test("optional fields are checked too: an entry with a wrong one is reported and not loaded", () => {
    const { config, issues } = validateConfig({
      endpoints: { local: { base_url: "http://localhost:1/v1", name: 5, headers: "X-Org: lab", context_window: "big" }, fine: { base_url: "http://localhost:2/v1", name: "Fine", headers: { "X-Org": "lab" }, context_window: 8192 } },
      mcp_servers: { db: { command: "server", env: ["A=1"] }, ok: { command: "server", env: { A: "1" } } },
      acp_agents: { mine: { command: "my-agent", args: "--acp" } },
      agents: { dev: { runtime: "sim", model: 5, instructions: ["be brief"] }, lead: { runtime: "sim", model: "m1" } },
    })
    expect(where(issues)).toEqual(["error endpoints.local.name", "error endpoints.local.headers", "error endpoints.local.context_window", "error acp_agents.mine.args", "error mcp_servers.db.env", "error agents.dev.model", "error agents.dev.instructions"])
    expect(Object.keys(config.endpoints)).toEqual(["fine"]); expect(Object.keys(config.mcp_servers)).toEqual(["ok"]); expect(config.acp_agents).toEqual({}); expect(Object.keys(config.agents)).toEqual(["lead"])
  })
  test("nesting deeper than any setting goes is reported for that entry, not thrown", () => {
    let deep: unknown = "leaf"
    for (let i = 0; i < 100_000; i++) deep = { a: deep }
    const { config, issues } = validateConfig({ providers: { claude: deep, codex: { approval_policy: "untrusted" } }, endpoints: { x: { base_url: "http://localhost:1/v1", note: deep } }, keys: { palette: deep } })
    expect(where(issues)).toEqual(["error keys.palette", "error endpoints.x", "error providers.claude", "warning providers.codex"]); expect(said(issues, "providers.claude")).toContain("32 levels")
    expect(config.providers).toEqual({}); expect(config.endpoints).toEqual({}); expect(config.keys.palette).toBe("ctrl+p")
  })
  test("names that every object has are not actions, limits or agents, and __proto__ is not a name", () => {
    const { config, issues } = validateConfig({ keys: { constructor: "f9", toString: "ctrl+p", valueOf: "f2" }, limits: { valueOf: 3, hasOwnProperty: 1 }, agents: {}, workflows: { w: { steps: [{ agent: "constructor", task: "go" }] } } })
    expect(config.keys).toEqual(DEFAULT_KEYS); expect(config.limits).toEqual(DEFAULT_LIMITS); expect(config.workflows).toEqual({})
    expect(where(issues)).toEqual(["warning keys.constructor", "warning keys.toString", "warning keys.valueOf", "warning limits.valueOf", "warning limits.hasOwnProperty", "error workflows.w.steps[0].agent"])
    expect(issues.some(i => i.message.includes("function"))).toBe(false)
    // an agent named __proto__, an own key as the YAML reader produces it, with a second agent hidden inside
    const proto = validateConfig(JSON.parse('{"agents":{"__proto__":{"runtime":"sim","ghost":{"runtime":"sim"}}},"workflows":{"w":{"steps":[{"agent":"ghost","task":"go"}]}}}'))
    expect(Object.getPrototypeOf(proto.config.agents)).toBe(Object.prototype); expect(proto.config.agents).toEqual({}); expect(proto.config.workflows).toEqual({})
    expect(where(proto.issues)).toEqual(["error agents.__proto__", "error workflows.w.steps[0].agent"])
  })
})

describe("workflows", () => {
  const flow = (step: Record<string, unknown> = {}, workflow: Record<string, unknown> = {}) =>
    validateConfig({ agents: { dev: { runtime: "sim" } }, workflows: { w: { ...workflow, steps: [{ id: "a", agent: "dev", task: "go" }, { id: "b", agent: "dev", task: "more", ...step }] } } })
  test("a flag, a list or a limit written the wrong way is an error that shows the right way, and the workflow is not loaded", () => {
    const cases: Array<[step: Record<string, unknown>, workflow: Record<string, unknown>, path: string, says: string]> = [
      [{ optional: "no" }, {}, "workflows.w.steps[1].optional", "true or false"],
      [{ share: "diff" }, {}, "workflows.w.steps[1].share", "share: [diff]"],
      [{ share: ["diff", "the-plan"] }, {}, "workflows.w.steps[1].share", '"the-plan"'],
      [{ share: ["b"] }, {}, "workflows.w.steps[1].share", "an earlier step"],
      [{ parallel: 2 }, {}, "workflows.w.steps[1].parallel", "must be text"],
      [{ until: 5 }, {}, "workflows.w.steps[1].until", "until: APPROVED"],
      [{ id: 1 }, {}, "workflows.w.steps[1].id", "id: review"],
      [{}, { limits: { max_retries: "lots" } }, "workflows.w.limits.max_retries", "non-negative number"],
      [{}, { limits: { max_run_minutes: -1 } }, "workflows.w.limits.max_run_minutes", "non-negative number"],
      [{}, { limits: "none" }, "workflows.w.limits", "limits: { max_retries: 2 }"],
      [{}, { peer_messages: "yes" }, "workflows.w.peer_messages", "true or false"],
      [{}, { description: 5 }, "workflows.w.description", "must be text"],
    ]
    for (const [step, workflow, path, says] of cases) {
      const { config, issues } = flow(step, workflow)
      expect(where(issues)).toEqual([`error ${path}`]); expect(said(issues, path)).toContain(says); expect(config.workflows.w).toBeUndefined()
    }
    // in a file: Bun's YAML reads "no" as text, and any text counts as yes where the runner tests the flag
    const fromFile = validateConfig(YAML.parse("agents:\n  dev:\n    runtime: sim\nworkflows:\n  w:\n    steps:\n      - agent: dev\n        task: go\n        optional: no\n"))
    expect(where(fromFile.issues)).toEqual(["error workflows.w.steps[0].optional"]); expect(fromFile.config.workflows.w).toBeUndefined()
  })
  test("the same settings written the right way are kept as written", () => {
    const { config, issues } = flow({ optional: false, share: ["diff", "input", "a", "a.output"], parallel: "both", until: "APPROVED", revise: "a" }, { limits: { max_retries: 2, max_run_minutes: 20 }, peer_messages: true, description: "two steps", isolation: "worktree" })
    expect(issues).toEqual([])
    expect(config.workflows.w).toMatchObject({ limits: { max_retries: 2, max_run_minutes: 20 }, peer_messages: true, description: "two steps", isolation: "worktree" })
    expect(config.workflows.w!.steps[1]).toEqual({ id: "b", agent: "dev", task: "more", optional: false, share: ["diff", "input", "a", "a.output"], parallel: "both", until: "APPROVED", revise: "a" })
  })
})

describe("key chords", () => {
  test("parse", () => {
    expect(parseChord("ctrl+g")).toEqual({ ctrl: true, alt: false, shift: false, name: "g" })
    expect(parseChord("f2")?.name).toBe("f2"); expect(parseChord("alt+x")?.alt).toBe(true)
    expect(parseChord("")).toBeNull(); expect(parseChord("ctrl+")).toBeNull()
  })
  test("match key events, including Ctrl+J arriving as linefeed", () => {
    expect(matches(ev({ name: "g", ctrl: true }), "ctrl+g")).toBe(true)
    expect(matches(ev({ name: "g" }), "ctrl+g")).toBe(false)
    expect(matches(ev({ name: "f2" }), "f2")).toBe(true)
    expect(matches(ev({ name: "linefeed" }), "ctrl+j")).toBe(true)
    expect(matches(ev({ name: "x", meta: true }), "alt+x")).toBe(true)
  })
  test("an explicit Shift binding is distinct from the unshifted shortcut", () => {
    const { config, issues } = validateConfig({ keys: { inbox: "ctrl+shift+g" } })
    const press = ev({ name: "G", ctrl: true, shift: true })
    expect(issues).toEqual([])
    expect(matches(press, config.keys.leader)).toBe(false)
    expect(matches(press, config.keys.inbox)).toBe(true)
    expect(matches(ev({ name: "g", ctrl: true }), config.keys.inbox)).toBe(false)
  })
  test("a chord is kept in one spelling, so spaces, capitals and other names for a modifier still match the key", () => {
    const { config, issues } = validateConfig({ keys: { quit: "ctrl + q", leader: " Ctrl+G ", palette: "Option + X", inbox: "shift+ctrl+k" } })
    expect(issues).toEqual([]); expect(config.keys).toMatchObject({ quit: "ctrl+q", leader: "ctrl+g", palette: "alt+x", inbox: "ctrl+shift+k" })
    expect(matches(ev({ name: "q", ctrl: true }), config.keys.quit)).toBe(true); expect(matches(ev({ name: "g", ctrl: true }), config.keys.leader)).toBe(true)
    expect(matches(ev({ name: "x", meta: true }), config.keys.palette)).toBe(true); expect(matches(ev({ name: "k", ctrl: true, shift: true }), config.keys.inbox)).toBe(true)
  })
  test("two actions never end up on one key: another spelling is the same chord, and an action put back to its default is checked again", () => {
    const spelled = validateConfig({ keys: { palette: "alt+x", sessions: "option+x", models: "meta+x", inbox: "ctrl+shift+k", logs: "shift+ctrl+k" } })
    expect(spelled.config.keys).toMatchObject({ palette: "alt+x", sessions: "f2", models: "f3", inbox: "ctrl+shift+k", logs: "f5" })
    expect(where(spelled.issues)).toEqual(["error keys.sessions", "error keys.models", "error keys.logs"])
    // palette takes F2 and sessions F3: sessions meets models on F3 and goes back to F2, where palette now is
    const chain = validateConfig({ keys: { palette: "f2", sessions: "f3" } })
    expect(chain.config.keys).toMatchObject({ palette: "ctrl+p", sessions: "f2", models: "f3" }); expect(where(chain.issues)).toEqual(["error keys.sessions", "error keys.palette"])
    expect(said(chain.issues, "keys.palette")).toBe('"f2" is used for both palette and sessions. palette was put back to ctrl+p.')
    for (const { config } of [spelled, chain]) {
      const used = Object.entries(config.keys).filter(([action]) => action !== "newline").map(([, chord]) => chord)
      expect(new Set(used).size).toBe(used.length); expect(validateConfig(config).issues).toEqual([])
    }
  })
  test("a key that types a character cannot be a shortcut: the action stays on its default and the reason is given", () => {
    for (const chord of ["q", "shift+a", "space", "/", "Shift + Space"]) {
      const { config, issues } = validateConfig({ keys: { quit: chord } })
      expect(config.keys.quit).toBe("ctrl+q"); expect(where(issues)).toEqual(["warning keys.quit"]); expect(said(issues, "keys.quit")).toContain("types a character"); expect(said(issues, "keys.quit")).toContain("quit stays on ctrl+q")
    }
    for (const chord of ["ctrl+q", "alt+q", "f6", "escape", "shift+tab", "ctrl+space"]) expect(validateConfig({ keys: { quit: chord } }).issues).toEqual([])
    // the same sentence for the settings prompt, before anything is written
    expect(chordProblem("q")).toContain("types a character"); expect(chordProblem("banana+")).toContain("is not a key chord"); expect(chordProblem("ctrl + q")).toBeUndefined(); expect(chordProblem("f6")).toBeUndefined()
  })
  test("a value that is not a chord is reported whatever it is", () => {
    for (const chord of [{ toString: 5 }, { toString: null, valueOf: 1 }, ["ctrl+p"], 7, null, true, ""]) {
      const { config, issues } = validateConfig({ keys: { palette: chord } })
      expect(where(issues)).toEqual(["error keys.palette"]); expect(said(issues, "keys.palette")).toContain("is not a key chord"); expect(config.keys.palette).toBe("ctrl+p")
    }
    const path = join(tempDir(), "config.yaml")
    writeFileSync(path, "keys:\n  palette:\n    toString: 5\n")
    expect(where(loadConfig(path).issues)).toEqual(["error keys.palette"]); expect(chordProblem({ toString: 5 })).toContain("is not a key chord")
  })
})

describe("changing the config file", () => {
  /** A config file in a directory of its own, so a test can see what else was written beside it. */
  const fileWith = (text?: string) => { const path = join(tempDir(), "config.yaml"); if (text !== undefined) writeFileSync(path, text); return path }
  const beside = (path: string) => readdirSync(dirname(path)).sort()
  const outcome = (r: SaveResult) => (r.saved ? "saved" : r.reason)
  const errors = (issues: ConfigIssue[]) => issues.filter(i => i.level === "error")

  test("a file that cannot be parsed is never replaced: the change is refused and says why", () => {
    const text = "theme: nord\ndefault_agent: codex\nendpoints:\n  mine:\n    base_url: http://localhost:1234/v1\npermission_mode: [unclosed\n"
    const path = fileWith(text), r = updateConfig(raw => { raw.startup = "restore" }, path)
    expect(readFileSync(path, "utf8")).toBe(text); expect(beside(path)).toEqual(["config.yaml"])
    expect(outcome(r)).toMatch(/^Not saved: config\.yaml has a syntax error \(.+\)\. Fix it in the file, then try again\.$/)
    // what comes back is what is in effect: the defaults and the parse error, not the change
    expect(r.config.startup).toBe("new"); expect(errors(r.issues).map(i => i.message).join()).toContain("Could not parse")
    // the same with a copy from an earlier change beside it: neither file is touched
    writeFileSync(`${path}.bak`, "# older copy\ntheme: nord\n")
    const again = updateConfig(raw => { raw.mascot = false }, path)
    expect(readFileSync(path, "utf8")).toBe(text); expect(readFileSync(`${path}.bak`, "utf8")).toBe("# older copy\ntheme: nord\n"); expect(beside(path)).toEqual(["config.yaml", "config.yaml.bak"])
    expect(again.saved).toBe(false)
  })
  test("a file that parses to something other than settings is refused the same way", () => {
    for (const text of ["- theme\n- nord\n", "just some words\n", "theme: nord\n---\nmascot: true\n"]) {
      const path = fileWith(text), r = updateConfig(raw => { raw.mascot = false }, path)
      expect(readFileSync(path, "utf8")).toBe(text); expect(beside(path)).toEqual(["config.yaml"])
      expect(outcome(r)).toBe('Not saved: config.yaml does not hold settings as "name: value" lines. Fix it in the file, then try again.')
    }
  })
  test("an error that was already in the file does not block a change, and the change is still there after the next one", () => {
    const path = fileWith("theme: 42\n")
    const first = updateConfig(raw => { raw.permission_mode = "read-only" }, path)
    expect(loadConfig(path).config.permission_mode).toBe("read-only"); expect(first.config.permission_mode).toBe("read-only"); expect(outcome(first)).toBe("saved")
    const second = updateConfig(raw => { raw.startup = "restore" }, path)
    expect(loadConfig(path).config).toMatchObject({ permission_mode: "read-only", startup: "restore" }); expect(second.config).toMatchObject({ permission_mode: "read-only", startup: "restore" }); expect(outcome(second)).toBe("saved")
    // the old error is left for the person to fix: still reported, and the value still as written
    expect(where(errors(second.issues))).toEqual(["error theme"]); expect(YAML.parse(readFileSync(path, "utf8")).theme).toBe(42)
    const other = fileWith("theme: nord\nlimits:\n  max_retries: lots\n"), third = updateConfig(raw => { raw.theme = "gruvbox" }, other)
    expect(loadConfig(other).config.theme).toBe("gruvbox"); expect(outcome(third)).toBe("saved")
  })
  test("a change that adds an error is refused with that error, and the file stays as it was", () => {
    const path = fileWith()
    updateConfig(raw => { raw.theme = "nord" }, path)
    const before = readFileSync(path, "utf8")
    const clash = updateConfig(raw => { raw.keys = { palette: "f2" } }, path)
    // only the problem: "was put back" is what loading a file does, and nothing was loaded
    expect(outcome(clash)).toBe('Not saved: keys.palette: "f2" is used for both palette and sessions.'); expect(where(errors(clash.issues))).toEqual(["error keys.palette"])
    expect(outcome(updateConfig(raw => { raw.mascot = "yes"; raw.startup = "maybe" }, path))).toBe('Not saved: mascot: "mascot" must be true or false. (and 1 more)')
    expect(readFileSync(path, "utf8")).toBe(before); expect(beside(path)).toEqual(["config.yaml"]); expect(loadConfig(path).config).toMatchObject({ theme: "nord", mascot: true, startup: "new" })
  })
  test("a config file that is a link stays a link, and the file it points to gets the change", () => {
    const dir = tempDir(), real = join(dir, "dotfiles"), path = join(dir, "config.yaml")
    mkdirSync(real); writeFileSync(join(real, "config.yaml"), "theme: nord\n"); symlinkSync(join(real, "config.yaml"), path)
    const r = updateConfig(raw => { raw.theme = "gruvbox" }, path)
    expect(lstatSync(path).isSymbolicLink()).toBe(true); expect(YAML.parse(readFileSync(join(real, "config.yaml"), "utf8"))).toEqual({ theme: "gruvbox" }); expect(outcome(r)).toBe("saved")
    // nothing is left beside the real file; the copy of the hand-written file is beside the link
    expect(readdirSync(real)).toEqual(["config.yaml"]); expect(readdirSync(dir).sort()).toEqual(["config.yaml", "config.yaml.bak", "dotfiles"])
    // a link whose file is not there yet: the file is made where the link points
    const later = join(dir, "later.yaml")
    symlinkSync("dotfiles/later.yaml", later)
    const made = updateConfig(raw => { raw.mascot = false }, later)
    expect(lstatSync(later).isSymbolicLink()).toBe(true); expect(YAML.parse(readFileSync(join(real, "later.yaml"), "utf8"))).toEqual({ mascot: false }); expect(outcome(made)).toBe("saved")
  })
  test("a hand-written file is copied to config.yaml.bak before it is rewritten, and both the result and the file say so", () => {
    const text = "# my settings\ntheme: nord   # the cold one\n# default_agent: codex\n"
    const path = fileWith(text), first = updateConfig(raw => { raw.mascot = false }, path)
    expect(readFileSync(`${path}.bak`, "utf8")).toBe(text); expect(readFileSync(path, "utf8")).toContain("rewrites this file without comments"); expect(readFileSync(path, "utf8")).toContain(".bak")
    expect(first).toMatchObject({ saved: true, backup: `${path}.bak` })
    // what Rogue Scientist wrote itself needs no copy, so the copy of the hand-written file is not spent on it
    const own = updateConfig(raw => { raw.theme = "gruvbox" }, path)
    expect(beside(path)).toEqual(["config.yaml", "config.yaml.bak"]); expect(readFileSync(`${path}.bak`, "utf8")).toBe(text); expect(own).toMatchObject({ saved: true }); expect("backup" in own && own.backup).toBeFalsy()
    // a later hand edit is kept too, under the next name: an earlier copy is never overwritten
    const edited = readFileSync(path, "utf8") + "# added by hand later\n"
    writeFileSync(path, edited)
    const third = updateConfig(raw => { raw.startup = "restore" }, path)
    expect(readFileSync(`${path}.bak`, "utf8")).toBe(text); expect(readFileSync(`${path}.bak.2`, "utf8")).toBe(edited); expect(third).toMatchObject({ saved: true, backup: `${path}.bak.2` })
    expect(loadConfig(path).config).toMatchObject({ theme: "gruvbox", mascot: false, startup: "restore" })
  })
  test("a comment at the end of a line, or a file of nothing but comments, counts as hand-written", () => {
    const trailing = fileWith("theme: nord   # my favourite\n"), a = updateConfig(raw => { raw.mascot = false }, trailing)
    expect(readFileSync(`${trailing}.bak`, "utf8")).toBe("theme: nord   # my favourite\n"); expect(a).toMatchObject({ saved: true, backup: `${trailing}.bak` })
    const notes = fileWith("# theme: nord\n# mascot: false\n"), b = updateConfig(raw => { raw.startup = "restore" }, notes)
    expect(readFileSync(`${notes}.bak`, "utf8")).toBe("# theme: nord\n# mascot: false\n"); expect(b).toMatchObject({ saved: true, backup: `${notes}.bak` })
    expect(YAML.parse(readFileSync(notes, "utf8"))).toEqual({ startup: "restore" })
  })
  test("a home that started without a file never gets a copy of what Rogue Scientist wrote itself", () => {
    const path = fileWith()
    const results = ["nord", "lab-coat", "gruvbox"].map(theme => updateConfig(raw => { raw.theme = theme }, path))
    expect(beside(path)).toEqual(["config.yaml"]); expect(loadConfig(path).config.theme).toBe("gruvbox")
    for (const r of results) { expect(r).toMatchObject({ saved: true, exists: true }); expect("backup" in r && r.backup).toBeFalsy() }
    // Bun writes a floating-point zero as "+0" and reads it back as 0: the file must still read as Rogue Scientist's own next time
    updateConfig(raw => { raw.limits = { max_turn_minutes: Math.abs(-0) } }, path); updateConfig(raw => { raw.mascot = false }, path)
    expect(beside(path)).toEqual(["config.yaml"]); expect(loadConfig(path).config.limits.max_turn_minutes).toBe(0)
    // a file written before the header said anything about comments is Rogue Scientist's own as well
    const older = fileWith("# Rogue Scientist configuration. See docs/configuration.md.\ntheme: nord\n"), kept = updateConfig(raw => { raw.mascot = false }, older)
    expect(beside(older)).toEqual(["config.yaml"]); expect(outcome(kept)).toBe("saved")
  })
  test("a change that changes nothing leaves a hand-written file exactly as it was", () => {
    const text = "# my settings\ntheme: nord   # the cold one\n"
    const path = fileWith(text), r = updateConfig(raw => { raw.theme = "nord" }, path)
    expect(readFileSync(path, "utf8")).toBe(text); expect(r).toMatchObject({ saved: true, exists: true }); expect("backup" in r && r.backup).toBeFalsy()
  })
  test("a folder where the file should be is reported, not thrown", () => {
    const path = fileWith()
    mkdirSync(path)
    expect(outcome(updateConfig(raw => { raw.mascot = false }, path))).toMatch(/^Not saved: config\.yaml could not be read \(EISDIR/)
    expect(where(loadConfig(path).issues)).toEqual(["error "]); expect(loadConfig(path).issues[0]!.message).toContain("Could not read")
  })
  // permissions do not stop the superuser, so these say nothing when run as root
  test.skipIf(process.getuid?.() === 0)("a file or a home that may not be written is left alone, and the reason comes back", () => {
    const locked = fileWith("theme: nord\n")
    chmodSync(locked, 0o444)
    const refused = updateConfig(raw => { raw.mascot = false }, locked)
    expect(readFileSync(locked, "utf8")).toBe("theme: nord\n"); expect(beside(locked)).toEqual(["config.yaml"])
    expect(outcome(refused)).toBe("Not saved: config.yaml is read-only. Make it writable, or change the setting in the file by hand.")
    const hidden = fileWith("theme: nord\n")
    chmodSync(hidden, 0o000)
    try { expect(outcome(updateConfig(raw => { raw.mascot = false }, hidden))).toMatch(/^Not saved: config\.yaml could not be read \(EACCES/) } finally { chmodSync(hidden, 0o644) }
    expect(readFileSync(hidden, "utf8")).toBe("theme: nord\n")
    // a read-only home: Rogue Scientist's own file cannot be replaced, a hand-written one cannot even be copied first
    for (const start of [undefined, "# mine\ntheme: nord\n"]) {
      const path = fileWith(start)
      if (start === undefined) updateConfig(raw => { raw.theme = "nord" }, path)
      const before = readFileSync(path, "utf8")
      chmodSync(dirname(path), 0o555)
      try { expect(outcome(updateConfig(raw => { raw.mascot = false }, path))).toMatch(start === undefined ? /^Not saved: config\.yaml could not be written \(E(ACCES|PERM)/ : /^Not saved: a copy of config\.yaml as it is could not be kept \(E(ACCES|PERM)/) } finally { chmodSync(dirname(path), 0o755) }
      expect(readFileSync(path, "utf8")).toBe(before); expect(beside(path)).toEqual(["config.yaml"])
    }
  })
  test("the file keeps the permissions it had", () => {
    const path = fileWith("theme: nord\n")
    chmodSync(path, 0o600)
    const r = updateConfig(raw => { raw.mascot = false }, path)
    expect(statSync(path).mode & 0o777).toBe(0o600); expect(loadConfig(path).config.mascot).toBe(false); expect(outcome(r)).toBe("saved")
  })
})
