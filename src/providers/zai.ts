import type { ModelInfo, Provider } from "../core/types"
import type { EndpointConfig } from "../config/schema"
import { endpointProvider } from "./openai"

/**
 * Z.ai's GLM models reached directly with the person's Z.ai key. Z.ai serves the same chat protocol at two
 * addresses: the general one, paid from the balance of the account, and one for accounts on its GLM Coding Plan.
 * A key works at the address of its own kind, so which of the two a key is for is asked once with the key
 * (roguescientist zai login) and kept beside it, in the credential store of the operating system and never in a file.
 * ZAI_API_KEY in the environment is used before the stored key, with ZAI_CODING_PLAN=1 for a key of the plan.
 */
export type ZaiPlan = "general" | "coding"
const BASE: Record<ZaiPlan, string> = { general: "https://api.z.ai/api/paas/v4", coding: "https://api.z.ai/api/coding/paas/v4" }
const endpointOf = (plan: ZaiPlan): EndpointConfig => ({ name: "Z.ai", base_url: BASE[plan], category: "hosted" })
export const ZAI_KEYS_URL = "https://z.ai/manage-apikey/apikey-list"
/**
 * The models Z.ai's price list gives as free, for what comes in and what goes out (docs.z.ai, read 2026-12-08). Every
 * other model is paid from the balance of the account, and one with no balance is refused there ("Insufficient
 * balance or no resource package"). Z.ai's list of models does not name the free ones, so they are added to it,
 * and the first of them is what a conversation gets when it names no model: a new account can then talk at once.
 */
export const ZAI_FREE = ["glm-4.7-flash", "glm-4.5-flash"]
/** What is offered when Z.ai gives no list: the free ones, and the two models its own first steps name (2026-12-08). */
const KNOWN = [...ZAI_FREE, "glm-5.3-flash", "glm-5.4"]
const credential = { service: "RogueScientist.Zai", name: "api-key" }, kind = { service: "RogueScientist.Zai", name: "plan" }

export async function zaiKey(): Promise<string | null> {
  return process.env.ZAI_API_KEY?.trim() || await Bun.secrets.get(credential).catch(() => null)
}
/** Which address the key in use is for: said with the key in the environment, or kept with the stored one. */
export async function zaiPlan(): Promise<ZaiPlan> {
  if (process.env.ZAI_API_KEY?.trim()) return process.env.ZAI_CODING_PLAN === "1" ? "coding" : "general"
  return await Bun.secrets.get(kind).catch(() => null) === "coding" ? "coding" : "general"
}
/** Forget the stored key and its kind. A key in ZAI_API_KEY is the person's own to unset. */
export const forgetZaiKey = async () => { await Bun.secrets.delete(credential).catch(() => false); await Bun.secrets.delete(kind).catch(() => false) }

/** Listed with the GLM models and not something to talk to in words: what makes pictures, video or sound, embeds or reads a page. */
const NOT_CHAT = /embedding|image|cogview|cogvideo|vidu|video|tts|asr|voice|audio|ocr|rerank|realtime/i

/**
 * The models an agent can be: the free ones first, said to be free, then what Z.ai lists for the key. The one a
 * conversation gets when none is named is the first free one.
 */
export function zaiChatModels(data: Array<{ id?: unknown }>): ModelInfo[] {
  const listed = data.map(m => (typeof m.id === "string" ? m.id.trim() : "")).filter(id => /^glm-/i.test(id) && !NOT_CHAT.test(id))
  const ids = [...new Set([...ZAI_FREE, ...listed])]
  return ids.map((id, i) => ({ id, label: id, ...(i === 0 ? { default: true } : {}), ...(ZAI_FREE.includes(id) ? { description: "Free by Z.ai's price list" } : {}) }))
}
const known = (): ModelInfo[] => zaiChatModels(KNOWN.map(id => ({ id })))

export async function zaiModels(ask: typeof fetch = fetch): Promise<ModelInfo[]> {
  const key = await zaiKey()
  if (!key) throw new Error("Give Rogue Scientist your Z.ai key first: run roguescientist zai login in a terminal, or set ZAI_API_KEY.")
  const res = await ask(BASE[await zaiPlan()] + "/models", { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(8000) })
  if (res.status === 401 || res.status === 403) throw new Error(`Z.ai did not accept the key (HTTP ${res.status}). Run roguescientist zai login again.`)
  // an address that has no list still has its models: the ones Z.ai names itself are offered
  if (!res.ok) { await res.body?.cancel().catch(() => {}); return known() }
  const { data } = await res.json().catch(() => ({})) as { data?: Array<{ id?: unknown }> }
  return zaiChatModels(Array.isArray(data) ? data : [])
}

/**
 * Take a key the person pasted, with the kind of account it is for, and keep both. The list of models is asked with
 * it first, which Z.ai refuses to a key it does not accept and which spends nothing: a wrong key is said at once.
 */
export async function connectZai(pasted: string, plan: ZaiPlan, ask: typeof fetch = fetch, save: (key: string, plan: ZaiPlan) => Promise<void> = async (key, p) => { await Bun.secrets.set({ ...credential, value: key }); await Bun.secrets.set({ ...kind, value: p }) }): Promise<void> {
  const key = pasted.trim()
  if (!key) throw new Error("No key was given.")
  if (/\s/.test(key)) throw new Error("A key has no spaces in it. Copy the key alone.")
  let res: Response
  try { res = await ask(BASE[plan] + "/models", { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(20_000) }) }
  catch (err) { throw new Error(`Could not reach Z.ai to check the key: ${(err as Error).message}`) }
  await res.body?.cancel().catch(() => {})
  if (res.status === 401 || res.status === 403) throw new Error(`Z.ai did not accept this key (HTTP ${res.status}). Make a new one at ${ZAI_KEYS_URL}. Nothing was saved.`)
  if (!res.ok) throw new Error(`Z.ai could not verify this key (HTTP ${res.status}). Try again later. Nothing was saved.`)
  await save(key, plan)
}

export function zaiProvider(maxRounds: number): Provider {
  const headers = async () => {
    const key = await zaiKey()
    if (!key) throw new Error("Give Rogue Scientist your Z.ai key first: run roguescientist zai login in a terminal, or set ZAI_API_KEY.")
    return { "Content-Type": "application/json", Authorization: `Bearer ${key}` }
  }
  // which address the key is for is read when Rogue Scientist looks whether the key is there, which it does before any conversation opens
  let plan: ZaiPlan = "general", listed: ModelInfo[] | undefined
  const listModels = async () => { try { plan = await zaiPlan(); listed = await zaiModels() } catch { /* keep what was listed */ } return listed ?? known() }
  const at: Record<ZaiPlan, Provider> = { general: endpointProvider("zai", endpointOf("general"), maxRounds, headers, listModels), coding: endpointProvider("zai", endpointOf("coding"), maxRounds, headers, listModels) }
  return {
    ...at.general, description: "GLM models of Z.ai, with your Z.ai key",
    note: `Z.ai's own GLM models through a key of the person's Z.ai account, counted by Z.ai for that account and apart from the other agents here. Z.ai's price list gives ${ZAI_FREE.join(" and ")} as free; every other model of it is paid from the balance of the account and is refused when there is none`,
    async availability() {
      if (!await zaiKey()) return { installed: true, auth: "missing", blocked: "Run roguescientist zai login in a terminal", detail: "You can also set ZAI_API_KEY" }
      plan = await zaiPlan()
      return { installed: true, auth: "ok", detail: plan === "coding" ? "Key saved, of a GLM Coding Plan." : "Key saved. Z.ai counts the use for your account." }
    },
    listModels,
    open: opts => at[plan].open({ ...opts, model: opts.model || ZAI_FREE[0] }),
  }
}
