import { describe, expect, test } from "bun:test"
import { readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { appendScoreRow, buildScoreRow } from "../src/board/score-write"
import { readScoreFile } from "../src/board/judge"
import { SCORE_FILE } from "../src/core/name"
import { delegatesInItems, delegateWhy, hasDelegates, itemDelegates, normalizeDelegateAsks, normalizeDelegateCall } from "../src/core/handoff"
import { runCli } from "../src/cli"
import { ComputeService } from "../src/compute/service"
import { pathEndedKey, setShare } from "../src/compute/share"
import { TOOLS, waitIds } from "../src/providers/tools"
import { decodeStructured, InvalidReplyFormat } from "../src/providers/cli-reply"
import { ModelSession } from "../src/providers/openai"
import { simProvider } from "../src/providers/sim"
import { codexModelArgs, decodeCodexReply } from "../src/providers/codex-model"
import { Helpers } from "../src/collab/helpers"
import { asksOf, delegationOf, standsAlone } from "../src/ui/kit/derive"
import { Store } from "../src/store/db"
import { makeLab, tempDir, until } from "./helpers"

describe("roguescientist score add", () => {
  test("validates fields, writes under a lock without interleaving, and preserves trailing newlines", async () => {
    const cwd = tempDir("rs-score-")
    // Start with a file missing a trailing newline
    writeFileSync(join(cwd, SCORE_FILE), '{"score": 0.5, "goal": "max", "name": "auc", "noise": 0.005}')

    const results = await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        appendScoreRow(cwd, {
          score: 0.5 + (i + 1) * 0.01,
          path: `Path ${i}`,
          note: `trial ${i}`,
          extra: { seed: i },
        }),
      ),
    )
    expect(results.map(r => r.n).sort((a, b) => a - b)).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13])

    const lines = readFileSync(join(cwd, SCORE_FILE), "utf8").trim().split("\n")
    expect(lines).toHaveLength(13)
    const read = readScoreFile(cwd)!
    expect(read.tried).toBe(13)
    expect(read.best?.score).toBeCloseTo(0.62, 6)
    expect(read.rows.every(r => typeof r.score === "number")).toBe(true)
    // Appended rows write ISO "time" (matching board/goal.ts and board/pace.ts), never "ts".
    for (const r of read.rows.slice(1)) {
      expect(typeof r.row.time).toBe("string")
      expect(Number.isNaN(Date.parse(String(r.row.time)))).toBe(false)
      expect(r.row.ts).toBeUndefined()
    }
  })

  test("CLI score add reports within the noise rather than new best for wiggles smaller than noise", async () => {
    const cwd = tempDir("rs-score-noise-")
    const captured: string[] = []
    const origWrite = process.stdout.write.bind(process.stdout)
    ;(process.stdout as any).write = (chunk: string | Uint8Array) => {
      captured.push(typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8"))
      return true
    }
    try {
      expect(await runCli(["score", "add", "--cwd", cwd, "--score", "0.80", "--goal", "max", "--name", "acc", "--noise", "0.01", "--note", "baseline"])).toBe(0)
      expect(captured.join("")).toContain("(new best)")
      captured.length = 0

      // 0.805 beats 0.80 by 0.005 < noise 0.01: within the noise, not a real new best
      expect(await runCli(["score", "add", "--cwd", cwd, "--score", "0.805", "--note", "tiny tweak"])).toBe(0)
      const noiseOut = captured.join("")
      expect(noiseOut).toContain("within the noise")
      expect(noiseOut).not.toContain("(new best)")
      captured.length = 0

      // JSON output reflects withinNoise: true and isBest: false
      expect(await runCli(["score", "add", "--cwd", cwd, "--score", "0.807", "--note", "tiny tweak 2", "--json"])).toBe(0)
      const jsonNoise = JSON.parse(captured.join(""))
      expect(jsonNoise.isBest).toBe(false)
      expect(jsonNoise.withinNoise).toBe(true)
      captured.length = 0

      // 0.85 beats 0.80 by 0.05 >= noise 0.01: real new best
      expect(await runCli(["score", "add", "--cwd", cwd, "--score", "0.85", "--note", "real gain", "--json"])).toBe(0)
      const jsonReal = JSON.parse(captured.join(""))
      expect(jsonReal.isBest).toBe(true)
      expect(jsonReal.withinNoise).toBe(false)
    } finally {
      ;(process.stdout as any).write = origWrite
    }
  })

  test("rejects malformed fields and supports retractions, non-finite scores, and outside origin", async () => {
    expect(() => buildScoreRow({ origin: "outside", score: 0.9 })).toThrow("--source")
    expect(() => buildScoreRow({ retracts: 2 })).toThrow("--note")
    expect(() => buildScoreRow({ noise: -0.1, score: 0.5 })).toThrow(">= 0")
    expect(() => buildScoreRow({ score: 0.5, extra: { score: 0.9 } })).toThrow("own option")
    expect(() => buildScoreRow({})).toThrow("needs --score")

    const cwd = tempDir("rs-score-ret-")
    const first = await appendScoreRow(cwd, { score: 0.99, goal: "max", name: "auc", note: "leaky" })
    const second = await appendScoreRow(cwd, { score: 0.82, note: "clean" })
    const nanRow = await appendScoreRow(cwd, { score: "nan", note: "diverged" })
    const retract = await appendScoreRow(cwd, { retracts: first.n, note: "fold leakage" })
    const outside = await appendScoreRow(cwd, { score: 0.95, origin: "outside", source: "public notebook" })
    expect([first.n, second.n, nanRow.n, retract.n, outside.n]).toEqual([1, 2, 3, 4, 5])

    const read = readScoreFile(cwd)!
    expect(read.best?.n).toBe(5)
    expect(read.best?.outside?.source).toBe("public notebook")
    expect(read.own?.n).toBe(2)
    expect(read.failed).toBe(1)
    expect(read.taken.has(1)).toBe(true)
  })

  test("CLI score add infers path from active session share and score status prints summary", async () => {
    const prevHome = process.env.ROGUESCIENTIST_HOME
    const prevSession = process.env.ROGUESCIENTIST_SESSION_ID
    const home = tempDir("rs-score-home-")
    const cwd = tempDir("rs-score-cli-")
    process.env.ROGUESCIENTIST_HOME = home
    try {
      const store = new Store()
      try {
        store.saveSession({ id: "s-lead", title: "lead", provider: "sim", cwd, origin: "roguescientist", status: "idle", createdAt: 1, updatedAt: 1 })
        store.saveSession({ id: "s-path", title: "path", provider: "sim", cwd, origin: "roguescientist", status: "working", createdAt: 2, updatedAt: 2, parentId: "s-lead" })
        setShare(store, "s-path", { lead: "s-lead", path: "gbdt-folds", machines: [{ id: "local", cores: 2 }], at: 2 })
      } finally { store.close() }

      process.env.ROGUESCIENTIST_SESSION_ID = "s-path"
      const codeAdd = await runCli(["score", "add", "--cwd", cwd, "--score", "0.875", "--goal", "max", "--name", "val_auc", "--noise", "0.002", "--note", "first run", "--extra", '{"model":"lgb"}'])
      expect(codeAdd).toBe(0)
      const read = readScoreFile(cwd)!
      expect(read.best?.score).toBe(0.875)
      expect(read.best?.row.path).toBe("gbdt-folds")
      expect(read.best?.row.model).toBe("lgb")

      const codeStatus = await runCli(["score", "status", "--cwd", cwd, "--json"])
      expect(codeStatus).toBe(0)
    } finally {
      if (prevHome === undefined) delete process.env.ROGUESCIENTIST_HOME
      else process.env.ROGUESCIENTIST_HOME = prevHome
      if (prevSession === undefined) delete process.env.ROGUESCIENTIST_SESSION_ID
      else process.env.ROGUESCIENTIST_SESSION_ID = prevSession
    }
  })
})

test("CLI replies unwrap only an unambiguous extra arguments object, before permissions", async () => {
  const command = TOOLS.find(t => t.name === "run_command")!
  const decode = (args: unknown, tool = command) => {
    const reply = decodeStructured({ calls: [{ tool: tool.name, arguments: args }] }, [tool], "Claude")
    return JSON.parse(reply.calls[0]!.function.arguments)
  }
  const inner = { command: "printf hello" }
  const wrapped = { arguments: JSON.stringify(inner) }
  expect(decode(wrapped)).toEqual(inner)
  expect(decode(JSON.stringify(wrapped))).toEqual(inner)
  expect(decode({ ...wrapped, command: "pwd" }).command).toBe("pwd")
  expect(decode(wrapped, { ...command, parameters: { properties: { arguments: { type: "string" } } } })).toEqual(wrapped)
  for (const text of ["printf hello", '["pwd"]', "null", "{"]) {
    expect(() => decode({ arguments: text })).toThrow(InvalidReplyFormat)
  }
  const cwd = tempDir()
  for (const args of [{}, { command: "  " }, { command: ["pwd"] }, { command: null }]) {
    const result = await command.run(args, cwd, new AbortController().signal)
    expect(result).toEqual({ ok: false, output: 'run_command requires a non-empty "command" string.' })
  }
})

test("a wrapped shell request shows the decoded command for approval and can be denied", async () => {
  const cwd = tempDir(), command = "touch should-not-exist"
  let requested = false, denied = false, detail: string | undefined
  const session = new ModelSession({ cwd, model: "test", permissionMode: "ask" },
    { name: "Mock", base_url: "local-cli" }, 3, "mock", undefined, async () => [], async req => {
      if (requested) return { text: "Done", calls: [] }
      requested = true
      return decodeStructured({ calls: [{ tool: "run_command", arguments: { arguments: JSON.stringify({ command }) } }] }, req.tools, "Claude")
    })
  session.subscribe(event => {
    if (event.type === "permission") {
      detail = event.request.detail
      void session.respondPermission(event.request.id, "deny")
    }
    if (event.type === "tool-end") denied = event.status === "denied"
  })
  try {
    await session.send("check the request")
    await until(() => denied, 2000)
    expect(detail).toBe(command)
    expect(await Bun.file(join(cwd, "should-not-exist")).exists()).toBe(false)
  } finally { await session.close() }
})

describe("wait_for_job tool", () => {
  test("suspends until local compute job completes and returns status, logs, metrics, and artifacts", async () => {
    const prevHome = process.env.ROGUESCIENTIST_HOME
    const home = tempDir("rs-wait-home-")
    const project = tempDir("rs-wait-proj-")
    process.env.ROGUESCIENTIST_HOME = home
    try {
      const svc = new ComputeService()
      const job = await svc.submit({
        runtimeId: "local",
        project,
        name: "quick-train",
        argv: [process.execPath, "-e", 'console.log("epoch 1 ok"); await Bun.write(process.env.ROGUESCIENTIST_METRICS_FILE!, "{\\"score\\":0.91}\\n"); await Bun.write("out.txt", "done")'],
        outputs: ["out.txt"],
      })
      const waitTool = TOOLS.find(t => t.name === "wait_for_job")!
      const res = await waitTool.run({ ids: [job.id] }, project, new AbortController().signal)
      expect(res.ok).toBe(true)
      expect(res.output).toContain(`${job.id} (quick-train, local): completed (exit 0)`)
      expect(res.output).toContain("epoch 1 ok")
      expect(res.output).toContain('"score":0.91')
      expect(res.output).toContain("out.txt")
      // A CLI can encode the array a second time, even inside a structured tool call.
      for (const ids of [JSON.stringify([job.id, job.id]), job.id]) {
        const input = { ids, seconds: "120", any: "false" }
        expect(waitTool.title(input)).toBe(`Wait for ${job.id}`)
        const waited = await waitTool.run(input, project, new AbortController().signal)
        expect(waited.ok).toBe(true)
        expect(waited.output).toEqual(res.output)
      }
    } finally {
      if (prevHome === undefined) delete process.env.ROGUESCIENTIST_HOME
      else process.env.ROGUESCIENTIST_HOME = prevHome
    }
  }, 15_000)

  test("supports any=true to return as soon as the faster job finishes", async () => {
    const prevHome = process.env.ROGUESCIENTIST_HOME
    const home = tempDir("rs-wait-any-home-")
    const project = tempDir("rs-wait-any-proj-")
    process.env.ROGUESCIENTIST_HOME = home
    try {
      const svc = new ComputeService()
      const fast = await svc.submit({ runtimeId: "local", project, name: "fast", argv: [process.execPath, "-e", 'console.log("fast-done")'] })
      const slow = await svc.submit({ runtimeId: "local", project, name: "slow", argv: [process.execPath, "-e", "await Bun.sleep(10000)"] })
      const waitTool = TOOLS.find(t => t.name === "wait_for_job")!
      const started = Date.now()
      const res = await waitTool.run({ ids: [fast.id, slow.id], any: true }, project, new AbortController().signal)
      expect(Date.now() - started).toBeLessThan(6000)
      expect(res.output).toContain(`${fast.id} (fast, local): completed`)
      try {
        const encoded = await waitTool.run({ ids: JSON.stringify([fast.id, slow.id]), any: "true", seconds: "9" }, project, new AbortController().signal)
        expect(encoded.output).toContain(`${slow.id} (slow, local):`)
        expect(Date.now() - started).toBeLessThan(6000)
      } finally { await svc.stop(slow.id) }
    } finally {
      if (prevHome === undefined) delete process.env.ROGUESCIENTIST_HOME
      else process.env.ROGUESCIENTIST_HOME = prevHome
    }
  }, 15_000)

  test("delivers all three pieces of path news (ended path, changed compute share, and other paths' scores)", async () => {
    const prevHome = process.env.ROGUESCIENTIST_HOME
    const home = tempDir("rs-wait-news-home-")
    const project = tempDir("rs-wait-news-proj-")
    process.env.ROGUESCIENTIST_HOME = home
    try {
      // Seed an initial score row and mark it already heard by s-path
      await appendScoreRow(project, { score: 0.70, goal: "max", name: "acc", path: "path-a", note: "init" })
      const store = new Store()
      try {
        store.saveSession({ id: "s-lead", title: "lead", provider: "sim", cwd: project, origin: "roguescientist", status: "idle", createdAt: 1, updatedAt: 1 })
        store.saveSession({ id: "s-path", title: "path-a", provider: "sim", cwd: project, origin: "roguescientist", status: "working", createdAt: 2, updatedAt: 2, parentId: "s-lead" })
        setShare(store, "s-path", { lead: "s-lead", path: "path-a", machines: [{ id: "local", cores: 2 }], at: 2 })
        store.set("score:heard:s-path", 1)
        // Simulate lead changing compute share, ending the path, and another path logging a score
        setShare(store, "s-path", { lead: "s-lead", path: "path-a", machines: [{ id: "local", cores: 4 }], at: 3, changedAt: 3 })
        store.set(pathEndedKey("s-path"), { at: 4, why: "plateaued" })
      } finally { store.close() }
      await appendScoreRow(project, { score: 0.84, path: "path-b", note: "feature interaction" })

      const svc = new ComputeService()
      const job = await svc.submit({ runtimeId: "local", project, name: "news-job", argv: [process.execPath, "-e", 'console.log("done")'] })
      const waitTool = TOOLS.find(t => t.name === "wait_for_job")!
      const res = await waitTool.run({ ids: [job.id] }, project, new AbortController().signal, "s-path")
      expect(res.ok).toBe(true)
      expect(res.output).toContain("The agent that leads ended this path: plateaued.")
      expect(res.output).toContain("The agent that leads changed this path's compute:")
      expect(res.output).toContain('path "path-b": 0.84 (feature interaction)')
    } finally {
      if (prevHome === undefined) delete process.env.ROGUESCIENTIST_HOME
      else process.env.ROGUESCIENTIST_HOME = prevHome
    }
  }, 15_000)

  test("a turn that waits on a job for longer than the quiet limit is not stopped as if the model had gone quiet", async () => {
    // A path waited on a long Kaggle job with wait_for_job, which says it waits until the job settles. After 20
    // minutes Rogue Scientist stopped the turn: "nothing came from Claude subscription ... a fault of the connection"
    // (a live run, 2026-12-18). The wait was Rogue Scientist's own, with the job read every half second.
    const prevHome = process.env.ROGUESCIENTIST_HOME
    const home = tempDir("rs-wait-quiet-home-"), project = tempDir("rs-wait-quiet-proj-")
    process.env.ROGUESCIENTIST_HOME = home
    try {
      const job = await new ComputeService().submit({ runtimeId: "local", project, name: "long", argv: [process.execPath, "-e", "await Bun.sleep(3000)"] })
      let asked = 0
      const fake = {
        ...simProvider, id: "fake", name: "Fake", kind: "model" as const,
        capabilities: { ...simProvider.capabilities, resume: false },
        open: (opts: any) => new ModelSession(opts, { base_url: "" }, 0, "fake", undefined, async () => [], async () => {
          asked++
          return asked === 1 ? { text: "", calls: [{ id: "w1", type: "function", function: { name: "wait_for_job", arguments: JSON.stringify({ ids: [job.id] }) } }] } : { text: "The job ended.", calls: [] }
        }),
      }
      // 0.6 s without a word stops a turn: the job takes 3 s, and the turn is looked at every second
      const { lab } = await makeLab({ limits: { max_quiet_minutes: 0.01 } as any }, [fake])
      const s = lab.createSession({ target: { provider: "fake", model: "test" }, cwd: project })
      await lab.send(s.record.id, "wait for the job")
      await until(() => s.record.status === "idle", 12_000)
      expect(s.items.some(i => i.kind === "notice" && i.text.startsWith("Rogue Scientist stopped the turn"))).toBe(false)
      // the wait ran to the job's end, and the model was asked again with what it returned
      const wait = s.items.find(i => i.kind === "tool") as { status: string; output?: string } | undefined
      expect(wait?.status).toBe("ok")
      expect(wait?.output).toContain(`${job.id} (long, local): completed`)
      expect(asked).toBe(2)
    } finally {
      if (prevHome === undefined) delete process.env.ROGUESCIENTIST_HOME
      else process.env.ROGUESCIENTIST_HOME = prevHome
    }
  }, 20_000)

  test("returns error cleanly for unknown job id or empty ids", async () => {
    const waitTool = TOOLS.find(t => t.name === "wait_for_job")!
    expect((await waitTool.run({ ids: [] }, tempDir("rs-wait-empty-"), new AbortController().signal)).ok).toBe(false)
    expect((await waitTool.run({ ids: ["job-doesnotexist0000"] }, tempDir("rs-wait-miss-"), new AbortController().signal)).ok).toBe(false)
    const cwd = tempDir()
    for (const ids of ["[]", {}, [null], [""], [], " , ", 3]) {
      const result = await waitTool.run({ ids }, cwd, new AbortController().signal)
      expect(result.output).toContain('non-empty "ids" array')
    }
    // an entry that is no id is left out, and the rest is looked up
    for (const ids of ['["job-x"', ["job-x", 3], ["job-x", ""]]) {
      const result = await waitTool.run({ ids }, cwd, new AbortController().signal)
      expect(result.ok).toBe(false); expect(result.output).not.toContain('non-empty "ids" array'); expect(result.output).toContain("job-x")
    }
  })
  test("ids written plainly, as a JSON string, or beside an entry that is no id are read as the ids they name", () => {
    expect(waitIds("job-a, job-b")).toEqual(["job-a", "job-b"])
    expect(waitIds("job-a job-b,job-c")).toEqual(["job-a", "job-b", "job-c"])
    expect(waitIds('"job-a"')).toEqual(["job-a"])
    expect(waitIds('["job-a", "job-b"]')).toEqual(["job-a", "job-b"])
    expect(waitIds(["job-a", 3, "", null, " job-b ", "job-a"])).toEqual(["job-a", "job-b"])
    expect(TOOLS.find(t => t.name === "wait_for_job")!.title({ ids: "job-a, job-b" })).toBe("Wait for job-a, job-b")
  })
})

describe("delegate_paths native tool", () => {
  test("requires a non-empty why, returns a truthful answer, and extracts asks + why across handoff and UI derive", async () => {
    expect(normalizeDelegateAsks([]).error).toContain("non-empty")
    expect(normalizeDelegateAsks([{ agent: "codex-cli", task: "   " }]).error).toContain("task")
    expect(normalizeDelegateCall({ paths: [{ agent: "codex-cli", task: "Do X" }] }).error).toContain("why")
    expect(normalizeDelegateCall({ why: "   ", paths: [{ agent: "codex-cli", task: "Do X" }] }).error).toContain("why")

    const delTool = TOOLS.find(t => t.name === "delegate_paths")!
    const missingWhy = await delTool.run({ paths: [{ agent: "codex-cli", task: "Run baseline." }] }, tempDir("rs-del-why-"), new AbortController().signal)
    expect(missingWhy.ok).toBe(false)
    expect(missingWhy.output).toContain("why")

    // a task of one word is refused at the call, so the turn goes on and nothing starts (a live run, 2026-12-16: a
    // lead's first call gave four paths the task "TASK_PLACEHOLDER", and all four started on it)
    expect(normalizeDelegateAsks([{ agent: "codex-cli", path: "luna", task: "TASK_PLACEHOLDER" }]).error).toContain('the one word "TASK_PLACEHOLDER" as its task')
    const placeholder = await delTool.run({ why: "Light models first.", paths: [{ agent: "codex-cli", path: "luna", compute: "local:4", task: "Try a forest." }, { agent: "claude-cli", path: "haiku", compute: "local:3", task: "TASK_PLACEHOLDER" }] }, tempDir("rs-del-word-"), new AbortController().signal)
    expect(placeholder.ok).toBe(false)
    expect(placeholder.output).toStartWith('paths[1] has the one word "TASK_PLACEHOLDER" as its task.')
    expect(placeholder.output).toContain("Nothing was requested.")

    const goodRun = await delTool.run({
      why: "Two independent model families can run in parallel; light models first to explore fast.",
      paths: [{ agent: "codex-cli", model: "gpt-5", path: "gbdt", task: "Try GBDT." }],
    }, tempDir("rs-del-ok-"), new AbortController().signal)
    expect(goodRun.ok).toBe(true)
    expect(goodRun.output).toContain("will go to Rogue Scientist when this turn ends")
    expect(goodRun.output).toContain("check it and say what started or what was refused")
    expect(goodRun.output).not.toContain("Queued")
    expect(goodRun.output).not.toContain("to start now")

    const toolItem = {
      kind: "tool" as const,
      id: "call_1",
      ts: 1,
      tool: "delegate_paths",
      toolKind: "other" as const,
      title: "Delegate 2 paths",
      status: "ok" as const,
      input: {
        why: "Split tree folds and baseline review across two agents.",
        paths: [
          { agent: "codex-cli", model: "gpt-5", path: "Gradient Folds!", minutes: 45, compute: "local:4", effort: "high", task: "Try gradient folds." },
          { agent: "claude-cli", task: "Review baseline." },
        ],
      },
    }
    const found = itemDelegates(toolItem)
    expect(found).toEqual([
      { agent: "codex-cli", model: "gpt-5", path: "gradient-folds", minutes: 45, compute: "local:4", effort: "high", task: "Try gradient folds." },
      { agent: "claude-cli", model: undefined, task: "Review baseline." },
    ])
    expect(delegateWhy(toolItem)).toBe("Split tree folds and baseline review across two agents.")
    expect(delegatesInItems([toolItem])).toEqual({ asks: found, key: "call_1" })
    expect(hasDelegates([toolItem])).toBe(true)
    expect(asksOf(toolItem)).toEqual(found)
    expect(standsAlone(toolItem)).toBe(true)
    const del = delegationOf(toolItem, [], undefined, { nameOf: p => p, now: 10 })
    expect(del?.why).toBe("Split tree folds and baseline review across two agents.")
    expect(del?.helpers).toHaveLength(2)
  })

  test("delegate_paths is only offered to conversations allowed to start sub agents (canDelegate)", async () => {
    const seenTools: string[][] = []
    const makeSession = (canDelegate?: boolean) => new ModelSession(
      { cwd: tempDir("rs-gate-"), model: "m1", permissionMode: "allow-all", ...(canDelegate ? { canDelegate: true } : {}) },
      { name: "Gate Mock", base_url: "local-cli" },
      4,
      "gate-mock",
      undefined,
      async () => [{ id: "m1", label: "m1", default: true }],
      async req => {
        seenTools.push(req.tools.map(t => t.name))
        return { text: "ok", calls: [] }
      },
    )
    const runOne = async (s: ModelSession) => new Promise<void>(resolve => {
      s.subscribe(e => { if (e.type === "turn-end") resolve() })
      void s.send("hello")
    })

    await runOne(makeSession(false))
    await runOne(makeSession(true))
    expect(seenTools[0]).not.toContain("delegate_paths")
    expect(seenTools[1]).toContain("delegate_paths")

    // Also verify Lab + Helpers grants canDelegate to depth 0 and depth 1, and denies depth 2 and helpers="off"
    const { lab, store } = await makeLab()
    try {
      new Helpers(lab)
      const lead = lab.createSession({ target: { provider: "sim" }, cwd: tempDir("rs-depth-"), title: "lead" })
      const child = lab.createSession({ target: { provider: "sim" }, cwd: lead.record.cwd, title: "child", parentId: lead.record.id, role: "helper" })
      const grand = lab.createSession({ target: { provider: "sim" }, cwd: lead.record.cwd, title: "grand", parentId: child.record.id, role: "helper" })
      expect(lab.canDelegate?.(lead)).toBe(true)
      expect(lab.canDelegate?.(child)).toBe(true)
      expect(lab.canDelegate?.(grand)).toBe(false)
    } finally {
      await lab.shutdown()
      store.close()
    }
  })

  test("ModelSession ends turn immediately after delegate_paths succeeds (zero extra LLM round-trip) and Helpers starts the paths", async () => {
    let transportCalls = 0
    const delegateProvider = {
      id: "lead-mock",
      name: "Lead Mock",
      kind: "simulated" as const,
      category: "custom" as const,
      description: "mock",
      capabilities: { resume: false, cancel: true, steer: true, permissions: true, models: true, switchModel: false, usage: false, cost: false, streaming: false },
      availability: async () => ({ installed: true, auth: "ok" as const, detail: "ok" }),
      listModels: async () => [{ id: "m1", label: "m1", default: true }],
      open: (opts: any) => new ModelSession(
        { ...opts, model: "m1" },
        { name: "Lead Mock", base_url: "local-cli" },
        8,
        "lead-mock",
        undefined,
        async () => [{ id: "m1", label: "m1", default: true }],
        async () => {
          transportCalls++
          if (transportCalls === 1) {
            return {
              text: "Starting a helper.",
              calls: [{
                id: "call_del_1",
                type: "function",
                function: {
                  name: "delegate_paths",
                  arguments: JSON.stringify({
                    why: "One small check handed to the simulated agent so it runs in its own pane.",
                    paths: [{ agent: "sim", task: "Compute 2+2 and report." }],
                  }),
                },
              }],
            }
          }
          return { text: "Received helper report.", calls: [] }
        },
      ),
    }

    const { lab, store } = await makeLab()
    lab.setProviders([delegateProvider, ...lab.providers.values()])
    await lab.refreshProviders()
    const helpers = new Helpers(lab)
    try {
      const lead = lab.createSession({ target: { provider: "lead-mock", model: "m1" }, cwd: tempDir("rs-del-"), title: "lead", permissionMode: "allow-all" })
      await lab.ask(lead.record.id, "Delegate one task.")
      // Turn ended immediately after delegate_paths without a second LLM call before Helpers ran
      expect(transportCalls).toBe(1)
      await until(() => lab.recentSessions(20).some(s => s.parentId === lead.record.id), 4000)
      await until(() => transportCalls >= 2 && lead.record.status === "idle", 4000)
      expect(helpers.active(lead.record.id)).toBeUndefined()
      expect(lead.items.some(i => i.kind === "user" && i.source === "collab" && i.text.includes("The agent you asked for has finished."))).toBe(true)
    } finally {
      await lab.shutdown()
      store.close()
    }
  }, 15_000)

  test("Codex Structured Outputs builds recursive strict schema for delegate_paths and strips nested nulls", async () => {
    const dir = tempDir("rs-codex-schema-")
    await codexModelArgs(dir, { slug: "gpt-test", display_name: "GPT Test", visibility: "list" }, TOOLS)
    const schema = JSON.parse(readFileSync(join(dir, "reply.json"), "utf8"))
    const choices = schema.properties.reply.anyOf as any[]
    const delChoice = choices.find(c => c.properties?.delegate_paths)
    expect(delChoice).toBeDefined()
    expect(delChoice.properties.delegate_paths.required.sort()).toEqual(["paths", "why"])
    const itemSchema = delChoice.properties.delegate_paths.properties.paths.items
    expect(itemSchema.additionalProperties).toBe(false)
    expect(itemSchema.required.sort()).toEqual(["agent", "compute", "effort", "from", "minutes", "model", "path", "task"])
    expect(itemSchema.properties.model).toEqual({ anyOf: [{ type: "string", description: expect.any(String) }, { type: "null" }] })

    const decoded = decodeCodexReply(JSON.stringify({
      reply: {
        delegate_paths: {
          why: "Baseline fits a single light path.",
          paths: [{ agent: "codex-cli", task: "Run baseline", model: null, path: "base", minutes: 30, compute: "local:2", effort: null, from: null }],
        },
      },
    }), TOOLS)
    expect(decoded.calls).toHaveLength(1)
    expect(JSON.parse(decoded.calls[0]!.function.arguments)).toEqual({
      why: "Baseline fits a single light path.",
      paths: [{ agent: "codex-cli", task: "Run baseline", path: "base", minutes: 30, compute: "local:2" }],
    })
  })
})
