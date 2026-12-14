import { describe, expect, test } from "bun:test"
import type { Item } from "../src/core/types"
import { keptFold, keptFor, keptLast, keptSome, sameAsLast, sameList, sameMap } from "../src/core/kept"
import { asksIn, delegations, hasAsks, latestPlan, outcomes, quietRows } from "../src/ui/kit/derive"
import { stretchRows } from "../src/ui/kit/stretch"
import { bestsBefore, conversationRows, repeatedRequests } from "../src/ui/transcript"

/** A reading that sums a list and counts how many entries it took in, to see where it went on from. */
function summing() {
  let steps = 0
  const sum = keptFold<{ v: number }, { total: number; seen: number[] }, { total: number; seen: number[] }>({
    start: () => ({ total: 0, seen: [] }),
    copy: s => ({ total: s.total, seen: [...s.seen] }),
    step: (s, e) => { steps++; s.total += e.v; s.seen.push(e.v) },
    end: s => s,
  })
  return { read: (all: Array<{ v: number }>) => { steps = 0; const r = sum(all, undefined); return { total: r.total, seen: r.seen, steps } } }
}
const plain = (all: Array<{ v: number }>) => ({ total: all.reduce((n, e) => n + e.v, 0), seen: all.map(e => e.v) })

describe("what is made from an entry is kept while the entry stands", () => {
  test("a value is made once for an object, and again for another", () => {
    let made = 0
    const words = keptFor((o: { text: string }) => { made++; return o.text.split(" ") })
    const a = { text: "one two" }
    expect(words(a)).toBe(words(a)); expect(made).toBe(1)
    expect(words({ text: "one two" })).toEqual(["one", "two"]); expect(made).toBe(2)
    // what an object gives may be nothing at all, and that is kept too
    let asked = 0
    const none = keptFor((_: object) => { asked++; return undefined })
    const o = {}
    none(o); none(o); expect(asked).toBe(1)
  })

  test("a reading of a list goes on from the entry that changed last", () => {
    const { read } = summing()
    const list = Array.from({ length: 1000 }, (_, i) => ({ v: i }))
    expect(read(list)).toEqual({ ...plain(list), steps: 1000 })
    // the same list again: only its last entry is gone over
    expect(read(list)).toEqual({ ...plain(list), steps: 1 })
    // the last entry is another one, as when a reply grows
    const grown = [...list.slice(0, -1), { v: 5000 }]
    expect(read(grown)).toEqual({ ...plain(grown), steps: 1 })
    // an entry more
    const more = [...grown, { v: 7 }]
    expect(read(more)).toEqual({ ...plain(more), steps: 2 })
    expect(read([...more.slice(0, -1), { v: 8 }]).steps).toBe(1)
  })

  test("where an earlier entry changed, the list got shorter or it is another list, the reading is whole again and right", () => {
    const { read } = summing()
    const list = Array.from({ length: 50 }, (_, i) => ({ v: i }))
    read(list); read(list)
    // an entry before the place kept
    const changed = [...list.slice(0, 10), { v: -1 }, ...list.slice(11)]
    expect(read(changed)).toEqual({ ...plain(changed), steps: 50 })
    // and from then on the place kept is that entry: what follows it is gone over, and nothing before it
    const again = [...changed.slice(0, -1), { v: 99 }]
    expect(read(again)).toEqual({ ...plain(again), steps: 40 })
    expect(read([...again.slice(0, -1), { v: 98 }]).steps).toBe(1)
    // shorter
    const short = again.slice(0, 20)
    expect(read(short)).toEqual({ ...plain(short), steps: 20 })
    // nothing in it
    expect(read([])).toEqual({ total: 0, seen: [], steps: 0 })
    // two lists that are read in turn keep their own places, by their first entries
    const other = Array.from({ length: 30 }, (_, i) => ({ v: i * 2 }))
    read(other); read(short); read(other)
    expect(read(short)).toEqual({ ...plain(short), steps: 1 })
    expect(read(other)).toEqual({ ...plain(other), steps: 1 })
  })

  test("a reading made from other answers than would be given now starts again", () => {
    let steps = 0
    const count = keptFold<{ v: number }, { n: number; by: number }, number, number>({
      start: by => ({ n: 0, by }), copy: s => ({ ...s }), holds: (s, by) => s.by === by,
      step: (s, e, _i, _all, by) => { steps++; s.n += e.v * by }, end: s => s.n,
    })
    const list = Array.from({ length: 20 }, () => ({ v: 1 }))
    expect(count(list, 2)).toBe(40); expect(count(list, 2)).toBe(40); expect(steps).toBe(21)
    steps = 0
    expect(count(list, 3)).toBe(60); expect(steps).toBe(20)
  })

  test("whether any entry is of a kind, the last that gives something, and the answer given last time", () => {
    const any = keptSome((e: { v: number }) => e.v < 0), last = keptLast((e: { v: number }) => (e.v % 2 ? `odd ${e.v}` : undefined))
    const list = [{ v: 2 }, { v: 3 }, { v: 4 }]
    expect([any(list), last(list)]).toEqual([false, "odd 3"])
    const next = [...list, { v: -5 }]
    expect([any(next), last(next)]).toEqual([true, "odd -5"])
    expect([any([]), last([])]).toEqual([false, undefined])
    const same = sameAsLast<object, Map<string, number>>(sameMap), key = {}
    const first = same(key, new Map([["a", 1]]))
    expect(same(key, new Map([["a", 1]]))).toBe(first)
    expect(same(key, new Map([["a", 2]]))).not.toBe(first)
    expect([sameList([1, 2], [1, 2]), sameList([1, 2], [1, 3]), sameList([1], [1, 2]), sameMap(new Map([["a", undefined]]), new Map([["b", undefined]]))]).toEqual([true, false, false, false])
  })
})

// ── the readings of a conversation, against the same reading made from nothing ──────────────────────────────────

/** Numbers that are the same at every run: a test that fails must fail again. */
function dice(seed: number) {
  let s = seed >>> 0
  const next = () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
  return { next, upTo: (n: number) => Math.floor(next() * n), pick: <T>(of: readonly T[]) => of[Math.floor(next() * of.length)]! }
}
const REPORT = "The agents you asked for have finished.\n\n## Sim Codex (codex): finished\nTask: write the tests\n\nAll 12 tests pass.\n\nThese are the helpers' own reports, not checked by anyone. Continue with the person's request."
const ASK = 'I will ask.\n\n<roguescientist-delegate agent="codex" model="m1">write the tests</roguescientist-delegate>'
const GO_ON = "Rogue Scientist keeps you working: your turn ended, and the goal is open. Nothing new has come in since your last turn, and the work goes on from where it stands now."
const LONG = (n: number) => `Compute you gave out stands unused: "agate" has local:${n} and ${n * 3} minutes of Kaggle left, and nothing of it has been asked for since the last time this was said to you, which was a while ago.`
let made = 0
/** One entry of a conversation, of the kinds that decide how its rows are grouped. */
function entry(d: ReturnType<typeof dice>, ts: number): Item {
  const id = `e${++made}`, kind = d.upTo(100)
  if (kind < 6) return { kind: "user", id, ts, text: "what did it find", source: "user" }
  if (kind < 12) return { kind: "user", id, ts, text: GO_ON, source: "collab", from: "Rogue Scientist" }
  if (kind < 16) return { kind: "user", id, ts, text: REPORT, source: "collab", from: "Rogue Scientist" }
  if (kind < 22) return { kind: "user", id, ts, text: LONG(d.upTo(4)), source: "collab", from: "Rogue Scientist" }
  if (kind < 26) return { kind: "user", id, ts, text: `Path "prism" asks you for compute: ${d.upTo(5)} more local cores`, source: "collab", from: "path prism" }
  if (kind < 40) return { kind: "assistant", id, ts, text: d.pick(["Done.\n\nMore words.", ASK, "", "Left it as it is."]) }
  if (kind < 46) return { kind: "reasoning", id, ts, text: d.pick(["Thinking about the next step.", "Reasoned for 3s\nThis model did not give the text of its reasoning."]) }
  if (kind < 52) return { kind: "notice", id, ts, level: d.pick(["info", "info", "warn"]), text: d.pick(["New best: row 12 of roguescientist-score.jsonl, score 22.07 (lower is better; it was 22.08, row 9). Written by GPT; the code it ran is saved.", "Goal: reach the best score", "Saved.", "Rogue Scientist keeps this agent working until the goal is reached."]) } as Item
  if (kind < 55) return { kind: "files", id, ts, text: "a.py\nb.py" } as Item
  if (kind < 59) return { kind: "tool", id, ts, tool: "TodoWrite", toolKind: "think", title: "plan", status: "ok", input: { todos: [{ content: "first", status: "completed" }, { content: "second", status: "pending" }] } } as Item
  const toolKind = d.pick(["exec", "exec", "exec", "read", "search", "edit"] as const), status = d.pick(["ok", "ok", "ok", "error", "running", "pending", "denied", "unreported"] as const)
  return { kind: "tool", id, ts, tool: toolKind, toolKind, title: d.pick(["ls -la", "roguescientist compute submit --name a --minutes 5 -- python a.py", "python train.py", "roguescientist compute"]), command: "ls -la", status, output: "ok" } as Item
}
/** The same entries as other objects: a reading of them has nothing kept to go on from. */
const fresh = (items: Item[]): Item[] => structuredClone(items)

describe("a conversation read from where it last stood is the conversation read from its first entry", () => {
  test("the rows, the stretches, the outcomes, the requests for help and the repeated messages, through every kind of change", () => {
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const d = dice(seed)
      let ts = 1_000_000, items: Item[] = [{ kind: "user", id: `first${seed}`, ts, text: "begin", source: "user" }]
      for (let round = 0; round < 260; round++) {
        const what = d.upTo(100)
        if (what < 55 || items.length < 3) items = [...items, entry(d, (ts += 60_000))]
        else if (what < 85) {
          // the last entry is made anew, as a reply that grows or a command that ends
          const last = items[items.length - 1]!
          const now = last.kind === "assistant" ? { ...last, text: last.text + " and more" } : last.kind === "tool" ? { ...last, status: "ok" } : { ...last }
          items = [...items.slice(0, -1), now as Item]
        } else if (what < 93) {
          // an earlier entry is made anew
          const at = 1 + d.upTo(items.length - 1), it = items[at]!
          items = [...items.slice(0, at), (it.kind === "tool" ? { ...it, status: "ok" } : { ...it }) as Item, ...items.slice(at + 1)]
        } else if (what < 97) items = items.slice(0, Math.max(2, items.length - 1 - d.upTo(3)))
        else items = [...items] // drawn again with nothing new
        // what is told from outside changes too: which turns have ended, which entry keeps its row
        const busy = d.upTo(3) === 0, ended = outcomes(items, busy, "/work"), plan = latestPlan(items)
        const lone = d.upTo(4) === 0 ? items[d.upTo(items.length)]!.id : undefined
        const alone = (id: string) => id === plan || id === lone
        const ends = d.upTo(6) === 0 ? new Set<string>() : new Set(ended.keys())
        const copy = fresh(items)
        const where = `seed ${seed}, round ${round}, ${items.length} entries`
        expect(outcomes(copy, busy, "/work"), where).toEqual(ended)
        expect(latestPlan(copy), where).toBe(plan)
        const rows = quietRows(items, alone, ends)
        expect(rows, where).toEqual(quietRows(copy, alone, ends))
        expect(stretchRows(rows), where).toEqual(stretchRows(quietRows(copy, alone, ends)))
        expect(conversationRows(items, 40, { alone, ends }), where).toEqual(conversationRows(copy, 40, { alone, ends }))
        expect(asksIn(items), where).toEqual(asksIn(copy)); expect(hasAsks(items), where).toBe(hasAsks(copy))
        expect(delegations(items, [], { nameOf: p => p, now: ts }), where).toEqual(delegations(copy, [], { nameOf: p => p, now: ts }))
        expect(repeatedRequests(items), where).toEqual(repeatedRequests(copy))
        expect(bestsBefore(items), where).toEqual(bestsBefore(copy))
      }
    }
  })

  test("while a reply grows, the rows of the turns before it are the very rows given last time", () => {
    const d = dice(11)
    let ts = 1_000_000, items: Item[] = [{ kind: "user", id: "first-stands", ts, text: "begin", source: "user" }]
    for (let i = 0; i < 400; i++) items.push(entry(d, (ts += 60_000)))
    items.push({ kind: "user", id: "ask-last", ts: (ts += 60_000), text: "and now", source: "user" }, { kind: "assistant", id: "reply-last", ts: (ts += 1000), text: "It", streaming: true } as Item)
    const ends = new Set(outcomes(items, true).keys())
    const before = quietRows(items, undefined, ends)
    const grown = [...items.slice(0, -1), { ...items[items.length - 1]!, text: "It goes on" } as Item]
    const after = quietRows(grown, undefined, ends)
    expect(after.length).toBe(before.length)
    // every row but the reply itself is the same object: a row that is given it is not drawn again
    expect(after.slice(0, -1).every((row, i) => row === before[i])).toBe(true)
    expect(after[after.length - 1]).not.toBe(before[before.length - 1])
    // and what the turns did and which messages repeat an earlier one are the maps given last time
    expect(outcomes(grown, true)).toBe(outcomes(items, true))
    expect(repeatedRequests(grown)).toBe(repeatedRequests(items))
    expect(asksIn(grown)).toBe(asksIn(items))
  })
})
