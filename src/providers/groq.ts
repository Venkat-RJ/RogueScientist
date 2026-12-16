import type { ModelInfo, Provider } from "../core/types"
import type { EndpointConfig } from "../config/schema"
import { endpointProvider } from "./openai"

/**
 * Models that Groq hosts on its own fast machines (open models of several makers), reached directly with the
 * person's Groq key. Groq counts their use for the organization of the key, with limits by the minute and by the
 * day for each model, in requests and in tokens; a free organization has small ones.
 *
 * Groq hands no key back through the browser: the person makes one in its console and gives it to Rogue Scientist once
 * (roguescientist groq login), which keeps it in the credential store of the operating system and never in a file.
 * GROQ_API_KEY in the environment is used before the stored one.
 */
const endpoint: EndpointConfig = { name: "Groq", base_url: "https://api.groq.com/openai/v1", category: "hosted" }
export const GROQ_KEYS_URL = "https://console.groq.com/keys"
const credential = { service: "RogueScientist.Groq", name: "api-key" }

export async function groqKey(): Promise<string | null> {
  return process.env.GROQ_API_KEY?.trim() || await Bun.secrets.get(credential).catch(() => null)
}
/** Forget the stored key. A key in GROQ_API_KEY is the person's own to unset. */
export const forgetGroqKey = () => Bun.secrets.delete(credential).catch(() => false)

/** Listed by Groq and not something to talk to in words: what hears or speaks, guards, or serves another interface. */
const NOT_CHAT = /whisper|tts|speech|voice|audio|guard|safeguard|embed|rerank|orpheus|playai|compound/i

type Listed = { id?: unknown; active?: unknown; context_window?: unknown }

/**
 * The models an agent can be, of what Groq lists for the key: every one that is in use ("active" is not false) and
 * is not plainly something else by its name. Groq does not say which of them a conversation should get, so it is
 * the one Groq lists with the most room to read (context_window), since a request of Rogue Scientist carries its tools and
 * the record with it; among equals, the first by name.
 */
export function groqChatModels(data: Listed[]): ModelInfo[] {
  const room = new Map<string, number>()
  for (const m of data) {
    const id = typeof m.id === "string" ? m.id.trim() : ""
    if (!id || m.active === false || NOT_CHAT.test(id)) continue
    room.set(id, Math.max(room.get(id) ?? 0, typeof m.context_window === "number" ? m.context_window : 0))
  }
  const ids = [...room.keys()].sort()
  const first = [...ids].sort((a, b) => room.get(b)! - room.get(a)!)[0]
  return ids.map(id => ({ id, label: id, ...(id === first ? { default: true } : {}) }))
}

export async function groqModels(ask: typeof fetch = fetch): Promise<ModelInfo[]> {
  const key = await groqKey()
  if (!key) throw new Error("Give Rogue Scientist your Groq key first: run roguescientist groq login in a terminal, or set GROQ_API_KEY.")
  const res = await ask(endpoint.base_url + "/models", { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(8000) })
  if (res.status === 401 || res.status === 403) throw new Error(`Groq did not accept the key (HTTP ${res.status}). Run roguescientist groq login again.`)
  if (!res.ok) throw new Error(`Groq's list of models returned HTTP ${res.status}`)
  const { data } = await res.json() as { data?: Listed[] }
  return groqChatModels(Array.isArray(data) ? data : [])
}

/**
 * Take a key the person pasted and keep it. The list of models is asked with it first, which Groq refuses to a key
 * it does not accept and which uses none of the key's allowance: a wrong key is said at once and nothing is saved.
 */
export async function connectGroq(pasted: string, ask: typeof fetch = fetch, save: (key: string) => Promise<void> = key => Bun.secrets.set({ ...credential, value: key })): Promise<void> {
  const key = pasted.trim()
  if (!key) throw new Error("No key was given.")
  if (/\s/.test(key)) throw new Error("A key has no spaces in it. Copy the key alone.")
  let res: Response
  try { res = await ask(endpoint.base_url + "/models", { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(20_000) }) }
  catch (err) { throw new Error(`Could not reach Groq to check the key: ${(err as Error).message}`) }
  await res.body?.cancel().catch(() => {})
  if (res.status === 401 || res.status === 403) throw new Error(`Groq did not accept this key (HTTP ${res.status}). Make a new one at ${GROQ_KEYS_URL}. Nothing was saved.`)
  if (!res.ok) throw new Error(`Groq could not verify this key (HTTP ${res.status}). Try again later. Nothing was saved.`)
  await save(key)
}

export function groqProvider(maxRounds: number): Provider {
  let listed: ModelInfo[] | undefined
  const listModels = async () => { try { listed = await groqModels() } catch { /* keep what was listed */ } return listed ?? [] }
  const base = endpointProvider("groq", endpoint, maxRounds, async () => {
    const key = await groqKey()
    if (!key) throw new Error("Give Rogue Scientist your Groq key first: run roguescientist groq login in a terminal, or set GROQ_API_KEY.")
    return { "Content-Type": "application/json", Authorization: `Bearer ${key}` }
  }, listModels)
  return {
    ...base, description: "Open models hosted by Groq, with your Groq key",
    note: "open models of several makers that Groq hosts and answers fast: each model it lists is a choice of its own. Groq counts requests and tokens by the minute and by the day for each model, for the organization of the key, and says with a refusal how long to wait",
    async availability() {
      return await groqKey() ? { installed: true, auth: "ok", detail: "Key saved. Groq counts the use for your organization." }
        : { installed: true, auth: "missing", blocked: "Run roguescientist groq login in a terminal", detail: "You can also set GROQ_API_KEY" }
    },
    // the last list that came is kept for when Groq does not answer; with no key there is no list to ask for
    listModels,
    open: opts => base.open({ ...opts, model: opts.model || listed?.find(m => m.default)?.id || listed?.[0]?.id }),
  }
}
