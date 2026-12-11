import type { Item, NativeSessionRef } from "../core/types"
import type { Store } from "../store/db"
import { claudeHistory } from "./claude"
import { codexHistory } from "./codex"
import { antigravityHistory, opencodeHistory, piHistory } from "./others"
import type { HistorySource } from "./types"

export interface DiscoveryState { running: boolean; lastRun?: number; counts: Record<string, number>; errors: Record<string, string>; sources: Array<{ provider: string; label: string; location: string; found: boolean }> }

type Found = NativeSessionRef & { fileMtime: number }
/**
 * What a reader found, as the index can hold it. The details come from files other programs wrote, and the
 * index is written a provider at a time: an entry without its id, place, title or times is left out here,
 * so that it cannot cost the provider its whole list.
 */
function storable(r: Found): Found | undefined {
  const text = (v: unknown): v is string => typeof v === "string"
  if (!text(r.nativeId) || !r.nativeId || !text(r.path) || !r.path || !text(r.cwd) || !text(r.title) || ![r.updatedAt, r.sizeBytes, r.fileMtime].every(Number.isFinite)) return undefined
  return { ...r, model: text(r.model) ? r.model : undefined, createdAt: Number.isFinite(r.createdAt) ? r.createdAt : undefined, readOnlyReason: text(r.readOnlyReason) ? r.readOnlyReason : undefined }
}

/**
 * Keeps a small index of other applications' sessions in Rogue Scientist's own
 * database. Only metadata is indexed (title, project, model, times); the
 * conversations themselves stay in place and are read when opened.
 */
export class Discovery {
  state: DiscoveryState = { running: false, counts: {}, errors: {}, sources: [] }
  private sources: HistorySource[]
  constructor(private store: Store, installed: (provider: string) => boolean = () => true, sources?: HistorySource[], private onChange: () => void = () => {}) {
    this.sources = sources ?? [claudeHistory(undefined, installed("claude")), codexHistory(undefined, installed("codex")), opencodeHistory(undefined, installed("acp:opencode")), piHistory(undefined, installed("acp:pi")), antigravityHistory()]
    this.state.counts = store.nativeCounts()
    this.state.sources = this.sources.map(s => ({ provider: s.provider, label: s.label, location: s.location, found: s.exists() }))
  }
  /** Incremental: only sessions whose file changed since the last run are re-read. */
  async refresh(): Promise<DiscoveryState> {
    if (this.state.running) return this.state
    this.state = { ...this.state, running: true, errors: {} }
    this.onChange()
    for (const source of this.sources) {
      if (!source.exists()) continue
      try {
        const { changed, removed } = await source.scan(this.store.nativeMtimes(source.provider))
        const sound = changed.flatMap(r => storable(r) ?? [])
        this.store.saveNative(sound)
        this.store.removeNativePaths(source.provider, removed)
        const left = changed.length - sound.length
        if (left) this.state.errors[source.provider] = left === 1 ? "1 conversation is not listed: its details could not be read." : `${left} conversations are not listed: their details could not be read.`
      } catch (err) {
        this.state.errors[source.provider] = (err as Error).message
      }
      this.state = { ...this.state, counts: this.store.nativeCounts() }
      this.onChange()
      await new Promise(r => setTimeout(r, 0)) // let the UI paint between sources
    }
    this.state = { ...this.state, running: false, lastRun: Date.now(), counts: this.store.nativeCounts() }
    this.onChange()
    return this.state
  }
  load(ref: NativeSessionRef, opts?: { tailOnly?: boolean }): Promise<Item[]> {
    const source = this.sources.find(s => s.provider === ref.provider)
    if (!source) return Promise.resolve([])
    return source.load(ref, opts)
  }
}
