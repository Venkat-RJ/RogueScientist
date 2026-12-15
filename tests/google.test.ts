import { expect, spyOn, test } from "bun:test"
import { writeFileSync } from "node:fs"
import { join } from "node:path"
import { connectGoogle, geminiChatModels, googleProvider } from "../src/providers/google"
import { agentMark } from "../src/ui/kit/marks"
import { makeLab, tempDir, until } from "./helpers"

const BASE = "https://generativelanguage.googleapis.com/v1beta/openai"
const listed = [{ id: "models/gemini-3.8-flash" }, { id: "models/gemini-4-hydrogen" }, { id: "models/gemini-3.8-flash-lite" }, { id: "models/gemini-embedding-2" },
  { id: "models/gemini-2.5-flash-image" }, { id: "models/gemini-omni-1.2-flash" }, { id: "models/gemini-2.5-flash" }, { id: "models/gemini-4-flash-preview" }, { id: "models/veo-3.1" }, { id: "models/gemini-nano-banana-2.1" }, { id: "models/gemini-3.5-transcribe" }, { id: 7 }]

test("of what Google lists for a key, the Gemini models that answer in text, and the newest fast one for a conversation that names none", () => {
  const models = geminiChatModels(listed)
  expect(models.map(m => m.id)).toEqual(["gemini-3.8-flash", "gemini-4-hydrogen", "gemini-3.8-flash-lite", "gemini-2.5-flash", "gemini-4-flash-preview"])
  expect(models.filter(m => m.default).map(m => m.id)).toEqual(["gemini-4-flash-preview"])
  // of two of one number, the one that is not a preview
  expect(geminiChatModels([{ id: "gemini-4-flash-preview" }, { id: "gemini-4-flash" }]).find(m => m.default)?.id).toBe("gemini-4-flash")
  expect(geminiChatModels([{ id: "gemini-4-hydrogen" }]).find(m => m.default)?.id).toBe("gemini-4-hydrogen")
  expect(geminiChatModels([])).toEqual([])
})

test("the key is told apart from Antigravity in a list, with the same maker's mark", () => {
  expect(agentMark("Gemini API")).toMatchObject({ short: "Gemini API", glyph: "◆" })
  expect(agentMark("Antigravity").short).toBe("Gemini")
  // by its id, as the commands have it, a service is named as by its name: the Gemini API is not Antigravity's Gemini
  expect(agentMark("google")).toEqual(agentMark("Gemini API")); expect(agentMark("antigravity").short).toBe("Gemini")
  for (const [id, name] of [["openrouter", "OpenRouter"], ["zai", "Z.ai"], ["groq", "Groq"]] as const) { expect(agentMark(id).short).toBe(name); expect(agentMark(id)).toEqual(agentMark(name)) }
})

test("a pasted key is checked by asking for the list of models, and kept only when Google accepts it", async () => {
  const saved: string[] = [], asked: Array<{ url: string; auth: string | null; method: string }> = []
  const answer = (status: number) => async (url: string | URL | Request, opts?: RequestInit) => {
    asked.push({ url: String(url), auth: new Headers(opts?.headers).get("authorization"), method: opts?.method ?? "GET" })
    return new Response("{}", { status })
  }
  const save = async (key: string) => { saved.push(key) }
  await connectGoogle(" test-only-key\n", answer(200) as typeof fetch, save)
  expect(saved).toEqual(["test-only-key"])
  // nothing is generated to check a key: it costs none of the key's allowance
  expect(asked).toEqual([{ url: `${BASE}/models`, auth: "Bearer test-only-key", method: "GET" }])
  for (const status of [400, 401, 403]) expect(connectGoogle("wrong", answer(status) as typeof fetch, save)).rejects.toThrow(`Google did not accept this key (HTTP ${status})`)
  expect(connectGoogle("", answer(200) as typeof fetch, save)).rejects.toThrow("No key was given.")
  await Bun.sleep(1)
  expect(saved.length).toBe(1)
})

test("a conversation on the Gemini API: the default model, the key with every request, and what came beside a tool call sent back with it", async () => {
  const before = { a: process.env.GEMINI_API_KEY, b: process.env.GOOGLE_API_KEY }
  process.env.GEMINI_API_KEY = "test-only-key"; delete process.env.GOOGLE_API_KEY
  const dir = tempDir()
  writeFileSync(join(dir, "note.txt"), "amber lighthouse\n")
  const bodies: Array<{ model: string; messages: Array<{ role: string; tool_calls?: Array<Record<string, unknown>> }> }> = []
  const sse = (...chunks: unknown[]) => new Response(chunks.map(c => `data: ${JSON.stringify(c)}\n\n`).join("") + "data: [DONE]\n\n")
  const respond = async (url: string | URL | Request, opts?: RequestInit) => {
    expect(new Headers(opts?.headers).get("authorization")).toBe("Bearer test-only-key")
    if (String(url) === `${BASE}/models`) return Response.json({ data: listed })
    expect(String(url)).toBe(`${BASE}/chat/completions`)
    const body = JSON.parse(opts?.body as string)
    bodies.push(body)
    if (bodies.length === 1) return sse({ choices: [{ delta: { tool_calls: [{ index: 0, id: "call-1", type: "function", function: { name: "read_file", arguments: JSON.stringify({ path: "note.txt" }) }, extra_content: { google: { thought_signature: "sig-abc" } } }] }, finish_reason: "tool_calls" }] })
    return sse({ choices: [{ delta: { content: "amber lighthouse" }, finish_reason: "stop" }] })
  }
  const mock = spyOn(globalThis, "fetch").mockImplementation(Object.assign(respond, { preconnect: fetch.preconnect }))
  try {
    const provider = googleProvider(4)
    expect(await provider.availability()).toMatchObject({ auth: "ok" })
    const { lab } = await makeLab({}, [provider])
    try {
      await until(() => lab.models.has("google"))
      const s = lab.createSession({ target: { provider: "google" }, cwd: dir, permissionMode: "read-only" })
      await lab.send(s.record.id, "What does note.txt say?")
      expect((await lab.waitForTurn(s.record.id)).reason).toBe("completed")
      expect(bodies.map(b => b.model)).toEqual(["gemini-4-flash-preview", "gemini-4-flash-preview"])
      const call = bodies[1]!.messages.find(m => m.role === "assistant" && m.tool_calls)!.tool_calls![0]!
      expect(call).toMatchObject({ id: "call-1", extra_content: { google: { thought_signature: "sig-abc" } } })
      expect(s.items.some(i => i.kind === "assistant" && i.text === "amber lighthouse")).toBe(true)
    } finally { await lab.shutdown() }
  } finally {
    mock.mockRestore()
    if (before.a === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = before.a
    if (before.b !== undefined) process.env.GOOGLE_API_KEY = before.b
  }
})
