/**
 * Topic-based change notification. The UI subscribes to exactly the slices it
 * shows ("session:abc", "workspace", "attention" …), so a token streaming into
 * one pane never re-renders the rest of the app.
 */
export class Bus {
  private versions = new Map<string, number>()
  private listeners = new Map<string, Set<() => void>>()
  private pending = new Set<string>()
  private timer: ReturnType<typeof setTimeout> | undefined

  version(topic: string) { return this.versions.get(topic) ?? 0 }
  subscribe(topic: string, fn: () => void) {
    let set = this.listeners.get(topic)
    if (!set) this.listeners.set(topic, (set = new Set()))
    set.add(fn)
    return () => { set!.delete(fn) }
  }
  /** Notify now. */
  emit(topic: string) {
    this.versions.set(topic, this.version(topic) + 1)
    for (const fn of [...(this.listeners.get(topic) ?? [])]) fn()
  }
  /** Coalesce bursts (streaming deltas) into one notification per frame. */
  emitSoon(topic: string, delay = 33) {
    this.pending.add(topic)
    this.timer ??= setTimeout(() => {
      this.timer = undefined
      const topics = [...this.pending]
      this.pending.clear()
      for (const t of topics) this.emit(t)
    }, delay)
  }
}
