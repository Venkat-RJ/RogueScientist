import { expect, spyOn, test } from "bun:test"
import { connectNvidia, nvidiaChatModels, nvidiaProvider, NVIDIA_DEFAULT } from "../src/providers/nvidia"
import { makeLab, tempDir, until } from "./helpers"

const BASE = "https://integrate.api.nvidia.com/v1"
const catalog = [
  { id: "nvidia/nemotron-3.5-embed-8b" }, { id: "nvidia/llama-3.1-nemotron-safety-guard-8b-v3" }, { id: "nvidia/nvclip" },
  { id: "google/gemma-3-12b-it" }, { id: NVIDIA_DEFAULT }, { id: "moonshotai/kimi-k3.1-pro", supports_tools: true, context_window: 1048576 },
  { id: "perplexity-ai/pplx-decider-v1.3", supported_endpoints: ["/v1/decisions"] }, { id: "maker/talker", supports_tools: false },
]

test("of NVIDIA's catalog, the models an agent can be: no embedder, guard or classifier, and none that says it takes no tools", () => {
  const models = nvidiaChatModels(catalog)
  expect(models.map(m => m.id)).toEqual(["google/gemma-3-12b-it", NVIDIA_DEFAULT, "moonshotai/kimi-k3.1-pro"])
  expect(models.find(m => m.default)?.id).toBe(NVIDIA_DEFAULT)
  // without the usual default in the catalog, the first is the one a conversation gets
  expect(nvidiaChatModels([{ id: "z-ai/glm-5.3-flash" }, { id: "google/gemma-3-4b-it" }]).find(m => m.default)?.id).toBe("z-ai/glm-5.3-flash")
})

test("a pasted key is checked with one request and kept only when NVIDIA accepts it", async () => {
  const saved: string[] = [], asked: Array<{ url: string; auth: string | null; body: Record<string, unknown> }> = []
  const answer = (status: number) => async (url: string | URL | Request, opts?: RequestInit) => {
    asked.push({ url: String(url), auth: new Headers(opts?.headers).get("authorization"), body: JSON.parse(opts?.body as string) })
    return new Response("{}", { status })
  }
  const save = async (key: string) => { saved.push(key) }
  await connectNvidia("  nvapi-test-only\n", answer(200) as typeof fetch, save)
  expect(saved).toEqual(["nvapi-test-only"])
  expect(asked[0]).toMatchObject({ url: `${BASE}/chat/completions`, auth: "Bearer nvapi-test-only", body: { model: NVIDIA_DEFAULT, max_tokens: 1 } })
  // too many requests is an answer to a key it accepts
  await connectNvidia("nvapi-busy", answer(429) as typeof fetch, save)
  expect(saved).toEqual(["nvapi-test-only", "nvapi-busy"])
  expect(connectNvidia("nvapi-wrong", answer(401) as typeof fetch, save)).rejects.toThrow("NVIDIA did not accept this key (HTTP 401)")
  expect(connectNvidia("   ", answer(200) as typeof fetch, save)).rejects.toThrow("No key was given.")
  expect(connectNvidia("two words", answer(200) as typeof fetch, save)).rejects.toThrow("A key has no spaces in it")
  await Bun.sleep(1)
  expect(saved.length).toBe(2); expect(asked.length).toBe(3)
})

test("a conversation on NVIDIA: the catalog asked without the key, the request sent with it, the default model when none is named", async () => {
  const previous = process.env.NVIDIA_API_KEY
  process.env.NVIDIA_API_KEY = "nvapi-test-only"
  const calls: string[] = []
  const respond = async (url: string | URL | Request, opts?: RequestInit) => {
    if (String(url) === `${BASE}/models`) {
      expect(new Headers(opts?.headers).get("authorization")).toBeNull()
      return Response.json({ data: catalog })
    }
    expect(String(url)).toBe(`${BASE}/chat/completions`)
    expect(new Headers(opts?.headers).get("authorization")).toBe("Bearer nvapi-test-only")
    const body = JSON.parse(opts?.body as string)
    expect(body.tools.length).toBeGreaterThan(0)
    calls.push(body.model)
    return new Response('data: {"choices":[{"delta":{"content":"391"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n')
  }
  const mock = spyOn(globalThis, "fetch").mockImplementation(Object.assign(respond, { preconnect: fetch.preconnect }))
  try {
    const provider = nvidiaProvider(4)
    expect(await provider.availability()).toMatchObject({ auth: "ok" })
    expect(provider.login).toBeUndefined()
    const { lab } = await makeLab({}, [provider])
    try {
      await until(() => lab.models.has("nvidia"))
      expect(lab.models.get("nvidia")!.map(m => m.id)).toEqual(["google/gemma-3-12b-it", NVIDIA_DEFAULT, "moonshotai/kimi-k3.1-pro"])
      for (const model of [undefined, "moonshotai/kimi-k3.1-pro"]) {
        const s = lab.createSession({ target: { provider: "nvidia", model }, cwd: tempDir() })
        await lab.send(s.record.id, "Multiply 17 by 23")
        expect((await lab.waitForTurn(s.record.id)).reason).toBe("completed")
        expect(s.items.some(i => i.kind === "assistant" && i.text === "391")).toBe(true)
      }
      expect(calls).toEqual([NVIDIA_DEFAULT, "moonshotai/kimi-k3.1-pro"])
    } finally { await lab.shutdown() }
  } finally {
    mock.mockRestore()
    if (previous === undefined) delete process.env.NVIDIA_API_KEY; else process.env.NVIDIA_API_KEY = previous
  }
})
