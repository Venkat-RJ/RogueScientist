/**
 * A value made from an object once and kept for as long as the object is.
 *
 * It is for what is read out of an entry of a conversation: an entry is never changed in place (reduceItems puts a
 * new one where one changes), so what was made from one stands for as long as that entry does. While a reply
 * streams, the conversation is a new list thirty times a second with one new entry in it, and whatever read every
 * entry anew at each of them (the words of every answer, the requests for sub agents in every answer) was most of
 * what Rogue Scientist did while an agent wrote: 80% of a processor for one agent in a run of 2,900 entries
 * (measured on a copy of the Santa 2026 run, 2026-12-14).
 */
export function keptFor<K extends object, V>(make: (from: K) => V): (from: K) => V {
  const kept = new WeakMap<K, V>()
  return from => {
    if (kept.has(from)) return kept.get(from) as V
    const made = make(from)
    kept.set(from, made)
    return made
  }
}

/**
 * How far two lists are the same from their start. Kept for the pair: a conversation is read by a dozen readings
 * (keptFold), each of which asks this of the same two lists, the one before a piece of a reply came and the one after.
 */
const alike = new WeakMap<object, { before: object; same: number }>()
function sameUpTo<T>(before: readonly T[], now: readonly T[]): number {
  if (before === now) return now.length
  const had = alike.get(now)
  if (had && had.before === before) return had.same
  let same = 0
  const n = Math.min(before.length, now.length)
  while (same < n && before[same] === now[same]) same++
  alike.set(now, { before, same })
  return same
}
/**
 * A reading of a list from its first entry to its last that goes on, the next time, from where the list still
 * stands as it was.
 *
 * A reply that streams makes the conversation a new list at each part of it, and all its entries but the last are
 * the very same objects. A reading that began at the first entry each time (which steps are one row, which rows are
 * one stretch) did thousands of entries of work for one that changed. Here the state of a reading is kept as it
 * was just before the first entry that differed from the list read before, so the next reading does the entries
 * from there on only.
 *
 * What is kept is a shortcut and never the answer: where an entry before the kept place has changed, where the
 * list is shorter than that place, or where `holds` says the state was made from other answers than would be given
 * now, the reading starts at the first entry. The readings of one list are kept by its first entry, so two
 * conversations do not take each other's place.
 *
 * `step` may change the state it is given. `copy` gives a state that later steps do not change. `end` is given the
 * state after the last entry, and may change it.
 */
export function keptFold<T extends object, S, R, W = undefined>(how: {
  start: (given: W) => S
  step: (state: S, entry: T, at: number, all: readonly T[], given: W) => void
  copy: (state: S) => S
  end: (state: S, all: readonly T[], given: W) => R
  holds?: (state: S, given: W) => boolean
}): (all: readonly T[], given: W) => R {
  const kept = new WeakMap<T, { all: readonly T[]; at: number; state: S }>()
  return (all, given) => {
    const first = all[0]
    if (first === undefined) return how.end(how.start(given), all, given)
    const had = kept.get(first)
    // how far the list is the one read before
    const same = had ? sameUpTo(had.all, all) : 0
    // the state is kept before the first entry that differed, and never past the last entry: that one changes next
    const keepAt = Math.min(had ? same : all.length - 1, all.length - 1)
    const goesOn = !!had && had.at <= keepAt && (!how.holds || how.holds(had.state, given))
    let state = goesOn ? how.copy(had!.state) : how.start(given)
    let keep: S | undefined
    for (let i = goesOn ? had!.at : 0; i < all.length; i++) {
      if (i === keepAt) keep = goesOn && i === had!.at ? had!.state : how.copy(state)
      how.step(state, all[i]!, i, all, given)
    }
    kept.set(first, { all, at: keepAt, state: keep as S })
    return how.end(state, all, given)
  }
}

/** Whether a list has an entry of a kind, asked of the entries from the one that changed last on (keptFold). */
export function keptSome<T extends object>(is: (entry: T) => boolean): (all: readonly T[]) => boolean {
  const read = keptFold<T, { any: boolean }, boolean>({ start: () => ({ any: false }), copy: s => ({ any: s.any }), step: (s, entry) => { if (!s.any && is(entry)) s.any = true }, end: s => s.any })
  return all => read(all, undefined)
}
/** What the last entry that gives something gives, asked of the entries from the one that changed last on (keptFold). */
export function keptLast<T extends object, V>(of: (entry: T) => V | undefined): (all: readonly T[]) => V | undefined {
  const read = keptFold<T, { last: V | undefined }, V | undefined>({ start: () => ({ last: undefined }), copy: s => ({ last: s.last }), step: (s, entry) => { const v = of(entry); if (v !== undefined) s.last = v }, end: s => s.last })
  return all => read(all, undefined)
}

/**
 * What was given last time for the same key, where the new one holds the very same things: what is made from it
 * (a memo that depends on it, a row that is given it) is then not made again.
 */
export function sameAsLast<K extends object, V extends object>(alike: (a: V, b: V) => boolean): (key: K, value: V) => V {
  const last = new WeakMap<K, V>()
  return (key, value) => {
    const had = last.get(key)
    if (had !== undefined && (had === value || alike(had, value))) return had
    last.set(key, value)
    return value
  }
}
/** Two maps with the same keys and the very same value at each. */
export function sameMap<K, V>(a: ReadonlyMap<K, V>, b: ReadonlyMap<K, V>): boolean {
  if (a.size !== b.size) return false
  for (const [k, v] of a) if (b.get(k) !== v || (v === undefined && !b.has(k))) return false
  return true
}
/** Two lists with the very same entry at each place. */
export function sameList<T>(a: readonly T[], b: readonly T[]): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}
