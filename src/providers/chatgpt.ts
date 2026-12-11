import OpenAI from "openai"
import type { ResponseInput, ResponseReasoningItem } from "openai/resources/responses/responses"
import type { ModelInfo, Provider } from "../core/types"
import { chatGPTAccess, chatGPTResource, connectChatGPT } from "./chatgpt-auth"
import { ModelSession, type CompletionRequest, type ModelReply } from "./openai"

async function models(): Promise<ModelInfo[]> {
  const res = await fetch(chatGPTResource + "/models", { headers: { authorization: "Bearer " + await chatGPTAccess() },
    redirect: "error", signal: AbortSignal.timeout(12_000) })
  if (!res.ok) throw new Error(`ChatGPT could not load your models (HTTP ${res.status}).`)
  const { models } = await res.json() as { models: { slug: string; display_name?: string; visibility: string }[] }
  return models.filter(m => m.visibility === "list" && m.slug).map((m, index) => ({ id: m.slug, label: m.display_name || m.slug, default: index === 0 }))
}

export function subscriptionTransport(access = chatGPTAccess, baseURL = chatGPTResource) {
  let inputTokens = 0, outputTokens = 0
  return async ({ model, messages, tools, signal, id, emit }: CompletionRequest): Promise<ModelReply> => {
    const client = new OpenAI({ apiKey: await access(), baseURL, maxRetries: 0, organization: null, project: null, logLevel: "off", fetchOptions: { redirect: "error" } })
    const input: ResponseInput = []
    for (const m of messages) {
      if (m.role === "system") continue
      if (m.role === "tool") { input.push({ type: "function_call_output", call_id: m.tool_call_id!, output: m.content ?? "" }); continue }
      if (m.reasoningItems) input.push(...m.reasoningItems)
      if (m.content) input.push({ role: m.role, content: m.content })
      for (const call of m.tool_calls ?? []) input.push({ type: "function_call", namespace: "roguescientist", name: call.function.name, call_id: call.id, arguments: call.function.arguments })
    }
    emit({ type: "raw", direction: "out", data: `POST /v1/responses · ChatGPT subscription · ${model}` })
    const stream = await client.responses.create({ model, instructions: messages.filter(m => m.role === "system").map(m => m.content).join("\n"),
      input, store: false, stream: true, include: ["reasoning.encrypted_content"],
      tools: [{ type: "namespace", name: "roguescientist", description: "Tools executed by Rogue Scientist in the current project.",
        tools: tools.map(t => ({ type: "function", name: t.name, description: t.description, parameters: t.parameters, strict: false })) }],
    }, { signal })
    let text = ""
    for await (const event of stream) {
      if (event.type === "response.output_text.delta" || event.type === "response.refusal.delta") {
        text += event.delta
        emit({ type: "text-delta", id, text: event.delta })
      }
      if (event.type === "response.failed" || event.type === "error") throw new Error(event.type === "error" ? event.message : event.response.error?.message ?? "ChatGPT request failed.")
      if (event.type === "response.incomplete") return { text, calls: [], finishReason: event.response.incomplete_details?.reason === "content_filter" ? "content_filter" : "length" }
      if (event.type !== "response.completed") continue
      const calls = [], reasoningItems: ResponseReasoningItem[] = []
      let finalText = ""
      for (const item of event.response.output) {
        if (item.type === "function_call") {
          if (item.namespace && item.namespace !== "roguescientist") throw new Error("Unexpected ChatGPT tool namespace.")
          calls.push({ id: item.call_id, type: "function", function: { name: item.name, arguments: item.arguments } })
        }
        if (item.type === "reasoning" && item.encrypted_content) reasoningItems.push(item)
        if (item.type === "message") finalText += item.content.map(c => c.type === "output_text" ? c.text : c.refusal).join("")
      }
      text = finalText || text
      if (text) emit({ type: "text", id, text })
      const usage = event.response.usage
      if (usage) {
        inputTokens += usage.input_tokens; outputTokens += usage.output_tokens
        emit({ type: "usage", usage: { inputTokens, outputTokens, contextTokens: usage.total_tokens } })
      }
      return { text, calls, reasoningItems }
    }
    throw new Error("ChatGPT disconnected before completing the response.")
  }
}

export function subscriptionProvider(maxRounds: number): Provider {
  const name = "ChatGPT"
  return {
    id: "chatgpt", name, kind: "model", category: "hosted", description: "GPT models included with your ChatGPT plan",
    capabilities: { resume: false, cancel: true, steer: true, permissions: true, models: true, switchModel: true, usage: true, cost: false, streaming: true },
    async availability() {
      try { await chatGPTAccess(); return { installed: true, auth: "ok", detail: "Connected to your ChatGPT plan" } }
      catch (err) { return { installed: true, auth: "missing", blocked: "Continue with ChatGPT", detail: (err as Error).message } }
    },
    login: connectChatGPT, listModels: models,
    open: opts => new ModelSession(opts, { name, base_url: chatGPTResource }, maxRounds, "chatgpt", undefined, models, subscriptionTransport()),
  }
}
