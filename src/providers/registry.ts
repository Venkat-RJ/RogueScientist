import type { Provider } from "../core/types"
import type { Config } from "../config/schema"
import { ENDPOINT_PRESETS } from "../config/schema"
import { endpointProvider } from "./openai"
import { openRouterProvider } from "./openrouter"
import { nvidiaProvider } from "./nvidia"
import { googleProvider } from "./google"
import { zaiProvider } from "./zai"
import { groqProvider } from "./groq"
import { huggingFaceProvider } from "./huggingface"
import { detectLocalLogin } from "../discovery/local-login"
import { codexModelProvider } from "./codex-model"
import { claudeModelProvider } from "./claude-model"
import { grokModelProvider } from "./grok-model"
import { antigravityProvider } from "./antigravity"
import { simProvider } from "./sim"

/**
 * Every runtime Rogue Scientist can talk to, in picker order. Adding a provider means
 * implementing `Provider` and listing it here; nothing else in the app changes.
 */
export function buildProviders(config: Config): Provider[] {
  const endpoints = { openai: ENDPOINT_PRESETS.openai!, anthropic: ENDPOINT_PRESETS.anthropic!, ...config.endpoints }
  const providers = Object.entries(endpoints).map(([id, endpoint]) => {
    const provider = endpointProvider(id, endpoint, config.limits.max_tool_rounds)
    if (endpoint.base_url !== ENDPOINT_PRESETS[id]?.base_url || (id !== "openai" && id !== "anthropic")) return provider
    return { ...provider, async availability() {
      const [state, localLogin] = await Promise.all([provider.availability(), detectLocalLogin(id)])
      if (!localLogin) return state
      const blocked = state.blocked ? `${localLogin} signed in. This API endpoint needs ${endpoint.api_key_env}.` : undefined
      return { ...state, localLogin, blocked, detail: blocked ?? `${localLogin} signed in. ${state.detail}` }
    } }
  })
  if (!config.endpoints["claude-cli"]) providers.unshift(claudeModelProvider(config.limits.max_tool_rounds, config.reasoning_effort))
  if (!config.endpoints["codex-cli"]) providers.unshift(codexModelProvider(config.limits.max_tool_rounds, config.reasoning_effort))
  if (!config.endpoints["grok-cli"]) providers.push(grokModelProvider(config.limits.max_tool_rounds))
  if (!config.endpoints.antigravity) providers.push(antigravityProvider)
  if (!config.endpoints.openrouter) providers.push(openRouterProvider(config.limits.max_tool_rounds))
  if (!config.endpoints.nvidia) providers.push(nvidiaProvider(config.limits.max_tool_rounds))
  if (!config.endpoints.google) providers.push(googleProvider(config.limits.max_tool_rounds))
  if (!config.endpoints.zai) providers.push(zaiProvider(config.limits.max_tool_rounds))
  if (!config.endpoints.groq) providers.push(groqProvider(config.limits.max_tool_rounds))
  if (!config.endpoints.huggingface) providers.push(huggingFaceProvider(config.limits.max_tool_rounds))
  // the simulated agent has no model behind it: it is offered only when asked for
  if (config.providers.sim?.enabled === true || process.env.ROGUESCIENTIST_SIM === "1" || process.env.ROGUESCIENTIST_PROVIDERS?.split(",").includes("sim")) providers.push(simProvider)
  // Screenshot and UI tests only: scripted stand-ins under the native ids, visibly named as simulated.
  if (process.env.ROGUESCIENTIST_SIM_STANDINS === "1") return [
    { ...simProvider, id: "claude", name: "Sim Claude", kind: "native", category: "native", description: "Simulated stand-in used by tests", listModels: async () => [{ id: "sim-large", label: "sim-large", default: true }, { id: "sim-small", label: "sim-small" }] },
    { ...simProvider, id: "codex", name: "Sim Codex", kind: "native", category: "native", description: "Simulated stand-in used by tests", listModels: async () => [{ id: "sim-coder", label: "sim-coder", default: true }] },
    simProvider,
  ]
  // ROGUESCIENTIST_PROVIDERS=sim,openai limits what is loaded. Used by tests so they can never reach a real agent.
  const only = process.env.ROGUESCIENTIST_PROVIDERS?.split(",").map(x => x.trim()).filter(Boolean)
  return only?.length ? providers.filter(p => only.includes(p.id)) : providers
}
