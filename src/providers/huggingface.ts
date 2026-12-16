import { homedir } from "node:os"
import { join } from "node:path"
import type { ModelInfo, Provider } from "../core/types"
import type { EndpointConfig } from "../config/schema"
import { endpointProvider } from "./openai"
import { hfAccount } from "../compute/hf"

/**
 * Open models of many makers, reached through Hugging Face's router with the person's token. Hugging Face hosts
 * none of them itself: for each model it lists the providers that serve it, sends a request to one of them and
 * takes that provider's price from the credit on the person's account, by the tokens of the request and with
 * nothing added. So this is the one model service here that is paid for, and it is used because the person said
 * so of their credit there (2026-12-09: models of Hugging Face are to be used too, as ones that think).
 *
 * Whose token: HF_TOKEN in the environment first, then a token the person gave to Rogue Scientist (roguescientist huggingface
 * login, kept in the credential store of the operating system and never in a file), then the sign-in that Hugging
 * Face's own command keeps on this computer, which the jobs use too. Rogue Scientist first asked for a token of its own;
 * the person said to use the same token, 2026-12-09. It is read when a request is made, sent to Hugging
 * Face and nowhere else, and never written or shown.
 */
const endpoint: EndpointConfig = { name: "Hugging Face", base_url: "https://router.huggingface.co/v1", category: "hosted" }
export const HF_TOKENS_URL = "https://huggingface.co/settings/tokens"
const WHO = "https://huggingface.co/api/whoami-v2"
const credential = { service: "RogueScientist.HuggingFace", name: "inference-token" }
const NO_KEY = "Sign in to Hugging Face first (hf auth login), or give Rogue Scientist a token: run roguescientist huggingface login in a terminal, or set HF_TOKEN."

/** Where Hugging Face's own command keeps its sign-in (compute/hf.ts looks for it in the same place). */
function signInPath(): string | undefined {
  if (process.env.HF_TOKEN_PATH) return process.env.HF_TOKEN_PATH
  // a test never reads the sign-in of the person who runs it
  if (process.env.NODE_ENV === "test") return undefined
  return join(process.env.HF_HOME || join(process.env.XDG_CACHE_HOME || join(homedir(), ".cache"), "huggingface"), "token")
}
async function signIn(): Promise<string | null> {
  const path = signInPath()
  if (!path) return null
  try { const token = (await Bun.file(path).text()).trim(); return token && !/\s/.test(token) ? token : null } catch { return null }
}
/** Which token is used now, and where it is from. */
export async function huggingFaceKeyFrom(): Promise<{ key: string; from: "HF_TOKEN" | "stored" | "sign-in" } | null> {
  const env = process.env.HF_TOKEN?.trim()
  if (env) return { key: env, from: "HF_TOKEN" }
  const stored = await Bun.secrets.get(credential).catch(() => null)
  if (stored) return { key: stored, from: "stored" }
  const signed = await signIn()
  return signed ? { key: signed, from: "sign-in" } : null
}
export const huggingFaceKey = async (): Promise<string | null> => (await huggingFaceKeyFrom())?.key ?? null
/** Forget the stored token. A token in HF_TOKEN is the person's own to unset. */
export const forgetHuggingFaceKey = () => Bun.secrets.delete(credential).catch(() => false)

type Served = { status?: unknown; pricing?: { input?: unknown; output?: unknown } | null }
type Listed = { id?: unknown; created?: unknown; architecture?: { output_modalities?: unknown } | null; providers?: Served[] | null }
const price = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : undefined)
const dollars = (v: number) => `$${+v.toFixed(v < 1 ? 3 : 2)}`

/**
 * The models an agent can be, of what the router lists: every one that answers in text and that a provider serves
 * now ("live"). Each says what a million tokens cost at the cheapest provider that serves it, since the person
 * pays for them.
 *
 * The router does not say which of them is the strongest, and the person asked for the top ones (2026-12-09: the
 * two top open models of Hugging Face, as ones that think). All the list says of how large a
 * model is, is what its cheapest provider asks for what it writes, and when it came out. So of each maker one
 * model stands for it: the newest of those that cost at least half of what the maker's dearest costs to write (a
 * maker's model of last spring can cost more than the one that replaced it: Kimi K3 and Kimi K3.1 Pro that day).
 * The makers are then taken by the price of that model. The first two are asked when Hugging Face is asked for a
 * view from outside (`thinks`), two makers since two models of one maker think much alike, and the first of them
 * is what a conversation gets when it names no model. One question to such a model costs cents.
 */
export const HF_THINKERS = 2
export function huggingFaceChatModels(data: Listed[]): ModelInfo[] {
  const rows = new Map<string, { served: number; input?: number; output?: number; created: number }>()
  for (const m of data) {
    const id = typeof m.id === "string" ? m.id.trim() : ""
    const writes = m.architecture?.output_modalities
    if (!id || (Array.isArray(writes) && !writes.includes("text"))) continue
    const live = (Array.isArray(m.providers) ? m.providers : []).filter(p => p?.status === "live")
    if (!live.length) continue
    const least = (of: "input" | "output") => { const all = live.map(p => price(p.pricing?.[of])).filter((v): v is number => v !== undefined); return all.length ? Math.min(...all) : undefined }
    rows.set(id, { served: live.length, input: least("input"), output: least("output"), created: typeof m.created === "number" ? m.created : 0 })
  }
  const ids = [...rows.keys()].sort()
  const costs = (id: string) => rows.get(id)!.output ?? 0, newer = (a: string, b: string) => rows.get(b)!.created - rows.get(a)!.created
  const ofMaker = Map.groupBy(ids, id => id.split("/")[0]!.toLowerCase())
  const stands = [...ofMaker.values()].map(list => { const most = Math.max(...list.map(costs)); return list.filter(id => costs(id) >= most / 2).sort(newer)[0]! })
  const think = stands.sort((a, b) => costs(b) - costs(a) || newer(a, b) || a.localeCompare(b)).slice(0, HF_THINKERS), first = think[0]
  return ids.map(id => {
    const r = rows.get(id)!
    const cost = r.input !== undefined && r.output !== undefined ? `; a million tokens from ${dollars(r.input)} read and ${dollars(r.output)} written` : ""
    return { id, label: id, description: `${r.served} ${r.served === 1 ? "provider" : "providers"}${cost}`, ...(id === first ? { default: true } : {}), ...(think.includes(id) ? { thinks: true } : {}) }
  })
}

/** The list is public: it is asked for without the token, and it uses nothing of the credit. */
export async function huggingFaceModels(ask: typeof fetch = fetch): Promise<ModelInfo[]> {
  const res = await ask(endpoint.base_url + "/models", { signal: AbortSignal.timeout(15_000) })
  if (!res.ok) throw new Error(`Hugging Face's list of models returned HTTP ${res.status}`)
  const { data } = await res.json() as { data?: Listed[] }
  return huggingFaceChatModels(Array.isArray(data) ? data : [])
}

/**
 * Take a token the person pasted and keep it. Hugging Face is asked whose token it is first, which it refuses to
 * a token it does not accept and which uses nothing of the credit: a wrong token is said at once and nothing is
 * saved. Whether the token may make calls to Inference Providers is said by the first request made with it.
 */
export async function connectHuggingFace(pasted: string, ask: typeof fetch = fetch, save: (key: string) => Promise<void> = key => Bun.secrets.set({ ...credential, value: key })): Promise<void> {
  const key = pasted.trim()
  if (!key) throw new Error("No token was given.")
  if (/\s/.test(key)) throw new Error("A token has no spaces in it. Copy the token alone.")
  let res: Response
  try { res = await ask(WHO, { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(20_000) }) }
  catch (err) { throw new Error(`Could not reach Hugging Face to check the token: ${(err as Error).message}`) }
  await res.body?.cancel().catch(() => {})
  if (res.status === 401 || res.status === 403) throw new Error(`Hugging Face did not accept this token (HTTP ${res.status}). Make a new one at ${HF_TOKENS_URL}. Nothing was saved.`)
  if (!res.ok) throw new Error(`Hugging Face could not verify this token (HTTP ${res.status}). Try again later. Nothing was saved.`)
  await save(key)
}

export function huggingFaceProvider(maxRounds: number): Provider {
  let listed: ModelInfo[] | undefined
  const listModels = async () => { try { listed = await huggingFaceModels() } catch { /* keep what was listed */ } return listed ?? [] }
  const base = endpointProvider("huggingface", endpoint, maxRounds, async () => {
    const has = await huggingFaceKeyFrom()
    if (!has) throw new Error(NO_KEY)
    // On the person's own sign-in Rogue Scientist asks a paid model by itself only where no more than the credit loaded
    // before can be spent, which is the rule its jobs there follow (compute/hf.ts). A token the person gave to
    // Rogue Scientist for this is theirs to have chosen.
    if (has.from === "sign-in") {
      const mode = (await hfAccount().catch(() => undefined))?.billingMode
      if (mode !== "prepaid") throw new Error(`Hugging Face's models are paid for, and on your sign-in Rogue Scientist asks them only where the account pays from prepaid credit, so that no more than that credit can be spent. ${mode ? `This account pays as "${mode}"` : "How this account pays could not be read"}.`)
    }
    return { "Content-Type": "application/json", Authorization: `Bearer ${has.key}` }
  }, listModels)
  return {
    ...base, description: "Open models through Hugging Face, paid from your credit there",
    note: "open models of many makers, each a choice of its own, answered by one of the providers Hugging Face sends a request to. Every request is paid from the credit on the person's Hugging Face account, by its tokens and at the price of the provider that answers: roguescientist compute credit says what is left",
    async availability() {
      const has = await huggingFaceKeyFrom()
      return has ? { installed: true, auth: "ok", detail: `${has.from === "sign-in" ? "Signed in with Hugging Face's own command" : has.from === "stored" ? "Token saved" : "Token from HF_TOKEN"}. Each request is paid from the credit on your Hugging Face account.` }
        : { installed: true, auth: "missing", blocked: "Sign in with hf auth login, or run roguescientist huggingface login in a terminal", detail: "You can also set HF_TOKEN" }
    },
    // the last list that came is kept for when Hugging Face does not answer
    listModels,
    open: opts => base.open({ ...opts, model: opts.model || listed?.find(m => m.default)?.id || listed?.[0]?.id }),
  }
}
