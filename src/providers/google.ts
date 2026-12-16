import type { ModelInfo, Provider } from "../core/types"
import type { EndpointConfig } from "../config/schema"
import { endpointProvider } from "./openai"

/**
 * Google's Gemini models reached directly with a key from Google AI Studio, through the chat endpoint Google keeps
 * for clients of this protocol. It is another way to the same maker's models than Antigravity: that one is the
 * person's subscription through Google's own program, this one is a key, counted by Google for the project the key
 * belongs to, with limits by the minute and by the day for each model.
 *
 * Google hands no key back through the browser: the person makes one in AI Studio and gives it to Rogue Scientist once
 * (roguescientist google login), which keeps it in the credential store of the operating system and never in a file.
 * GEMINI_API_KEY or GOOGLE_API_KEY in the environment is used before the stored one.
 */
const endpoint: EndpointConfig = { name: "Gemini API", base_url: "https://generativelanguage.googleapis.com/v1beta/openai", category: "hosted" }
export const GOOGLE_KEYS_URL = "https://aistudio.google.com/apikey"
const credential = { service: "RogueScientist.Google", name: "api-key" }

export async function googleKey(): Promise<string | null> {
  return process.env.GEMINI_API_KEY?.trim() || process.env.GOOGLE_API_KEY?.trim() || await Bun.secrets.get(credential).catch(() => null)
}
/** The name of the variable a key in the environment is in, when there is one. */
export const googleKeyEnv = () => (process.env.GEMINI_API_KEY?.trim() ? "GEMINI_API_KEY" : process.env.GOOGLE_API_KEY?.trim() ? "GOOGLE_API_KEY" : undefined)
/** Forget the stored key. A key in the environment is the person's own to unset. */
export const forgetGoogleKey = () => Bun.secrets.delete(credential).catch(() => false)

/** Listed with the Gemini models and not something to talk to in words: what makes pictures, sound or video, embeds, or serves another interface. */
const NOT_CHAT = /embedding|image|imagen|banana|veo|tts|audio|transcribe|live|omni|robotics|computer-use|decision|genie|aqa\b/i

/**
 * The models an agent can be, of what Google lists for the key: the Gemini models that answer in text. Google
 * names them "models/NAME" in places and "NAME" in others; here it is the name alone. The one a conversation gets
 * when none is named is the newest of the fast ones ("flash", not "lite"), which is what a free key allows most of.
 */
export function geminiChatModels(data: Array<{ id?: unknown }>): ModelInfo[] {
  const ids = [...new Set(data.map(m => (typeof m.id === "string" ? m.id.replace(/^models\//, "") : "")).filter(id => /^gemini-/.test(id) && !NOT_CHAT.test(id)))]
  const first = ids.filter(id => /flash/.test(id) && !/lite/.test(id)).sort(newestFirst)[0] ?? ids[0]
  return ids.map(id => ({ id, label: id, ...(id === first ? { default: true } : {}) }))
}
/** By the number in the name, highest first, and a name with no "preview" in it before one with. */
function newestFirst(a: string, b: string): number {
  const n = (id: string) => Number(/^gemini-(\d+(?:\.\d+)?)/.exec(id)?.[1] ?? 0)
  return n(b) - n(a) || Number(/preview|exp/.test(a)) - Number(/preview|exp/.test(b)) || a.length - b.length
}

export async function googleModels(ask: typeof fetch = fetch): Promise<ModelInfo[]> {
  const key = await googleKey()
  if (!key) throw new Error("Give Rogue Scientist your Google AI Studio key first: run roguescientist google login in a terminal, or set GEMINI_API_KEY.")
  const res = await ask(endpoint.base_url + "/models", { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(8000) })
  if (!res.ok) throw new Error(`Google's list of models returned HTTP ${res.status}`)
  const { data } = await res.json() as { data?: Array<{ id?: unknown }> }
  return geminiChatModels(data ?? [])
}

/**
 * Take a key the person pasted and keep it. The list of models is asked with it first, which Google answers only to
 * a key it accepts and which uses none of the key's allowance: a wrong key is said at once and nothing is saved.
 */
export async function connectGoogle(pasted: string, ask: typeof fetch = fetch, save: (key: string) => Promise<void> = key => Bun.secrets.set({ ...credential, value: key })): Promise<void> {
  const key = pasted.trim()
  if (!key) throw new Error("No key was given.")
  if (/\s/.test(key)) throw new Error("A key has no spaces in it. Copy the key alone.")
  let res: Response
  try { res = await ask(endpoint.base_url + "/models", { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(20_000) }) }
  catch (err) { throw new Error(`Could not reach Google to check the key: ${(err as Error).message}`) }
  await res.body?.cancel().catch(() => {})
  if (res.status === 400 || res.status === 401 || res.status === 403) throw new Error(`Google did not accept this key (HTTP ${res.status}). Make a new one at ${GOOGLE_KEYS_URL}. Nothing was saved.`)
  if (!res.ok) throw new Error(`Google could not verify this key (HTTP ${res.status}). Try again later. Nothing was saved.`)
  await save(key)
}

export function googleProvider(maxRounds: number): Provider {
  let listed: ModelInfo[] | undefined
  const listModels = async () => { try { listed = await googleModels() } catch { /* keep what was listed */ } return listed ?? [] }
  const base = endpointProvider("google", endpoint, maxRounds, async () => {
    const key = await googleKey()
    if (!key) throw new Error("Give Rogue Scientist your Google AI Studio key first: run roguescientist google login in a terminal, or set GEMINI_API_KEY.")
    return { "Content-Type": "application/json", Authorization: `Bearer ${key}` }
  }, listModels)
  return {
    ...base, description: "Gemini models, with your Google AI Studio key",
    note: "Google's Gemini models through a key of Google AI Studio, another way to them than Antigravity and counted apart from it. Google counts requests by the minute and by the day for each model of the key's project, and the day begins anew at midnight Pacific time",
    async availability() {
      return await googleKey() ? { installed: true, auth: "ok", detail: "Key saved. Google counts the use for the key's project." }
        : { installed: true, auth: "missing", blocked: "Run roguescientist google login in a terminal", detail: "You can also set GEMINI_API_KEY" }
    },
    // the last list that came is kept for when Google does not answer; with no key there is no list to ask for
    listModels,
    open: opts => base.open({ ...opts, model: opts.model || listed?.find(m => m.default)?.id || listed?.[0]?.id }),
  }
}
