import { expect, spyOn, test } from "bun:test"
import { writeFileSync } from "node:fs"
import { join } from "node:path"
import { connectHuggingFace, huggingFaceChatModels, huggingFaceKeyFrom, huggingFaceProvider } from "../src/providers/huggingface"
import { DEFAULT_CONFIG } from "../src/config/schema"
import { makeLab, tempDir, until } from "./helpers"

const BASE = "https://router.huggingface.co/v1"
const text = { input_modalities: ["text"], output_modalities: ["text"] }
const listed = [
  { id: "small/flash", created: 30, architecture: text, providers: [{ status: "live", pricing: { input: 0.05, output: 0.2 } }, { status: "live", pricing: { input: 0.04, output: 0.3 } }] },
  { id: "large/pro", created: 10, architecture: text, providers: [{ status: "live", pricing: { input: 0.24, output: 7 } }, { status: "live", pricing: { input: 0.3, output: 9 } }, { status: "staging", pricing: { input: 0.01, output: 0.01 } }] },
  { id: "large/newer", created: 20, architecture: text, providers: [{ status: "live", pricing: { input: 1.25, output: 7 } }] },
  { id: "gone/model", created: 40, architecture: text, providers: [{ status: "offline", pricing: { input: 1, output: 99 } }] },
  { id: "draws/pictures", created: 50, architecture: { input_modalities: ["text"], output_modalities: ["image"] }, providers: [{ status: "live", pricing: { input: 1, output: 99 } }] },
  { id: "no/price", created: 5, providers: [{ status: "live" }] }, { id: 3 }, { id: "none/served", providers: null },
]

test("of what Hugging Face lists, the models that a provider serves now and that answer in text, each with its price", () => {
  const models = huggingFaceChatModels(listed)
  expect(models.map(m => m.id)).toEqual(["large/newer", "large/pro", "no/price", "small/flash"])
  // what a million tokens cost at the cheapest provider that serves the model now: the person pays for them
  expect(models.find(m => m.id === "small/flash")!.description).toBe("2 providers; a million tokens from $0.04 read and $0.2 written")
  expect(models.find(m => m.id === "large/pro")!.description).toBe("2 providers; a million tokens from $0.24 read and $7 written")
  expect(models.find(m => m.id === "no/price")!.description).toBe("1 provider")
  // the one a conversation gets when it names none: of the maker whose model costs most to write, its newest large one
  expect(models.filter(m => m.default).map(m => m.id)).toEqual(["large/newer"])
  expect(huggingFaceChatModels(listed.filter(m => m.id !== "large/newer")).filter(m => m.default).map(m => m.id)).toEqual(["large/pro"])
  // an older model of a maker that costs more than the one that replaced it does not stand for that maker
  const older = { id: "large/last-spring", created: 1, architecture: text, providers: [{ status: "live", pricing: { input: 0.15, output: 7.5 } }] }
  expect(huggingFaceChatModels([...listed, older]).filter(m => m.default).map(m => m.id)).toEqual(["large/newer"])
  // nor does a newer small one of the same maker
  const light = { id: "large/mini", created: 99, architecture: text, providers: [{ status: "live", pricing: { input: 0.01, output: 0.3 } }] }
  expect(huggingFaceChatModels([...listed, light]).filter(m => m.default).map(m => m.id)).toEqual(["large/newer"])
  // two are asked for a view from outside, of two makers
  expect(models.filter(m => m.thinks).map(m => m.id)).toEqual(["large/newer", "small/flash"])
  expect(huggingFaceChatModels(listed.filter(m => m.id !== "small/flash")).filter(m => m.thinks).map(m => m.id)).toEqual(["large/newer", "no/price"])
  expect(huggingFaceChatModels([])).toEqual([])
})

test("a pasted token is checked by asking Hugging Face whose it is, and kept only when it is accepted", async () => {
  const saved: string[] = [], asked: Array<{ url: string; auth: string | null }> = []
  const answer = (status: number) => async (url: string | URL | Request, opts?: RequestInit) => {
    asked.push({ url: String(url), auth: new Headers(opts?.headers).get("authorization") })
    return new Response("{}", { status })
  }
  const save = async (key: string) => { saved.push(key) }
  await connectHuggingFace(" test-only-token\n", answer(200) as typeof fetch, save)
  expect(saved).toEqual(["test-only-token"])
  expect(asked).toEqual([{ url: "https://huggingface.co/api/whoami-v2", auth: "Bearer test-only-token" }])
  expect(connectHuggingFace("wrong", answer(401) as typeof fetch, save)).rejects.toThrow("Hugging Face did not accept this token (HTTP 401)")
  expect(connectHuggingFace("", answer(200) as typeof fetch, save)).rejects.toThrow("No token was given.")
  expect(connectHuggingFace("two words", answer(200) as typeof fetch, save)).rejects.toThrow("A token has no spaces in it.")
  await Bun.sleep(1)
  expect(saved.length).toBe(1)
})

// The person, 2026-12-09, asked to paste a token of its own for this, wanted the same token used
test("with no token given, the sign-in that Hugging Face's own command keeps is used", async () => {
  const before = { token: process.env.HF_TOKEN, path: process.env.HF_TOKEN_PATH }
  delete process.env.HF_TOKEN
  try {
    // a test reads no sign-in of the person who runs it
    delete process.env.HF_TOKEN_PATH
    if (!(await Bun.secrets.get({ service: "RogueScientist.HuggingFace", name: "inference-token" }).catch(() => null))) {
      expect(await huggingFaceKeyFrom()).toBeNull()
      expect(await huggingFaceProvider(4).availability()).toMatchObject({ auth: "missing" })
      const file = join(tempDir(), "token")
      writeFileSync(file, "test-only-sign-in\n")
      process.env.HF_TOKEN_PATH = file
      expect(await huggingFaceKeyFrom()).toEqual({ key: "test-only-sign-in", from: "sign-in" })
      expect(await huggingFaceProvider(4).availability()).toMatchObject({ auth: "ok", detail: "Signed in with Hugging Face's own command. Each request is paid from the credit on your Hugging Face account." })
      // a file that holds something else than one token is not taken for one
      writeFileSync(file, "two words\n")
      expect(await huggingFaceKeyFrom()).toBeNull()
      writeFileSync(file, "test-only-sign-in\n")
    }
    // a token in HF_TOKEN goes first
    process.env.HF_TOKEN = "test-only-token"
    expect(await huggingFaceKeyFrom()).toEqual({ key: "test-only-token", from: "HF_TOKEN" })
  } finally {
    for (const [k, v] of [["HF_TOKEN", before.token], ["HF_TOKEN_PATH", before.path]] as const) { if (v === undefined) delete process.env[k]; else process.env[k] = v }
  }
})

// The person, 2026-12-09, of their credit on Hugging Face: a model from Hugging Face was to be used too, for thinking
test("Hugging Face is kept for thinking: asked with the token and no tools, on the model that costs most to write when none is named", async () => {
  expect(DEFAULT_CONFIG.thinks_only).toContain("huggingface")
  const before = process.env.HF_TOKEN
  process.env.HF_TOKEN = "test-only-token"
  const bodies: Array<{ model: string; tools?: unknown[]; messages: Array<{ role: string; content: string }> }> = []
  const respond = async (url: string | URL | Request, opts?: RequestInit) => {
    // the list is public and is asked for without the token
    if (String(url) === `${BASE}/models`) { expect(new Headers(opts?.headers).get("authorization")).toBeNull(); return Response.json({ data: listed }) }
    expect(String(url)).toBe(`${BASE}/chat/completions`)
    expect(new Headers(opts?.headers).get("authorization")).toBe("Bearer test-only-token")
    bodies.push(JSON.parse(opts?.body as string))
    return new Response('data: {"choices":[{"delta":{"content":"Look at the corners."},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n')
  }
  const mock = spyOn(globalThis, "fetch").mockImplementation(Object.assign(respond, { preconnect: fetch.preconnect }))
  try {
    const provider = huggingFaceProvider(4)
    expect(await provider.availability()).toMatchObject({ auth: "ok" })
    const { lab } = await makeLab({}, [provider])
    try {
      await until(() => lab.models.has("huggingface"))
      expect(lab.thinksOnly("huggingface")).toBe(true); expect(lab.pathChoices().map(p => p.id)).toEqual([])
      for (const model of [undefined, "small/flash"]) {
        const s = lab.createSession({ target: { provider: "huggingface", model }, cwd: tempDir(), permissionMode: "read-only", thinks: true })
        await lab.send(s.record.id, "What has not been looked at?")
        expect((await lab.waitForTurn(s.record.id)).reason).toBe("completed")
      }
      expect(bodies.map(b => b.model)).toEqual(["large/newer", "small/flash"])
      for (const b of bodies) { expect(b.tools).toBeUndefined(); expect(b.messages[0]!.content).toStartWith("You are asked to think and to answer in words.") }
    } finally { await lab.shutdown() }
  } finally {
    mock.mockRestore()
    if (before === undefined) delete process.env.HF_TOKEN; else process.env.HF_TOKEN = before
  }
})
