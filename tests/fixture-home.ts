/**
 * Builds a throwaway HOME containing sample Claude Code and Codex histories in
 * their real on-disk formats. Used by parser tests and by the screenshot suite,
 * so neither ever reads (or publishes) the developer's own sessions.
 */
import { Database } from "bun:sqlite"
import { mkdirSync, writeFileSync, utimesSync } from "node:fs"
import { join } from "node:path"

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR
const iso = (t: number) => new Date(t).toISOString()

interface Sample { title: string; cwd: string; age: number; turns: Array<{ user: string; tools?: Array<{ name: string; input: any; output: string }>; answer: string }> }
const CLAUDE: Sample[] = [
  { title: "Add expiry to the cache module", cwd: "webshop", age: 12 * MIN, turns: [
    { user: "Cached products never expire. Add a TTL to src/cache.ts and cover it with a test.", tools: [
      { name: "Read", input: { file_path: "src/cache.ts" }, output: "export function get(key: string) {\n  return store.get(key)\n}\n" },
      { name: "Edit", input: { file_path: "src/cache.ts", old_string: "  return store.get(key)", new_string: "  const hit = store.get(key)\n  if (hit && hit.expires < Date.now()) return undefined\n  return hit?.value" }, output: "The file src/cache.ts has been updated." },
      { name: "Bash", input: { command: "bun test src/cache.test.ts" }, output: " 4 pass\n 0 fail\nRan 4 tests across 1 file. [38ms]" } ],
      answer: "`get()` now ignores entries whose `expires` time has passed, and `set()` takes an optional TTL (default 5 minutes).\n\nI added `src/cache.test.ts` with four cases; all pass." },
    { user: "Make the default TTL configurable from the environment.", answer: "Done. `CACHE_TTL_SECONDS` overrides the default; an invalid value falls back to 300 with a warning." } ] },
  { title: "Why is checkout slow on mobile?", cwd: "webshop", age: 3 * HOUR, turns: [
    { user: "Checkout takes 6 seconds on a mid-range phone. Find out why.", tools: [{ name: "Grep", input: { pattern: "await fetch", path: "src/checkout" }, output: "src/checkout/summary.ts:14\nsrc/checkout/summary.ts:22\nsrc/checkout/tax.ts:9" }],
      answer: "Three sequential requests block rendering: cart, shipping options and tax. They are independent, so they can run in parallel.\n\n| Request | Time |\n|---|---|\n| cart | 1.8s |\n| shipping | 2.1s |\n| tax | 1.9s |\n\nRunning them together should bring the wait to about 2 seconds." } ] },
  { title: "Draft release notes for 2.4", cwd: "webshop", age: 2 * DAY, turns: [{ user: "Draft release notes for 2.4 from the merged pull requests.", answer: "## 2.4\n\n- Cache entries expire\n- Faster checkout\n- Fixed a crash when the cart is empty" }] },
  { title: "Explain the ingestion pipeline", cwd: "data-pipeline", age: 5 * DAY, turns: [{ user: "Explain how the ingestion pipeline works, start to finish.", answer: "Files land in the inbox bucket, a worker validates them against the schema, and valid rows are appended to the staging table. A nightly job merges staging into the warehouse." }] },
  { title: "Rename Invoice to Bill across the API", cwd: "billing-api", age: 9 * DAY, turns: [{ user: "Rename Invoice to Bill across the API, keeping the old routes as aliases.", answer: "Renamed in 14 files. The `/invoices` routes remain as aliases and log a deprecation notice." }] },
]
const CODEX: Sample[] = [
  { title: "Fix flaky date parsing test", cwd: "webshop", age: 40 * MIN, turns: [
    { user: "tests/date.test.ts fails about one run in ten. Fix the flake.", tools: [{ name: "shell", input: { command: "bun test tests/date.test.ts" }, output: "1 fail\nexpected 2026-03-01 got 2026-02-28" }],
      answer: "The test built its expected value with the local time zone while the parser uses UTC. It failed whenever the run crossed midnight UTC. I changed the test to build the expectation in UTC." } ] },
  { title: "Set up CI for the data pipeline", cwd: "data-pipeline", age: 26 * HOUR, turns: [{ user: "Add a CI workflow that runs lint and tests on every push.", answer: "Added `.github/workflows/ci.yml` with two jobs, lint and test, cached on the lockfile." }] },
  { title: "Review the retry logic in the uploader", cwd: "data-pipeline", age: 4 * DAY, turns: [{ user: "Review the retry logic in src/uploader.ts. Is it safe?", answer: "Mostly. Retries are bounded and use backoff, but a retry after a timeout can upload the same part twice. Add an idempotency key." }] },
  { title: "Generate OpenAPI client", cwd: "billing-api", age: 12 * DAY, turns: [{ user: "Generate a typed client from openapi.yaml.", answer: "Generated `src/client.ts` with 23 operations." }] },
]

/** The config file the fixture home starts with. */
export const FIXTURE_CONFIG = "permission_mode: ask\n"

/**
 * What the welcome screen shows once it has found agents: the word before them in a small pane, the heading over
 * them on the stage. A step of a capture that waits for the welcome takes either.
 */
export const AGENTS_FOUND = ["Detected", "Agents ready"]

export function buildFixtureHome(home: string, now = Date.now()): { projects: Record<string, string> } {
  const projects: Record<string, string> = {}
  for (const name of ["webshop", "data-pipeline", "billing-api"]) { projects[name] = join(home, "code", name); mkdirSync(projects[name]!, { recursive: true }) }
  // The owner of this home chose to be asked before an agent acts. Most tests and captures are about those questions;
  // a new installation, which has no config file, starts in allow-all.
  mkdirSync(join(home, ".roguescientist"), { recursive: true })
  writeFileSync(join(home, ".roguescientist/config.yaml"), FIXTURE_CONFIG)
  writeFileSync(join(projects.webshop!, "README.md"), "# Webshop\n\nSample project used by Rogue Scientist's screenshot suite.\n")
  mkdirSync(join(projects.webshop!, "src"), { recursive: true })
  writeFileSync(join(projects.webshop!, "src/cache.ts"), "const store = new Map<string, { value: unknown; expires: number }>()\n\nexport function get(key: string) {\n  const hit = store.get(key)\n  if (hit && hit.expires < Date.now()) return undefined\n  return hit?.value\n}\n\nexport function set(key: string, value: unknown, ttlSeconds = 300) {\n  store.set(key, { value, expires: Date.now() + ttlSeconds * 1000 })\n}\n")

  // ── Claude Code: ~/.claude/projects/<encoded cwd>/<session>.jsonl ──────
  CLAUDE.forEach((s, i) => {
    const cwd = projects[s.cwd]!
    const dir = join(home, ".claude/projects", cwd.replace(/[^A-Za-z0-9]/g, "-"))
    mkdirSync(dir, { recursive: true })
    const sessionId = `c1a0de00-0000-4000-8000-00000000000${i}`
    let t = now - s.age - s.turns.length * 3 * MIN, n = 0
    const lines: string[] = []
    const base = () => ({ sessionId, cwd, timestamp: iso((t += 20_000)), uuid: `u${i}-${n++}`, version: "2.1.0" })
    for (const turn of s.turns) {
      lines.push(JSON.stringify({ type: "user", ...base(), message: { role: "user", content: turn.user } }))
      for (const [k, tool] of (turn.tools ?? []).entries()) {
        const id = `toolu_${i}_${n}_${k}`
        lines.push(JSON.stringify({ type: "assistant", ...base(), message: { role: "assistant", model: "claude-sonnet-5", content: [{ type: "tool_use", id, name: tool.name, input: tool.input }] } }))
        lines.push(JSON.stringify({ type: "user", ...base(), message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: tool.output }] } }))
      }
      lines.push(JSON.stringify({ type: "assistant", ...base(), message: { role: "assistant", model: "claude-sonnet-5", content: [{ type: "text", text: turn.answer }] } }))
    }
    lines.push(JSON.stringify({ type: "ai-title", sessionId, aiTitle: s.title }))
    const file = join(dir, `${sessionId}.jsonl`)
    writeFileSync(file, lines.join("\n") + "\n")
    utimesSync(file, new Date(now - s.age), new Date(now - s.age))
  })

  // ── Codex: ~/.codex/state_5.sqlite + rollout files ─────────────────────
  const codex = join(home, ".codex")
  mkdirSync(join(codex, "sessions"), { recursive: true })
  const db = new Database(join(codex, "state_5.sqlite"))
  db.run(`CREATE TABLE threads (id TEXT PRIMARY KEY, rollout_path TEXT, created_at INTEGER, updated_at INTEGER, created_at_ms INTEGER, updated_at_ms INTEGER, cwd TEXT, title TEXT, name TEXT, first_user_message TEXT, model TEXT, source TEXT, archived INTEGER DEFAULT 0)`)
  CODEX.forEach((s, i) => {
    const id = `0d3c0de0-0000-7000-8000-00000000000${i}`
    const path = join(codex, "sessions", `rollout-${id}.jsonl`)
    let t = now - s.age - 5 * MIN
    const lines: string[] = [JSON.stringify({ timestamp: iso(t), type: "session_meta", payload: { id, cwd: projects[s.cwd] } })]
    const done = (item: any) => lines.push(JSON.stringify({ timestamp: iso((t += 15_000)), type: "event_msg", payload: { type: "item_completed", completed_at_ms: t, item } }))
    for (const [k, turn] of s.turns.entries()) {
      done({ type: "UserMessage", id: `m${k}u`, content: [{ type: "text", text: turn.user }] })
      for (const [j, tool] of (turn.tools ?? []).entries()) done({ type: "CommandExecution", id: `m${k}c${j}`, command: ["/bin/zsh", "-lc", tool.input.command], status: "completed", exit_code: tool.output.includes("fail") ? 1 : 0, aggregated_output: tool.output })
      done({ type: "AgentMessage", id: `m${k}a`, content: [{ type: "text", text: turn.answer }] })
    }
    writeFileSync(path, lines.join("\n") + "\n")
    db.run("INSERT INTO threads VALUES (?,?,?,?,?,?,?,?,?,?,?,?,0)", [id, path, Math.floor((now - s.age - 5 * MIN) / 1000), Math.floor((now - s.age) / 1000), now - s.age - 5 * MIN, now - s.age, projects[s.cwd]!, s.title, null, s.turns[0]!.user, "gpt-sim-codex", "cli"])
  })
  // a sub-agent thread and an archived one: both must stay out of the browser
  db.run("INSERT INTO threads VALUES (?,?,?,?,?,?,?,?,?,?,?,?,0)", ["sub-1", join(codex, "sessions/none.jsonl"), 1, 1, 1000, 1000, projects.webshop!, "internal helper", null, "x", "m", '{"subagent":"review"}'])
  db.run("INSERT INTO threads VALUES (?,?,?,?,?,?,?,?,?,?,?,?,1)", ["arch-1", join(codex, "sessions/none2.jsonl"), 1, 1, 1000, 1000, projects.webshop!, "archived thread", null, "x", "m", "cli"])
  db.close()
  return { projects }
}

if (import.meta.main) {
  const home = process.argv[2]
  if (!home) { console.error("usage: bun tests/fixture-home.ts <dir>"); process.exit(2) }
  console.log(JSON.stringify(buildFixtureHome(home)))
}
