import type { ModelInfo, Provider } from "../core/types"
import type { EndpointConfig } from "../config/schema"
import { endpointProvider } from "./openai"
import { connectOpenRouter, openRouterKey } from "./openrouter-auth"

const endpoint: EndpointConfig = { name: "OpenRouter", base_url: "https://openrouter.ai/api/v1", category: "hosted" }
export const FREE_ROUTER = "openrouter/free"
const router: ModelInfo = { id: FREE_ROUTER, label: "Free router", default: true, description: "Selects an available free model" }
type CatalogModel = { id: string; pricing?: Record<string, string>; supported_parameters?: string[] }

export async function freeOpenRouterModels(): Promise<ModelInfo[]> {
  const url = endpoint.base_url + "/models?supported_parameters=tools"
  const res = await fetch(url, { signal: AbortSignal.timeout(5000) })
  if (!res.ok) throw new Error(`OpenRouter catalog returned HTTP ${res.status}`)
  const { data } = await res.json() as { data: CatalogModel[] }
  const free = data.filter(m => m.id.endsWith(":free") && m.supported_parameters?.includes("tools")
    && m.pricing?.prompt === "0" && m.pricing.completion === "0")
  return [router, ...free.map(m => ({ id: m.id, label: m.id }))]
}

export function openRouterProvider(maxRounds: number): Provider {
  const base = endpointProvider("openrouter", endpoint, maxRounds, async model => {
    if (model !== FREE_ROUTER && !model.endsWith(":free")) throw new Error("Select openrouter/free or a model ending in :free.")
    const key = await openRouterKey()
    if (!key) throw new Error("Connect OpenRouter in the model picker or run roguescientist openrouter login.")
    return { "Content-Type": "application/json", Authorization: `Bearer ${key}` }
  })
  return {
    ...base, description: "Free tool-capable models through OpenRouter",
    // the person pointed out, 2026-12-07, that OpenRouter is a router with different models inside it, and that its
    // free limit is only a few calls a day, unlike Claude and GPT
    note: `a router and not one model: each model it lists is a different model from a different maker and a choice of its own, and ${FREE_ROUTER} lets it pick one by itself. The person says its free use allows only a few requests a day, unlike the other agents here, and every reply a model gives is one request, each tool step included`,
    async availability() {
      return await openRouterKey() ? { installed: true, auth: "ok", detail: "Free models" }
        : { installed: true, auth: "missing", blocked: "Select to sign in, or run roguescientist openrouter login", detail: "You can also set OPENROUTER_API_KEY" }
    },
    login: connectOpenRouter,
    listModels: () => freeOpenRouterModels().catch(() => [router]),
    open: opts => base.open({ ...opts, model: opts.model || FREE_ROUTER }),
  }
}
