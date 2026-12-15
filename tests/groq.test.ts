import { expect, spyOn, test } from "bun:test"
import { connectGroq, groqChatModels, groqProvider } from "../src/providers/groq"
import { makeLab, tempDir, timed, until } from "./helpers"

const BASE = "https://api.groq.com/openai/v1"
const listed = [{ id: "qwen/qwen3.8-27b", active: true, context_window: 262144 }, { id: "openai/gpt-oss-120b", context_window: 131072 }, { id: "whisper-large-v3", context_window: 448 },
  { id: "openai/gpt-oss-safeguard-20b", context_window: 131072 }, { id: "meta-llama/llama-guard-4-12b" }, { id: "retired/model", active: false, context_window: 999999 }, { id: "playai-tts" },
  { id: "openai/gpt-oss-20b", context_window: 131072 }, { id: 3 }]

test("of what Groq lists for a key, the models in use that answer in text", () => {
  const models = groqChatModels(listed)
  expect(models.map(m => m.id)).toEqual(["openai/gpt-oss-120b", "openai/gpt-oss-20b", "qwen/qwen3.8-27b"])
  // the one with the most room to read is what a conversation gets when it names none
  expect(models.filter(m => m.default).map(m => m.id)).toEqual(["qwen/qwen3.8-27b"])
  // with no room said for any, the first by name
  expect(groqChatModels(listed.map(m => ({ id: m.id, active: m.active }))).filter(m => m.default).map(m => m.id)).toEqual(["openai/gpt-oss-120b"])
  expect(groqChatModels([])).toEqual([])
})

test("a pasted key is checked by asking for the list of models, and kept only when Groq accepts it", async () => {
  const saved: string[] = [], asked: Array<{ url: string; auth: string | null; method: string }> = []
  const answer = (status: number) => async (url: string | URL | Request, opts?: RequestInit) => {
    asked.push({ url: String(url), auth: new Headers(opts?.headers).get("authorization"), method: opts?.method ?? "GET" })
    return new Response("{}", { status })
  }
  const save = async (key: string) => { saved.push(key) }
  await connectGroq(" test-only-key\n", answer(200) as typeof fetch, save)
  expect(saved).toEqual(["test-only-key"])
  expect(asked).toEqual([{ url: `${BASE}/models`, auth: "Bearer test-only-key", method: "GET" }])
  expect(connectGroq("wrong", answer(401) as typeof fetch, save)).rejects.toThrow("Groq did not accept this key (HTTP 401)")
  expect(connectGroq("", answer(200) as typeof fetch, save)).rejects.toThrow("No key was given.")
  await Bun.sleep(1)
  expect(saved.length).toBe(1)
})

test("a conversation on Groq: the key with every request, and the model with the most room when none is named", async () => {
  const before = process.env.GROQ_API_KEY
  process.env.GROQ_API_KEY = "test-only-key"
  const calls: string[] = [], bodies: Array<{ tools?: unknown[]; messages: Array<{ role: string; content: string }> }> = []
  const respond = async (url: string | URL | Request, opts?: RequestInit) => {
    expect(new Headers(opts?.headers).get("authorization")).toBe("Bearer test-only-key")
    if (String(url) === `${BASE}/models`) return Response.json({ data: listed })
    expect(String(url)).toBe(`${BASE}/chat/completions`)
    calls.push(JSON.parse(opts?.body as string).model); bodies.push(JSON.parse(opts?.body as string))
    return new Response('data: {"choices":[{"delta":{"content":"391"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n')
  }
  const mock = spyOn(globalThis, "fetch").mockImplementation(Object.assign(respond, { preconnect: fetch.preconnect }))
  try {
    const provider = groqProvider(4)
    expect(await provider.availability()).toMatchObject({ auth: "ok" })
    const { lab } = await makeLab({}, [provider])
    try {
      await until(() => lab.models.has("groq"))
      for (const model of [undefined, "openai/gpt-oss-20b"]) {
        const s = lab.createSession({ target: { provider: "groq", model }, cwd: tempDir() })
        await lab.send(s.record.id, "Multiply 17 by 23")
        expect((await lab.waitForTurn(s.record.id)).reason).toBe("completed")
      }
      expect(calls).toEqual(["qwen/qwen3.8-27b", "openai/gpt-oss-20b"])
      // a conversation that only thinks is sent with no tools and told so, and nothing of the project goes with it
      expect(bodies[0]!.tools!.length).toBeGreaterThan(0)
      const thinker = lab.createSession({ target: { provider: "groq" }, cwd: tempDir(), permissionMode: "read-only", thinks: true })
      await lab.send(thinker.record.id, "What has not been looked at?")
      expect((await lab.waitForTurn(thinker.record.id)).reason).toBe("completed")
      expect(bodies[2]!.tools).toBeUndefined()
      expect(bodies[2]!.messages[0]).toEqual({ role: "system", content: "You are asked to think and to answer in words. You have no tools here: nothing can be run, read or searched, and nothing has to be. Be direct." })
      expect(bodies[2]!.messages.at(-1)!.content).toEqual(timed("What has not been looked at?"))
    } finally { await lab.shutdown() }
  } finally {
    mock.mockRestore()
    if (before === undefined) delete process.env.GROQ_API_KEY; else process.env.GROQ_API_KEY = before
  }
})
