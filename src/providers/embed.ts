/**
 * Semantic embeddings for the Exploration space (Analytics page and `roguescientist lines`).
 *
 * Opt-in provider order (no note leaves the computer unless explicitly configured):
 *   1. Custom/local OpenAI-compatible endpoint (`providers.embeddings.base_url` or `ROGUESCIENTIST_EMBED_URL`, e.g. local Ollama)
 *   2. Explicit cloud provider (`providers.embeddings.provider` or `ROGUESCIENTIST_EMBED_PROVIDER`: "google" or "nvidia")
 *   3. Nothing -> callers stay 100% local on built-in rich lexical + bigram vectors
 *
 * Every vector is L2-normalized and cached in SQLite by backend identity and text digest, so each unique
 * note or idea is embedded once across refreshes and restarts.
 */
import { templateText } from "../board/terms"
import { createHash } from "node:crypto"
import type { Config } from "../config/schema"
import type { Store } from "../store/db"
import { googleKey } from "./google"
import { nvidiaKey } from "./nvidia"

export interface EmbedBackend {
  id: string
  baseUrl: string
  model: string
  apiKey?: string
  dimensions?: number
  extraBody?: Record<string, unknown>
  label: string
  cacheKey: string
}

export interface EmbedResult {
  vectors: Array<Float32Array | undefined>
  label: string
  cached: number
  fetched: number
}

export type EmbedFn = (texts: string[], opts?: { store?: Store; signal?: AbortSignal }) => Promise<EmbedResult | undefined>

const BATCH_SIZE = 64
const TIMEOUT_MS = 15_000
const MAX_CHARS = 8000

const clean = (text: string) => templateText(text).slice(0, MAX_CHARS)
const digest = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 24)
const cacheKeyFor = (backendKey: string, text: string) => `embed:v2:${backendKey}:${digest(text)}`

/** Normalize a vector to unit L2 length so dot products equal cosine similarity. */
export function normalizeVector(raw: ArrayLike<number>): Float32Array | undefined {
  const n = raw.length
  if (!n) return undefined
  const out = new Float32Array(n)
  let sum = 0
  for (let i = 0; i < n; i++) {
    const v = raw[i]!
    if (!Number.isFinite(v)) return undefined
    out[i] = v
    if (!Number.isFinite(out[i])) return undefined
    sum += v * v
  }
  const len = Math.sqrt(sum)
  if (!(len > 1e-12)) return undefined
  for (let i = 0; i < n; i++) out[i] = out[i]! / len
  return out
}

export function encodeVector(vec: Float32Array): string {
  return Buffer.from(vec.buffer, vec.byteOffset, vec.byteLength).toString("base64")
}

export function decodeVector(b64: string): Float32Array | undefined {
  try {
    const buf = Buffer.from(b64, "base64")
    if (buf.byteLength === 0 || buf.byteLength % 4 !== 0) return undefined
    const copy = new Uint8Array(buf.byteLength)
    copy.set(buf)
    return normalizeVector(new Float32Array(copy.buffer))
  } catch { return undefined }
}

/**
 * Synchronous cache descriptor for an explicitly configured embedding backend (no key lookup or network).
 * Lets child commands reuse existing vectors without receiving the custom credential.
 */
export function configuredEmbedCache(config?: Config): { cacheKey: string; label: string } | undefined {
  const simOnly = process.env.ROGUESCIENTIST_PROVIDERS === "sim"
  const raw = (config?.providers?.embeddings ?? {}) as Record<string, unknown>
  const envUrl = process.env.ROGUESCIENTIST_EMBED_URL?.trim()
  const cfgUrl = typeof raw.base_url === "string" ? raw.base_url.trim() : ""
  const dims = typeof raw.dimensions === "number" && Number.isInteger(raw.dimensions) && raw.dimensions > 0 ? raw.dimensions : undefined
  if (envUrl || cfgUrl) {
    const model = process.env.ROGUESCIENTIST_EMBED_MODEL?.trim() || (typeof raw.model === "string" && raw.model.trim() ? raw.model.trim() : "nomic-embed-text")
    const endpoint = (envUrl || cfgUrl).replace(/\/+$/, "")
    const identity = digest(JSON.stringify([endpoint, model, dims, raw.revision]))
    return { cacheKey: `custom:${identity}`, label: dims ? `${model} (${dims}d)` : model }
  }
  if (simOnly || process.env.NODE_ENV === "test") return undefined
  const provider = (process.env.ROGUESCIENTIST_EMBED_PROVIDER?.trim() || (typeof raw.provider === "string" ? raw.provider.trim() : "")).toLowerCase()
  if (provider === "google") {
    const model = process.env.ROGUESCIENTIST_EMBED_MODEL?.trim() || (typeof raw.model === "string" && raw.model.trim() ? raw.model.trim() : "gemini-embedding-001")
    const d = dims ?? 256
    return { cacheKey: `google:${digest(JSON.stringify([model, d, raw.revision]))}`, label: `${model} (${d}d)` }
  }
  if (provider === "nvidia") {
    const model = process.env.ROGUESCIENTIST_EMBED_MODEL?.trim() || (typeof raw.model === "string" && raw.model.trim() ? raw.model.trim() : "nvidia/llama-3.2-nv-embedqa-1b-v2")
    return { cacheKey: `nvidia:${digest(JSON.stringify([model, raw.revision]))}`, label: model }
  }
  return undefined
}

/** Pick an embedding backend only when explicitly configured (custom URL, or provider "google" / "nvidia"). */
export async function resolveEmbedBackend(config?: Config): Promise<EmbedBackend | undefined> {
  const simOnly = process.env.ROGUESCIENTIST_PROVIDERS === "sim"
  const raw = (config?.providers?.embeddings ?? {}) as Record<string, unknown>
  const envUrl = process.env.ROGUESCIENTIST_EMBED_URL?.trim()
  const cfgUrl = typeof raw.base_url === "string" ? raw.base_url.trim() : ""
  const baseUrl = envUrl || cfgUrl
  const dims = typeof raw.dimensions === "number" && Number.isInteger(raw.dimensions) && raw.dimensions > 0 ? raw.dimensions : undefined
  if (baseUrl) {
    const model = process.env.ROGUESCIENTIST_EMBED_MODEL?.trim() || (typeof raw.model === "string" && raw.model.trim() ? raw.model.trim() : "nomic-embed-text")
    const keyEnv = typeof raw.api_key_env === "string" && raw.api_key_env.trim() ? process.env[raw.api_key_env.trim()]?.trim() : undefined
    const apiKey = process.env.ROGUESCIENTIST_EMBED_KEY?.trim() || keyEnv
    const label = dims ? `${model} (${dims}d)` : model
    return {
      id: "custom",
      baseUrl: baseUrl.replace(/\/+$/, ""),
      model,
      ...(apiKey ? { apiKey } : {}),
      ...(dims ? { dimensions: dims } : {}),
      label,
      cacheKey: configuredEmbedCache(config)!.cacheKey,
    }
  }
  if (simOnly || process.env.NODE_ENV === "test") return undefined

  const envProvider = process.env.ROGUESCIENTIST_EMBED_PROVIDER?.trim().toLowerCase()
  const cfgProvider = typeof raw.provider === "string" ? raw.provider.trim().toLowerCase() : ""
  const provider = envProvider || cfgProvider
  if (!provider) return undefined

  if (provider === "google") {
    const gKey = await googleKey()
    if (!gKey) return undefined
    const model = process.env.ROGUESCIENTIST_EMBED_MODEL?.trim() || (typeof raw.model === "string" && raw.model.trim() ? raw.model.trim() : "gemini-embedding-001")
    const d = dims ?? 256
    return {
      id: "google",
      baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
      model,
      apiKey: gKey,
      dimensions: d,
      label: `${model} (${d}d)`,
      cacheKey: `google:${digest(JSON.stringify([model, d, raw.revision]))}`,
    }
  }

  if (provider === "nvidia") {
    const nKey = await nvidiaKey()
    if (!nKey) return undefined
    const model = process.env.ROGUESCIENTIST_EMBED_MODEL?.trim() || (typeof raw.model === "string" && raw.model.trim() ? raw.model.trim() : "nvidia/llama-3.2-nv-embedqa-1b-v2")
    return {
      id: "nvidia",
      baseUrl: "https://integrate.api.nvidia.com/v1",
      model,
      apiKey: nKey,
      extraBody: { input_type: "passage", truncate: "END" },
      label: model,
      cacheKey: `nvidia:${digest(JSON.stringify([model, raw.revision]))}`,
    }
  }

  return undefined
}

/** Read any already-cached vectors synchronously from SQLite so the UI can paint without waiting. */
export function readCachedVectors(texts: string[], cacheKey: string, store?: Store): { vectors: Array<Float32Array | undefined>; hits: number } {
  let hits = 0
  let width: number | undefined
  const vectors = texts.map(raw => {
    const t = clean(raw)
    if (!t || !store) return undefined
    try {
      const saved = store.get<string | null>(cacheKeyFor(cacheKey, t), null)
      const vec = saved ? decodeVector(saved) : undefined
      if (vec && width && width !== vec.length) return undefined
      if (vec) { width = vec.length; hits++ }
      return vec
    } catch { return undefined }
  })
  return { vectors, hits }
}

/**
 * Embed a list of texts using the given (or resolved) backend, reading and populating the SQLite cache.
 * Returns undefined if no backend is available or the request fails so callers fall back cleanly.
 */
export async function embedTexts(
  texts: string[],
  opts: { config?: Config; backend?: EmbedBackend; store?: Store; signal?: AbortSignal; ask?: typeof fetch } = {},
): Promise<EmbedResult | undefined> {
  // Child commands may reuse trusted results without inheriting the credential.
  const offline = !opts.ask && (process.env.ROGUESCIENTIST_PROVIDERS === "sim" || process.env.NODE_ENV === "test")
  if (!opts.backend && (offline || process.env.ROGUESCIENTIST_EMBED_CACHE_ONLY === "1")) {
    const cache = configuredEmbedCache(opts.config)
    if (!cache) return undefined
    const hit = readCachedVectors(texts, cache.cacheKey, opts.store)
    return hit.hits ? { vectors: hit.vectors, label: cache.label, cached: hit.hits, fetched: 0 } : undefined
  }
  const backend = opts.backend ?? await resolveEmbedBackend(opts.config)
  if (!backend) return undefined
  const ask = opts.ask ?? fetch
  const cleaned = texts.map(clean)
  let width = backend.dimensions
  const out: Array<Float32Array | undefined> = new Array(cleaned.length).fill(undefined)

  // Deduplicate unique non-empty texts and check SQLite cache first.
  const byText = new Map<string, number[]>()
  for (let i = 0; i < cleaned.length; i++) {
    const t = cleaned[i]!
    if (!t) continue
    const list = byText.get(t)
    if (list) list.push(i)
    else byText.set(t, [i])
  }

  let cached = 0
  const missing: string[] = []
  for (const [text, indices] of byText) {
    let vec: Float32Array | undefined
    if (opts.store) {
      try {
        const saved = opts.store.get<string | null>(cacheKeyFor(backend.cacheKey, text), null)
        if (saved) vec = decodeVector(saved)
      } catch { /* treat as miss */ }
    }
    if (vec && (!width || vec.length === width)) {
      width ??= vec.length
      cached += indices.length
      for (const i of indices) out[i] = vec
    } else {
      missing.push(text)
    }
  }

  let fetched = 0
  for (let start = 0; start < missing.length; start += BATCH_SIZE) {
    if (opts.signal?.aborted) return undefined
    const batch = missing.slice(start, start + BATCH_SIZE)
    const body: Record<string, unknown> = {
      model: backend.model,
      input: batch,
      ...(backend.dimensions ? { dimensions: backend.dimensions } : {}),
      ...(backend.extraBody ?? {}),
    }
    const headers: Record<string, string> = { "Content-Type": "application/json" }
    if (backend.apiKey) headers.Authorization = `Bearer ${backend.apiKey}`
    const timeout = AbortSignal.timeout(TIMEOUT_MS)
    const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout
    let res: Response
    try {
      res = await ask(`${backend.baseUrl}/embeddings`, { method: "POST", headers, body: JSON.stringify(body), signal, redirect: "error" })
    } catch { break }
    if (!res.ok) break
    let payload: { data?: Array<{ index?: number; embedding?: number[] }> }
    try { payload = await res.json() as typeof payload } catch { break }
    const rows = Array.isArray(payload?.data) ? payload.data : []
    for (let k = 0; k < rows.length; k++) {
      const row = rows[k]
      const idx = typeof row?.index === "number" ? row.index : k
      if (!Number.isInteger(idx) || idx < 0 || idx >= batch.length) continue
      const text = batch[idx]
      const vec = Array.isArray(row?.embedding) ? normalizeVector(row.embedding) : undefined
      if (!text || !vec || (width && vec.length !== width) || out[byText.get(text)![0]!]) continue
      width ??= vec.length
      fetched++
      const indices = byText.get(text) ?? []
      for (const i of indices) out[i] = vec
      if (opts.store) {
        try { opts.store.set(cacheKeyFor(backend.cacheKey, text), encodeVector(vec)) } catch { /* cache optional */ }
      }
    }
  }

  return out.some(Boolean) ? { vectors: out, label: backend.label, cached, fetched } : undefined
}
