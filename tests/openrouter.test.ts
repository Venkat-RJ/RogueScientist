import { expect, spyOn, test } from "bun:test"
import { createHash } from "node:crypto"
import { openRouterProvider } from "../src/providers/openrouter"
import { openRouterBrowserLogin } from "../src/providers/openrouter-auth"
import { makeLab, tempDir, until } from "./helpers"

test("browser sign-in uses a matching PKCE verifier and persists the exchanged key", async () => {
  let challenge = "", saved = ""
  await openRouterBrowserLogin(async link => {
    const auth = new URL(link)
    expect(auth.origin + auth.pathname).toBe("https://openrouter.ai/auth")
    challenge = auth.searchParams.get("code_challenge")!
    expect(auth.searchParams.get("code_challenge_method")).toBe("S256")
    const callback = new URL(auth.searchParams.get("callback_url")!)
    expect(callback.hostname).toBe("localhost")
    const unused = await fetch(new URL("/wrong", callback))
    expect(unused.status).toBe(404)
    callback.searchParams.set("code", "local-test-code")
    expect((await fetch(callback)).status).toBe(200)
  }, async (url, req) => {
    expect(url).toBe("https://openrouter.ai/api/v1/auth/keys")
    const body = JSON.parse(req.body as string)
    expect(body.code).toBe("local-test-code")
    expect(createHash("sha256").update(body.code_verifier).digest("base64url")).toBe(challenge)
    return Response.json({ key: "test-key" })
  }, async key => { saved = key })
  expect(saved).toBe("test-key")
})

test("free catalog, default chat model, explicit free model, and paid model refusal", async () => {
  const previous = process.env.OPENROUTER_API_KEY
  process.env.OPENROUTER_API_KEY = "test-only"
  const calls: string[] = []
  const respond = async (url: string | URL | Request, opts?: RequestInit) => {
    if (String(url) === "https://openrouter.ai/api/v1/models?supported_parameters=tools") {
      const row = { id: "example/math:free", pricing: { prompt: "0", completion: "0" }, supported_parameters: ["tools"] }
      return Response.json({ data: [row, { ...row, id: "paid/model" }, { ...row, id: "text:free", supported_parameters: [] }] })
    }
    expect(String(url)).toBe("https://openrouter.ai/api/v1/chat/completions")
    expect(new Headers(opts?.headers).get("authorization")).toBe("Bearer test-only")
    const body = JSON.parse(opts?.body as string)
    expect(body.tools.length).toBeGreaterThan(0)
    calls.push(body.model)
    return new Response('data: {"choices":[{"delta":{"content":"391"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n')
  }
  const mock = spyOn(globalThis, "fetch").mockImplementation(Object.assign(respond, { preconnect: fetch.preconnect }))
  try {
    const { lab } = await makeLab({}, [openRouterProvider(4)])
    try {
      await until(() => lab.models.has("openrouter"))
      expect(lab.models.get("openrouter")!.map(m => m.id)).toEqual(["openrouter/free", "example/math:free"])
      for (const model of [undefined, "example/math:free", "example/paid"]) {
        const s = lab.createSession({ target: { provider: "openrouter", model }, cwd: tempDir() })
        await lab.send(s.record.id, "Multiply 17 by 23")
        const end = await lab.waitForTurn(s.record.id)
        if (model === "example/paid") expect(end.reason).toBe("error")
        else {
          expect(end.reason).toBe("completed")
          expect(s.items.some(i => i.kind === "assistant" && i.text === "391")).toBe(true)
        }
      }
      expect(calls).toEqual(["openrouter/free", "example/math:free"])
    } finally { await lab.shutdown() }
  } finally {
    mock.mockRestore()
    if (previous === undefined) delete process.env.OPENROUTER_API_KEY
    else process.env.OPENROUTER_API_KEY = previous
  }
})
