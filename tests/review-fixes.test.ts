import { afterEach, describe, expect, spyOn, test } from "bun:test"
import { chmodSync, mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { endpointProvider, ASK_AGAIN, ModelSession, type CompletionRequest } from "../src/providers/openai"
import { googleProvider } from "../src/providers/google"
import { decodeReply } from "../src/providers/cli-reply"
import { TOOLS } from "../src/providers/tools"
import { parseDelegates } from "../src/core/handoff"
import { toolEnv } from "../src/core/process"
import { fenced, sandboxed } from "../src/core/sandbox"
import { openPage } from "../src/prior/page"
import { judgeArgv, judgeFiles } from "../src/board/judge"
import { ComputeService } from "../src/compute/service"
import { workerAlive, writeState } from "../src/compute/state"
import { programsFromProject } from "../src/compute/local"
import { makeLab, tempDir, until } from "./helpers"

const sse = (chunks: string[]) => new Response(new ReadableStream({
  start(ctrl) {
    for (const c of chunks) ctrl.enqueue(new TextEncoder().encode(c))
    ctrl.close()
  },
}), { status: 200, headers: { "content-type": "text/event-stream" } })

describe("review fixes: providers and compaction", () => {
  const prevWaits = [...ASK_AGAIN.waits]
  afterEach(() => { ASK_AGAIN.waits = [...prevWaits] })

  test("built-in Anthropic endpoint uses /messages, x-api-key, and streams text, tools, and usage", async () => {
    const prevKey = process.env.ANTHROPIC_API_KEY
    process.env.ANTHROPIC_API_KEY = "sk-ant-test"
    const seen: Array<{ url: string; headers: Headers; body: any }> = []
    const fetchSpy = spyOn(globalThis, "fetch").mockImplementation((async (url: string | URL | Request, init?: RequestInit) => {
      seen.push({ url: String(url), headers: new Headers(init?.headers), body: JSON.parse(String(init?.body ?? "{}")) })
      return sse([
        'data: {"type":"message_start","message":{"usage":{"input_tokens":100,"cache_read_input_tokens":40,"cache_creation_input_tokens":10}}}\n\n',
        'data: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}\n\n',
        'data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Hello from Anthropic"}}\n\n',
        'data: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":12}}\n\n',
      ])
    }) as unknown as typeof fetch)
    try {
      const provider = endpointProvider("anthropic", { name: "Anthropic", base_url: "https://api.anthropic.com/v1", api_key_env: "ANTHROPIC_API_KEY", category: "hosted" }, 4)
      const session = provider.open({ cwd: tempDir("rs-ant-"), model: "claude-sonnet-4-5", permissionMode: "ask" })
      const events: any[] = []
      session.subscribe(e => events.push(e))
      await session.send("hi")
      await until(() => events.some(e => e.type === "turn-end"))
      expect(seen).toHaveLength(1)
      expect(seen[0]!.url).toBe("https://api.anthropic.com/v1/messages")
      expect(seen[0]!.headers.get("x-api-key")).toBe("sk-ant-test")
      expect(seen[0]!.headers.get("authorization")).toBeNull()
      expect(seen[0]!.headers.get("anthropic-version")).toBe("2023-06-01")
      expect(events.some(e => e.type === "text" && e.text === "Hello from Anthropic")).toBe(true)
      const usage = events.findLast(e => e.type === "usage")?.usage
      expect(usage).toMatchObject({ inputTokens: 150, cachedTokens: 40, outputTokens: 12, contextWindow: 200_000 })
      expect(events.find(e => e.type === "turn-end")).toMatchObject({ reason: "completed" })
    } finally {
      fetchSpy.mockRestore()
      if (prevKey === undefined) delete process.env.ANTHROPIC_API_KEY
      else process.env.ANTHROPIC_API_KEY = prevKey
    }
  })

  test("HTTP 429 with a past x-ratelimit-reset never spins at 0 ms, and a wait the endpoint names is kept as often as it names one", async () => {
    ASK_AGAIN.waits = [1, 1]
    let calls = 0
    const fetchSpy = spyOn(globalThis, "fetch").mockImplementation((async () => {
      calls++
      // Past Unix timestamp (would previously produce waitMs = 0 and loop forever)
      return new Response("rate limited", { status: 429, headers: { "x-ratelimit-reset": "1700000000" } })
    }) as unknown as typeof fetch)
    try {
      const provider = endpointProvider("custom", { name: "Custom", base_url: "https://example.invalid/v1", category: "custom" }, 4)
      const session = provider.open({ cwd: tempDir("rs-429-"), model: "m", permissionMode: "ask" })
      const events: any[] = []
      session.subscribe(e => events.push(e))
      await session.send("hi")
      await until(() => events.some(e => e.type === "turn-end"), 4000)
      expect(calls).toBe(3) // initial + 2 unnamed backoff waits, then gives up
      expect(events.find(e => e.type === "turn-end")).toMatchObject({ reason: "limit" })
    } finally { fetchSpy.mockRestore() }

    // No count of named waits ends the turn (AGENTS.md: no count or cap ends an agent's work): twelve named waits are
    // all kept, and the turn ends only once the endpoint stops naming a time and the unnamed waits run out.
    let namedCalls = 0
    const fetchSpy2 = spyOn(globalThis, "fetch").mockImplementation((async () => {
      namedCalls++
      return namedCalls <= 12 ? new Response("Please retry in 1ms", { status: 429 }) : new Response("rate limited", { status: 429 })
    }) as unknown as typeof fetch)
    try {
      const provider = endpointProvider("custom", { name: "Custom", base_url: "https://example.invalid/v1", category: "custom" }, 4)
      const session = provider.open({ cwd: tempDir("rs-429-cap-"), model: "m", permissionMode: "ask" })
      const events: any[] = []
      session.subscribe(e => events.push(e))
      await session.send("hi")
      await until(() => events.some(e => e.type === "turn-end"), 4000)
      expect(namedCalls).toBe(15) // 12 with a named wait, then 1 + 2 unnamed backoff waits
      expect(events.find(e => e.type === "turn-end")).toMatchObject({ reason: "limit" })
    } finally { fetchSpy2.mockRestore() }
  })

  test("googleProvider.open() without explicit model uses the wrapped authenticated listModels()", async () => {
    const prevKey = process.env.GEMINI_API_KEY
    process.env.GEMINI_API_KEY = "AIza-test-key"
    const auths: Array<string | null> = []
    const fetchSpy = spyOn(globalThis, "fetch").mockImplementation((async (url: string | URL | Request, init?: RequestInit) => {
      auths.push(new Headers(init?.headers).get("authorization"))
      if (String(url).endsWith("/models")) {
        return Response.json({ data: [{ id: "models/gemini-2.5-flash" }] })
      }
      return sse(['data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\n', "data: [DONE]\n\n"])
    }) as unknown as typeof fetch)
    try {
      const provider = googleProvider(4)
      // Open directly without calling provider.listModels() first
      const session = provider.open({ cwd: tempDir("rs-google-"), permissionMode: "ask" })
      const events: any[] = []
      session.subscribe(e => events.push(e))
      await session.send("hi")
      await until(() => events.some(e => e.type === "turn-end"))
      expect(auths[0]).toBe("Bearer AIza-test-key")
      expect(events.find(e => e.type === "turn-end")).toMatchObject({ reason: "completed" })
    } finally {
      fetchSpy.mockRestore()
      if (prevKey === undefined) delete process.env.GEMINI_API_KEY
      else process.env.GEMINI_API_KEY = prevKey
    }
  })

  test("compaction summary marks request.summary = true so live transport route/thread is not clobbered", async () => {
    const seen: CompletionRequest[] = []
    const session = new ModelSession(
      { cwd: tempDir("rs-compact-"), model: "m", permissionMode: "ask", history: Array.from({ length: 12 }, (_, i) => ({ role: i % 2 === 0 ? "user" as const : "assistant" as const, text: `turn ${i} ` + "x".repeat(400) })) },
      { name: "Test", base_url: "local-cli" },
      4,
      "test",
      undefined,
      async () => [{ id: "m", label: "m", default: true }],
      async req => {
        seen.push(req)
        if (req.summary) return { text: "Concise summary of earlier turns.", calls: [] }
        if (seen.length === 1) throw new Error("Prompt is too long")
        return { text: "continued", calls: [] }
      },
    )
    const events: any[] = []
    session.subscribe(e => events.push(e))
    await session.send("next step")
    await until(() => events.some(e => e.type === "turn-end"))
    expect(seen.some(r => r.summary === true)).toBe(true)
    expect(seen.filter(r => r.summary).every(r => r.summarised === undefined)).toBe(true)
    expect(events.find(e => e.type === "turn-end")).toMatchObject({ reason: "completed" })
  })

  test("decodeReply accepts valid JSON tool calls containing <invoke name= text, and parseDelegates ignores code blocks", () => {
    const payload = JSON.stringify({ tool: "write_file", arguments: { path: "parser.ts", content: 'const x = `<invoke name="foo">`' } })
    const decoded = decodeReply(payload, TOOLS, "Claude")
    expect(decoded.calls).toHaveLength(1)
    expect(decoded.calls[0]!.function.name).toBe("write_file")

    const md = [
      "Example inside fenced code:",
      "```xml",
      '<roguescientist-delegate agent="codex">do not spawn</roguescientist-delegate>',
      "```",
      'Inline `<roguescientist-delegate agent="claude">also ignore</roguescientist-delegate>`',
      '<roguescientist-delegate agent="codex" path="real">run this one</roguescientist-delegate>',
    ].join("\n")
    expect(parseDelegates(md)).toEqual([{ agent: "codex", model: undefined, task: "run this one", path: "real", minutes: 60 }])
  })
})

describe("review fixes: security, tools, and memory lifecycle", () => {
  test("toolEnv strips HF, Kaggle, GitHub, NPM, and AWS tokens while keeping non-secret vars", () => {
    const vars: Record<string, string> = {
      HF_TOKEN: "hf_secret",
      HUGGING_FACE_HUB_TOKEN: "hf_hub_secret",
      KAGGLE_KEY: "kg_secret",
      KAGGLE_API_TOKEN: "kg_tok",
      GITHUB_TOKEN: "ghp_secret",
      GH_TOKEN: "gh_secret",
      NPM_TOKEN: "npm_secret",
      AWS_SESSION_TOKEN: "aws_tok",
      TOKENIZERS_PARALLELISM: "false",
    }
    const prev = Object.keys(vars).map(k => [k, process.env[k]] as const)
    Object.assign(process.env, vars)
    try {
      const env = toolEnv()
      for (const k of Object.keys(vars)) {
        if (k === "TOKENIZERS_PARALLELISM") expect(env[k]).toBe("false")
        else expect(env[k]).toBeUndefined()
      }
    } finally {
      for (const [k, v] of prev) { if (v === undefined) delete process.env[k]; else process.env[k] = v }
    }
  })

  test("sandboxed wraps argv[0] containing '=' so BSD env cannot treat it as a variable assignment", () => {
    const cwd = tempDir("rs-sbx-")
    if (fenced()) {
      const wrapped = sandboxed(["FOO=bar", "arg1"], [cwd])
      expect(wrapped.slice(-6)).toEqual(["/bin/sh", "-c", 'exec "$@"', "--", "FOO=bar", "arg1"])
    }
  })

  test("openPage blocks hostnames whose DNS resolves to loopback or link-local private IPs", async () => {
    const signal = new AbortController().signal
    await expect(openPage("https://rebind.example.org/secret", signal, async () => [{ address: "127.0.0.1" }]))
      .rejects.toThrow("resolves to an address on this computer or inside a private network")
    await expect(openPage("https://meta.example.org/latest", signal, async () => [{ address: "169.254.169.254" }]))
      .rejects.toThrow("resolves to an address on this computer or inside a private network")
  })

  test("judgeArgv blocks flag injection and NUL bytes; judgeFiles blocks path traversal outside cwd", () => {
    expect(judgeArgv("python3 eval.py {model}", { model: "--exec=bad" })).toEqual({ error: expect.stringContaining('starts with "-"') })
    expect(judgeArgv("python3 eval.py {model}", { model: "ok\0bad" })).toEqual({ error: expect.stringContaining("NUL byte") })
    // Negative numeric values stay allowed
    expect(judgeArgv("python3 eval.py {offset}", { offset: -0.5 })).toEqual({ argv: ["python3", "eval.py", "-0.5"] })

    const parent = tempDir("rs-judge-parent-")
    const cwd = join(parent, "work")
    mkdirSync(cwd, { recursive: true })
    writeFileSync(join(parent, "outside.txt"), "secret\n")
    expect(judgeFiles(cwd, "python3 eval.py {preds}", { preds: "../outside.txt" })).toBeUndefined()
  })

  test("TOOLS guards edit_file empty old_text, read_file negative limit, and preserves tail in cap()", async () => {
    const cwd = tempDir("rs-tools-")
    writeFileSync(join(cwd, "a.txt"), "line1\nline2\nline3\n")
    const read = TOOLS.find(t => t.name === "read_file")!
    const edit = TOOLS.find(t => t.name === "edit_file")!
    const run = TOOLS.find(t => t.name === "run_command")!

    const r = await read.run({ path: "a.txt", limit: -5 }, cwd, new AbortController().signal)
    expect(r.ok).toBe(true)
    expect(r.output).toContain("line1")

    const e = await edit.run({ path: "a.txt", old_text: "", new_text: "x" }, cwd, new AbortController().signal)
    expect(e.ok).toBe(false)
    expect(e.output).toContain("non-empty")

    const longOut = await run.run({ command: `python3 -c 'print("HEAD_MARK"); print("x" * 40000); print("TAIL_SCORE=0.9876")'` }, cwd, new AbortController().signal)
    expect(longOut.ok).toBe(true)
    expect(longOut.output).toContain("HEAD_MARK")
    expect(longOut.output).toContain("TAIL_SCORE=0.9876")
  })

  test("Lab.closeIdle closes connections on settled sub-agents and preserves permissionMode", async () => {
    const { lab, store } = await makeLab()
    try {
      const lead = lab.createSession({ target: { provider: "sim" }, cwd: tempDir("rs-lab-"), title: "lead" })
      const child = lab.createSession({ target: { provider: "sim" }, cwd: lead.record.cwd, title: "child", parentId: lead.record.id, permissionMode: "read-only" })
      let closed = 0
      child.conn = { close: async () => { closed++ } } as any
      lab.closeIdle(child.record.id)
      expect(closed).toBe(1)
      expect(child.conn).toBeUndefined()
      expect(lab.session(child.record.id)?.permissionMode).toBe("read-only")
    } finally {
      await lab.shutdown()
      store.close()
    }
  })
})

describe("review fixes: compute billing, PID reuse, and local staging", () => {
  test("hfHeld reserves full worst-case cost for both running and disconnected HF jobs without subtracting unsettled estimatedUsd", () => {
    const root = tempDir("rs-hf-held-")
    const now = Date.now()
    const svc = new ComputeService(root)
    const writeJob = (id: string, status: "running" | "disconnected", estimatedUsd?: number) => {
      const dir = join(root, "jobs", id)
      mkdirSync(dir, { recursive: true })
      writeState(join(dir, "record.json"), {
        id, provider: "hf", runtimeId: "hf", project: root, name: id, argv: ["echo"], inputs: [], outputs: [],
        status, createdAt: now, deadlineAt: now + 10 * 60_000,
        outputDir: dir, metricsPath: join(dir, "metrics.jsonl"), logPath: join(dir, "run.log"),
        hf: { namespace: "me", flavor: "a10g", image: "python:3.12", microUsdPerMinute: 1_000_000 }, // $1/min => $10 ceiling
        ...(estimatedUsd !== undefined ? { usage: { elapsedMs: 60_000, estimatedUsd } } : {}),
      })
      if (status === "running") writeState(join(dir, "worker.json"), { pid: process.pid, at: now })
    }
    writeJob("job-running", "running", 7.5)
    writeJob("job-disc", "disconnected")
    expect(svc.hfHeld()).toBeCloseTo(20, 5)
  })

  test("workerAlive returns false when recorded process start time does not match current PID", () => {
    const dir = tempDir("rs-pid-")
    const file = join(dir, "worker.json")
    writeState(file, { pid: process.pid, at: Date.now(), started: "Mon Jan  1 00:00:00 1970" })
    expect(workerAlive(file)).toBe(false)
  })

  test("programsFromProject only rewrites argv[0] and blocks '../' escapes outside project", async () => {
    const parent = tempDir("rs-prog-")
    const project = join(parent, "proj"), copy = join(parent, "copy")
    mkdirSync(join(project, "bin"), { recursive: true })
    mkdirSync(copy, { recursive: true })
    const tool = join(project, "bin/run.sh"), argExec = join(project, "bin/data.sh"), outside = join(parent, "escape.sh")
    writeFileSync(tool, "#!/bin/sh\necho ok\n"); chmodSync(tool, 0o755)
    writeFileSync(argExec, "#!/bin/sh\necho arg\n"); chmodSync(argExec, 0o755)
    writeFileSync(outside, "#!/bin/sh\necho bad\n"); chmodSync(outside, 0o755)

    // argv[0] rewritten; executable argv[1] is NOT rewritten
    expect(await programsFromProject(["bin/run.sh", "bin/data.sh"], copy, project)).toEqual({
      argv: [tool, "bin/data.sh"],
      taken: ["bin/run.sh"],
    })
    // '../escape.sh' is rejected
    expect(await programsFromProject(["../escape.sh"], copy, project)).toEqual({
      argv: ["../escape.sh"],
      taken: [],
    })
  })
})
