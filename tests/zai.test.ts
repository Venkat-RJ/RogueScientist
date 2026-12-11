import { expect, spyOn, test } from "bun:test"
import { connectZai, zaiChatModels, zaiProvider } from "../src/providers/zai"
import { makeLab, tempDir, until } from "./helpers"

const GENERAL = "https://api.z.ai/api/paas/v4", CODING = "https://api.z.ai/api/coding/paas/v4"

test("of what Z.ai lists for a key, the GLM models that answer in text, and the newest fast one for a conversation that names none", () => {
  const models = zaiChatModels([{ id: "glm-5.4" }, { id: "glm-5.3-flash" }, { id: "glm-4.7-flash" }, { id: "glm-image-2" }, { id: "cogvideox-3" }, { id: "glm-asr-2" }, { id: "embedding-3" }, { id: 4 }])
  // the free ones first, also when Z.ai's list leaves them out, and the first of them is what a conversation gets
  expect(models.map(m => m.id)).toEqual(["glm-4.7-flash", "glm-4.5-flash", "glm-5.4", "glm-5.3-flash"])
  expect(models.filter(m => m.default).map(m => m.id)).toEqual(["glm-4.7-flash"])
  expect(models.filter(m => m.description).map(m => m.id)).toEqual(["glm-4.7-flash", "glm-4.5-flash"])
  expect(zaiChatModels([]).map(m => m.id)).toEqual(["glm-4.7-flash", "glm-4.5-flash"])
})

test("a pasted key is checked at the address of its kind with no generation, and kept with its kind only when Z.ai accepts it", async () => {
  const saved: Array<[string, string]> = [], asked: Array<{ url: string; auth: string | null; method: string }> = []
  const answer = (status: number) => async (url: string | URL | Request, opts?: RequestInit) => {
    asked.push({ url: String(url), auth: new Headers(opts?.headers).get("authorization"), method: opts?.method ?? "GET" })
    return new Response("{}", { status })
  }
  const save = async (key: string, plan: string) => { saved.push([key, plan]) }
  await connectZai(" test-only-key\n", "general", answer(200) as typeof fetch, save)
  await connectZai("plan-key", "coding", answer(200) as typeof fetch, save)
  expect(saved).toEqual([["test-only-key", "general"], ["plan-key", "coding"]])
  expect(asked).toEqual([{ url: `${GENERAL}/models`, auth: "Bearer test-only-key", method: "GET" }, { url: `${CODING}/models`, auth: "Bearer plan-key", method: "GET" }])
  expect(connectZai("wrong", "general", answer(401) as typeof fetch, save)).rejects.toThrow("Z.ai did not accept this key (HTTP 401)")
  expect(connectZai("", "general", answer(200) as typeof fetch, save)).rejects.toThrow("No key was given.")
  await Bun.sleep(1)
  expect(saved.length).toBe(2)
})

test("a conversation on Z.ai goes to the address the key is for, with the key, on the default model when none is named", async () => {
  const before = { key: process.env.ZAI_API_KEY, plan: process.env.ZAI_CODING_PLAN }
  const calls: Array<[string, string]> = []
  const respond = async (url: string | URL | Request, opts?: RequestInit) => {
    expect(new Headers(opts?.headers).get("authorization")).toBe("Bearer test-only-key")
    if (String(url).endsWith("/models")) return Response.json({ data: [{ id: "glm-5.4" }, { id: "glm-5.3-flash" }, { id: "glm-image-2" }] })
    calls.push([String(url), JSON.parse(opts?.body as string).model])
    return new Response('data: {"choices":[{"delta":{"content":"391"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n')
  }
  const mock = spyOn(globalThis, "fetch").mockImplementation(Object.assign(respond, { preconnect: fetch.preconnect }))
  try {
    for (const coding of [false, true]) {
      process.env.ZAI_API_KEY = "test-only-key"
      if (coding) process.env.ZAI_CODING_PLAN = "1"; else delete process.env.ZAI_CODING_PLAN
      const provider = zaiProvider(4)
      expect(await provider.availability()).toMatchObject({ auth: "ok" })
      const { lab } = await makeLab({}, [provider])
      try {
        await until(() => lab.models.has("zai"))
        expect(lab.models.get("zai")!.map(m => m.id)).toEqual(["glm-4.7-flash", "glm-4.5-flash", "glm-5.4", "glm-5.3-flash"])
        const s = lab.createSession({ target: { provider: "zai", model: coding ? "glm-5.4" : undefined }, cwd: tempDir() })
        await lab.send(s.record.id, "Multiply 17 by 23")
        expect((await lab.waitForTurn(s.record.id)).reason).toBe("completed")
      } finally { await lab.shutdown() }
    }
    expect(calls).toEqual([[`${GENERAL}/chat/completions`, "glm-4.7-flash"], [`${CODING}/chat/completions`, "glm-5.4"]])
  } finally {
    mock.mockRestore()
    if (before.key === undefined) delete process.env.ZAI_API_KEY; else process.env.ZAI_API_KEY = before.key
    if (before.plan === undefined) delete process.env.ZAI_CODING_PLAN; else process.env.ZAI_CODING_PLAN = before.plan
  }
})
