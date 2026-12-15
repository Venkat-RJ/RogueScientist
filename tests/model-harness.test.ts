import { expect, test } from "bun:test"
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { roguescientist, fixture } from "./cli-helpers"
import { endpointProvider } from "../src/providers/openai"
import { makeLab, tempDir, timed, untimed } from "./helpers"

function modelServer() {
  const requests: any[] = []
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(req) {
    if (req.method === "GET") return Response.json({ data: [{ id: "fixture-model" }] })
    const body = await req.json() as any
    requests.push(body)
    const last = body.messages.at(-1)
    const write = last.role === "user" && untimed(String(last.content)) === "write the file"
    const delta = write ? { tool_calls: [{ index: 0, id: "call_write", function: { name: "write_file", arguments: JSON.stringify({ path: "result.txt", content: "roguescientist wrote this" }) } }] }
      : { content: last.role === "tool" ? "Finished." : "Continued." }
    const chunk = { choices: [{ delta, finish_reason: write ? "tool_calls" : "stop" }] }
    return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`)
  } })
  return { server, url: server.url.origin, requests }
}

test("production launcher runs Rogue Scientist tools, applies permissions and resumes with a second model provider", async () => {
  const model = modelServer()
  try {
    const fx = fixture(`default_agent: first
permission_mode: ask
providers:
  codex: { command: codex }
acp_agents:
  legacy: { command: claude }
endpoints:
  first: { base_url: ${model.url}/first }
  second: { base_url: ${model.url}/second }
`)
    delete fx.env.ROGUESCIENTIST_SIM_STANDINS
    fx.env.ROGUESCIENTIST_DISCOVERY = "off"
    const bin = join(fx.home, "bin")
    mkdirSync(bin)
    symlinkSync(process.execPath, join(bin, "bun"))
    fx.env.PATH = bin + ":/usr/bin:/bin"
    const status = JSON.parse((await roguescientist(fx, ["status", "--json"])).stdout)
    expect(status.agents.filter((p: any) => p.id !== "antigravity").every((p: any) => p.kind === "model")).toBe(true)
    expect(status.agents.find((p: any) => p.id === "antigravity")).toMatchObject({ kind: "native", installed: false })
    for (const id of ["codex", "claude", "acp:legacy"]) expect((await roguescientist(fx, ["run", "--agent", id, "test"])).code).toBe(2)

    const run = (args: string[]) => roguescientist(fx, ["run", ...args, "--json", "write the file"])
    const path = join(fx.cwd, "result.txt")
    const denied = await run([])
    expect(denied.code).toBe(0)
    expect(denied.stderr).toContain("denied")
    expect(existsSync(path)).toBe(false)
    const allowed = await run(["--allow-all"])
    expect(allowed.code).toBe(0)
    expect(readFileSync(path, "utf8")).toBe("roguescientist wrote this")
    const first = JSON.parse(allowed.stdout.trim().split("\n").at(-1)!)
    const resumed = await roguescientist(fx, ["resume", first.sessionId, "--provider", "second", "--model", "second-model", "--json", "continue"])
    expect(resumed.code).toBe(0)
    expect(JSON.parse(resumed.stdout.trim().split("\n").at(-1)!)).toMatchObject({ sessionId: first.sessionId, provider: "second", model: "second-model", reason: "completed" })
    const body = model.requests.at(-1)
    // the conversation moved to another model is read from what was kept, as it was written: the time is on the new message only
    expect(body.messages.filter((m: any) => m.role === "user").map((m: any) => m.content)).toEqual(["write the file", timed("continue")])
    expect(body.messages.find((m: any) => m.role === "tool")?.tool_call_id).toBe(body.messages.find((m: any) => m.tool_calls)?.tool_calls[0].id)
  } finally { model.server.stop(true) }
})

test("new conversations use the catalog default shown on Home unless a model was selected", async () => {
  const model = modelServer()
  const endpoint = endpointProvider("fixture", { base_url: model.url })
  const provider = { ...endpoint, listModels: async () => [
    { id: "first", label: "First" }, { id: "preferred", label: "Preferred", default: true },
  ] }
  const { lab } = await makeLab({}, [provider])
  try {
    const target = lab.defaultTarget()!
    expect(target).toEqual({ provider: "fixture", model: "preferred" })
    const s = lab.createSession({ target, cwd: tempDir() })
    await lab.send(s.record.id, "hello")
    expect((await lab.waitForTurn(s.record.id)).reason).toBe("completed")
    expect(model.requests.at(-1).model).toBe(target.model)
    lab.setConfig({ ...lab.loaded, config: { ...lab.config, default_agent: "fixture", default_model: "configured" } })
    expect(lab.defaultTarget()?.model).toBe("configured")
    expect(lab.defaultTarget({ provider: "fixture", model: "manual" })?.model).toBe("manual")
    lab.models.set("fixture", [{ id: "first", label: "First" }])
    expect(lab.defaultTarget({ provider: "fixture" })?.model).toBe("first")
    lab.models.delete("fixture")
    expect(lab.defaultTarget({ provider: "fixture" })?.model).toBeUndefined()
  } finally { await lab.shutdown(); model.server.stop(true) }
})

test("F3's retarget operation switches a live connection in place", async () => {
  const model = modelServer()
  const providers = ["first", "second"].map(id => endpointProvider(id, { base_url: model.url, models: [id] }))
  const { lab } = await makeLab({}, providers)
  try {
    const s = lab.createSession({ target: { provider: "first" }, cwd: tempDir() })
    await lab.send(s.record.id, "remember this")
    expect((await lab.waitForTurn(s.record.id)).reason).toBe("completed")
    expect(await lab.retarget(s.record.id, { provider: "second", model: "second" })).toEqual({ ok: true })
    await lab.send(s.record.id, "continue")
    expect((await lab.waitForTurn(s.record.id)).reason).toBe("completed")
    expect(model.requests.at(-1).messages.filter((m: any) => m.role === "user").map((m: any) => m.content)).toEqual(["remember this", timed("continue")])
  } finally { await lab.shutdown(); model.server.stop(true) }
})

test("startup discovers signed-in clients without granting endpoint access", async () => {
  const fx = fixture()
  delete fx.env.ROGUESCIENTIST_SIM_STANDINS
  const bin = join(fx.home, "bin")
  mkdirSync(bin)
  symlinkSync(process.execPath, join(bin, "bun"))
  fx.env.PATH = bin + ":/usr/bin:/bin"
  fx.env.ROGUESCIENTIST_PROVIDERS = "openai,anthropic"
  const script = (name: string, body: string) => writeFileSync(join(bin, name), "#!/bin/sh\n" + body, { mode: 0o755 })
  script("codex", 'test "$*" = "login status" && echo "Logged in using ChatGPT" >&2')
  script("claude", `test "$*" = "auth status --json" && echo '{"loggedIn":true,"authMethod":"oauth_token","apiProvider":"firstParty"}'`)
  const status = async () => JSON.parse((await roguescientist(fx, ["status", "--json"])).stdout)
  const detected = await status()
  expect(detected.agents.map((a: any) => a.localLogin)).toEqual(["ChatGPT in Codex", "Claude in Claude Code"])
  expect(detected.defaultAgent).toBeNull()
  script("codex", 'echo "Not logged in" >&2; exit 1')
  script("claude", 'echo "unreadable status"')
  expect((await status()).agents.every((a: any) => !a.localLogin && !a.usable)).toBe(true)
})

test("Claude subscription refuses replies from a client that exposes native tools", async () => {
  const fx = fixture()
  delete fx.env.ROGUESCIENTIST_SIM_STANDINS
  fx.env.ROGUESCIENTIST_PROVIDERS = "claude-cli"
  const bin = join(fx.home, "bin")
  mkdirSync(bin)
  symlinkSync(process.execPath, join(bin, "bun"))
  fx.env.PATH = bin + ":/usr/bin:/bin"
  writeFileSync(join(bin, "claude"), `#!/bin/sh
if [ "$1" = "auth" ]; then
  echo '{"loggedIn":true,"authMethod":"oauth_token","apiProvider":"firstParty"}'
  exit
fi
cat >/dev/null
echo '{"type":"system","subtype":"init","tools":["Bash"],"mcp_servers":[],"apiKeySource":"none"}'
echo '{"type":"result","subtype":"success","num_turns":1,"result":"{}"}'
`, { mode: 0o755 })
  const run = await roguescientist(fx, ["run", "--provider", "claude-cli", "--json", "test"])
  expect(run.code).not.toBe(0)
  expect(run.stderr + run.stdout).toContain("all native tools disabled")
})

test("a conversation reaches Claude in parts, the earlier ones as they were sent before", async () => {
  const fx = fixture()
  delete fx.env.ROGUESCIENTIST_SIM_STANDINS
  fx.env.ROGUESCIENTIST_PROVIDERS = "claude-cli"
  const bin = join(fx.home, "bin"), seen = join(fx.home, "seen")
  mkdirSync(bin); mkdirSync(seen)
  symlinkSync(process.execPath, join(bin, "bun"))
  fx.env.PATH = bin + ":/usr/bin:/bin"
  writeFileSync(join(fx.cwd, "a.txt"), "forty two")
  // a stand-in for the command: it keeps what it was sent, asks for a file the first time and answers the second
  writeFileSync(join(bin, "claude"), `#!/bin/sh
if [ "$1" = "auth" ]; then echo '{"loggedIn":true,"authMethod":"oauth_token","apiProvider":"firstParty"}'; exit; fi
if [ "$1" = "--help" ]; then echo "  --input-format <format>  Input format"; exit; fi
n=$(ls ${seen} | wc -l | tr -d ' ')
cat > ${seen}/in-$n.json
echo "$*" > ${seen}/args-$n.txt
echo "$ENABLE_PROMPT_CACHING_1H" > ${fx.home}/cache-kept.txt
echo '{"type":"system","subtype":"init","tools":[],"mcp_servers":[],"apiKeySource":"none","model":"claude-test"}'
if [ "$n" = "0" ]; then reply='{\\"tool\\":\\"read_file\\",\\"arguments\\":{\\"path\\":\\"a.txt\\"}}'; else reply='{\\"answer\\":\\"It says forty two.\\"}'; fi
echo '{"type":"assistant","message":{"content":[{"type":"text","text":"'"$reply"'"}],"usage":{"input_tokens":4,"cache_read_input_tokens":900,"cache_creation_input_tokens":60}}}'
echo '{"type":"result","subtype":"success","num_turns":1,"result":"'"$reply"'","usage":{"input_tokens":4,"cache_read_input_tokens":900,"cache_creation_input_tokens":60}}'
`, { mode: 0o755 })
  const run = await roguescientist(fx, ["run", "--provider", "claude-cli", "--json", "what does a.txt say"])
  expect(run.stderr).toBe(""); expect(run.code).toBe(0)
  expect(run.stdout).toContain("It says forty two.")
  const sent = (n: number) => JSON.parse(readFileSync(join(seen, `in-${n}.json`), "utf8"))
  const first = sent(0), second = sent(2)
  expect(first.type).toBe("user"); expect(first.message.role).toBe("user")
  expect(first.message.content.length).toBe(1)
  expect(JSON.parse(first.message.content[0].text).history.at(-1).content).toEqual(timed("what does a.txt say"))
  // the second reply: the first part to the letter, and one part with what came since
  expect(second.message.content.length).toBe(2)
  expect(second.message.content[0]).toEqual(first.message.content[0])
  expect(JSON.parse(second.message.content[1].text).history.map((m: any) => m.role)).toEqual(["assistant", "tool"])
  expect(second.message.content[1].text).toContain("forty two")
  const args = readFileSync(join(seen, "args-2.txt"), "utf8")
  expect(args).toContain("--input-format stream-json"); expect(args).toContain("The input comes in parts")
  // the cache is asked to be kept for an hour
  expect(readFileSync(join(fx.home, "cache-kept.txt"), "utf8").trim()).toBe("1")
})
