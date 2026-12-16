import type { ModelInfo, Provider } from "../core/types"
import type { EndpointConfig } from "../config/schema"
import { endpointProvider } from "./openai"

/**
 * NVIDIA's own catalog of hosted models (build.nvidia.com), reached directly with the person's NVIDIA key. It speaks
 * the same chat protocol as the other endpoints, so Rogue Scientist runs the agent loop as it does for them. The models are of
 * several makers; NVIDIA counts their use for the account, apart from every other agent here.
 *
 * NVIDIA has no sign-in through the browser that hands a key back: the person makes a key on its site and gives it to
 * Rogue Scientist once (roguescientist nvidia login), which keeps it in the credential store of the operating system and never in a
 * file. NVIDIA_API_KEY in the environment is used before the stored one.
 */
const endpoint: EndpointConfig = { name: "NVIDIA", base_url: "https://integrate.api.nvidia.com/v1", category: "hosted" }
export const NVIDIA_KEYS_URL = "https://build.nvidia.com/settings/api-keys"
/** The model a conversation gets when none is named: a light one, which answers fast and calls tools. */
export const NVIDIA_DEFAULT = "nvidia/nemotron-3.5-lightning-30b-a3b"
const credential = { service: "RogueScientist.Nvidia", name: "api-key" }

export async function nvidiaKey(): Promise<string | null> {
  return process.env.NVIDIA_API_KEY?.trim() || await Bun.secrets.get(credential).catch(() => null)
}
/** Forget the stored key. A key in NVIDIA_API_KEY is the person's own to unset. */
export const forgetNvidiaKey = () => Bun.secrets.delete(credential).catch(() => false)

type CatalogModel = { id: string; supports_tools?: boolean; supported_endpoints?: string[] }
/** In the catalog and not something to talk to: embedders, guards, classifiers, translators, detectors. */
const NOT_CHAT = /embed|guard|safety|content-safety|clip\b|detector|translate|calibration|\bpii\b|decider|retriev|topic-control|starcoder|cosmos|rerank|parse|\bocr\b|\btts\b|\basr\b/i

/**
 * The models of the catalog an agent can be: every one that is not plainly something else by its name, and that the
 * catalog does not say takes no tools or serves another endpoint than chat. The catalog says what a model can do for
 * a few of its models only, so a model listed here may still refuse a request with tools; NVIDIA's answer then ends
 * the turn in its own words.
 */
export function nvidiaChatModels(data: CatalogModel[]): ModelInfo[] {
  const chat = data.filter(m => typeof m.id === "string" && !NOT_CHAT.test(m.id) && m.supports_tools !== false
    && (!m.supported_endpoints || m.supported_endpoints.some(e => e.includes("chat/completions"))))
  const first = chat.some(m => m.id === NVIDIA_DEFAULT) ? NVIDIA_DEFAULT : chat[0]?.id
  return chat.map(m => ({ id: m.id, label: m.id, ...(m.id === first ? { default: true } : {}) }))
}

export async function nvidiaModels(): Promise<ModelInfo[]> {
  // the list is public: it is asked without the key, so the key goes to NVIDIA only with a request of an agent
  const res = await fetch(endpoint.base_url + "/models", { signal: AbortSignal.timeout(5000) })
  if (!res.ok) throw new Error(`NVIDIA's catalog returned HTTP ${res.status}`)
  const { data } = await res.json() as { data?: CatalogModel[] }
  return nvidiaChatModels(data ?? [])
}

/**
 * Take a key the person pasted and keep it. One request of one token is made with it first, so a key NVIDIA does not
 * accept is said at once and not at the first turn of an agent; "too many requests" is an answer to a key it accepts.
 */
export async function connectNvidia(pasted: string, ask: typeof fetch = fetch, save: (key: string) => Promise<void> = key => Bun.secrets.set({ ...credential, value: key })): Promise<void> {
  const key = pasted.trim()
  if (!key) throw new Error("No key was given.")
  if (/\s/.test(key)) throw new Error("A key has no spaces in it. Copy the key alone.")
  let res: Response
  try {
    res = await ask(endpoint.base_url + "/chat/completions", {
      method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(30_000),
      body: JSON.stringify({ model: NVIDIA_DEFAULT, messages: [{ role: "user", content: "Say ok." }], max_tokens: 1 }),
    })
  } catch (err) { throw new Error(`Could not reach NVIDIA to check the key: ${(err as Error).message}`) }
  await res.body?.cancel().catch(() => {})
  if (res.status === 401 || res.status === 403) throw new Error(`NVIDIA did not accept this key (HTTP ${res.status}). Make a new one at ${NVIDIA_KEYS_URL}. Nothing was saved.`)
  if (!res.ok && res.status !== 429) throw new Error(`NVIDIA could not verify this key (HTTP ${res.status}). Try again later. Nothing was saved.`)
  await save(key)
}

export function nvidiaProvider(maxRounds: number): Provider {
  const listModels = () => nvidiaModels().catch(() => [{ id: NVIDIA_DEFAULT, label: NVIDIA_DEFAULT, default: true }])
  const base = endpointProvider("nvidia", endpoint, maxRounds, async () => {
    const key = await nvidiaKey()
    if (!key) throw new Error("Give Rogue Scientist your NVIDIA key first: run roguescientist nvidia login in a terminal, or set NVIDIA_API_KEY.")
    return { "Content-Type": "application/json", Authorization: `Bearer ${key}` }
  }, listModels)
  return {
    ...base, description: "Models hosted by NVIDIA, with your NVIDIA key",
    note: "a catalog and not one model: each model it lists is a different model, of NVIDIA or of another maker, and a choice of its own. NVIDIA counts the use of all of them for the one account, apart from the other agents here",
    async availability() {
      return await nvidiaKey() ? { installed: true, auth: "ok", detail: "Key saved. NVIDIA counts the use for your account." }
        : { installed: true, auth: "missing", blocked: "Run roguescientist nvidia login in a terminal", detail: "You can also set NVIDIA_API_KEY" }
    },
    listModels,
    open: opts => base.open({ ...opts, model: opts.model || NVIDIA_DEFAULT }),
  }
}
