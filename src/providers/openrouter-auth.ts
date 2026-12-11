import { createHash, randomBytes } from "node:crypto"
import { openSignInUrl } from "../ui/terminal-links"

const credential = { service: "RogueScientist.OpenRouter", name: "api-key" }

export async function openRouterKey() {
  return process.env.OPENROUTER_API_KEY?.trim() || await Bun.secrets.get(credential).catch(() => null)
}

let pending: Promise<void> | undefined

export function connectOpenRouter() {
  return pending ??= openRouterBrowserLogin(openSignInUrl, fetch, key => Bun.secrets.set({ ...credential, value: key })).finally(() => { pending = undefined })
}

export async function openRouterBrowserLogin(
  openBrowser: (url: string) => Promise<void>,
  exchange: (url: string, request: RequestInit) => Promise<Response>,
  saveKey: (key: string) => Promise<void>,
) {
  const verifier = randomBytes(32).toString("base64url")
  const challenge = createHash("sha256").update(verifier).digest("base64url")
  const path = "/callback/" + randomBytes(16).toString("hex")
  const callback = Promise.withResolvers<string>()
  let accepted = false
  const server = Bun.serve({
    hostname: "127.0.0.1", port: 0,
    fetch(req) {
      const url = new URL(req.url)
      if (req.method !== "GET" || url.pathname !== path || accepted) return new Response("Unknown callback", { status: 404 })
      const code = url.searchParams.get("code")
      accepted = true
      if (code) callback.resolve(code)
      else callback.reject(new Error("OpenRouter sign-in was declined or returned no code."))
      return new Response("Return to Rogue Scientist to see the sign-in result.", { headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } })
    },
  })
  const url = new URL("https://openrouter.ai/auth")
  url.search = new URLSearchParams({ callback_url: `http://localhost:${server.port}${path}`, code_challenge: challenge, code_challenge_method: "S256", key_label: "Rogue Scientist" }).toString()
  const timer = setTimeout(() => callback.reject(new Error("OpenRouter sign-in expired. Choose OpenRouter to try again.")), 600_000)
  try {
    const [code] = await Promise.all([callback.promise, openBrowser(url.href)])
    const res = await exchange("https://openrouter.ai/api/v1/auth/keys", {
      method: "POST", headers: { "Content-Type": "application/json" }, redirect: "error", signal: AbortSignal.timeout(20_000),
      body: JSON.stringify({ code, code_verifier: verifier, code_challenge_method: "S256" }),
    })
    if (!res.ok) throw new Error(`OpenRouter could not finish sign-in (HTTP ${res.status}). Start sign-in again.`)
    const { key } = await res.json() as { key?: string }
    if (!key) throw new Error("OpenRouter returned no API key.")
    await saveKey(key)
  } finally {
    clearTimeout(timer)
    await server.stop()
  }
}
