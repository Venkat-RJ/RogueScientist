import { describe, expect, test } from "bun:test"
import { writeFileSync } from "node:fs"
import { join } from "node:path"
import { readScoreFile } from "../src/board/judge"
import { averageGroups, bigramVectors, centerVectors, clampedCut, lsaVectors, noveltyLine, spaceHead, spaceOf, spaceSummaryLines, termsOf, withoutSettings, type SpacePoint } from "../src/board/space"
import { groupsOf } from "../src/board/lines"
import { collectSpacePoints, heldToFileOrder } from "../src/collab/space"
import { setShare } from "../src/compute/share"
import { SCORE_FILE } from "../src/core/name"
import { decodeVector, embedTexts, encodeVector, normalizeVector, resolveEmbedBackend, type EmbedBackend } from "../src/providers/embed"
import { Store } from "../src/store/db"
import { hexRgb, rasterDots } from "../src/ui/kit/raster"
import { CLOUD_FROM, cloudFrom, embeddedOf, newBestGlow, pointAt, scoreColor, scoreFloor, shortName, spaceMap, vectorsFor } from "../src/ui/kit/space-view"
import { approachesOf, headSpans, lately, mapCards, shortNames, yieldRows } from "../src/ui/kit/space-parts"
import { drawTerritory, territoriesOf, territoryRows } from "../src/ui/kit/space-territory"
import { barsAxis, drawNovelty, drawScale, noveltySaid, noveltySeries, scoreBars } from "../src/ui/kit/space-charts"
import { bestSteps, shownSteps, stepGains, stepRows, stepsSaid } from "../src/ui/kit/space-time"
import { MOST_ZOOM, WHOLE, bestBefore, cellAt, hoverLines, hoverRows, keepView, panBy, placeAt, pointNear, shownCount, toView, viewOn, zoomAt } from "../src/ui/kit/space-zoom"
import { checkList, checkSpace, hybridSimilarity, ownParts, vectorSimilarity, withoutNames, wordsSimilarity } from "../src/board/space-check"
import { tempDir } from "./helpers"

describe("semantic embedding client (providers/embed.ts)", () => {
  test("normalizes, encodes/decodes float32 vectors, deduplicates, caches in SQLite, and handles errors cleanly", async () => {
    const v = normalizeVector([3, 4])!
    expect(v[0]).toBeCloseTo(0.6, 5)
    expect(v[1]).toBeCloseTo(0.8, 5)
    const round = decodeVector(encodeVector(v))!
    expect(round[0]).toBeCloseTo(0.6, 5)
    expect(round[1]).toBeCloseTo(0.8, 5)

    const dir = tempDir("rs-embed-")
    const store = new Store(join(dir, "test.db"))
    const backend: EmbedBackend = {
      id: "mock", baseUrl: "http://mock.local/v1", model: "mock-embed", dimensions: 4, label: "mock-embed (4d)", cacheKey: "mock:4",
    }
    let calls = 0
    const fakeFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      calls++
      const body = JSON.parse(String(init?.body ?? "{}")) as { input: string[] }
      const data = body.input.map((t, index) => ({
        index,
        embedding: t.includes("tree") ? [1, 0, 0, 0] : [0, 1, 0, 0],
      }))
      return new Response(JSON.stringify({ data }), { status: 200, headers: { "Content-Type": "application/json" } })
    }) as typeof fetch

    try {
      // First call deduplicates identical inputs and caches in SQLite
      const first = await embedTexts(["tree model", "tree model", "neural net"], { backend, store, ask: fakeFetch })
      expect(calls).toBe(1)
      expect(first?.label).toBe("mock-embed (4d)")
      expect(first?.fetched).toBe(2)
      expect(first?.cached).toBe(0)
      expect(first?.vectors[0]?.[0]).toBeCloseTo(1, 5)
      expect(first?.vectors[1]?.[0]).toBeCloseTo(1, 5)
      expect(first?.vectors[2]?.[1]).toBeCloseTo(1, 5)

      // Second call hits SQLite cache with 0 network requests
      const second = await embedTexts(["tree model", "neural net"], { backend, store, ask: fakeFetch })
      expect(calls).toBe(1)
      expect(second?.fetched).toBe(0)
      expect(second?.cached).toBe(2)

      // Network failure on uncached text returns undefined cleanly
      const failFetch = (async () => new Response("rate limit", { status: 429 })) as unknown as typeof fetch
      const failed = await embedTexts(["never seen before"], { backend, store, ask: failFetch })
      expect(failed).toBeUndefined()
    } finally {
      store.close()
    }
  })
})

describe("exploration space math (board/space.ts)", () => {
  test("the quick grouping joins exactly as the slow one does", () => {
    // a deterministic spread of points on a plane, their distances scaled under 1
    let seed = 7
    const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648 }
    for (const n of [2, 5, 30, 90]) {
      const xy = Array.from({ length: n }, () => [rnd(), rnd()] as const)
      const d = xy.map(a => xy.map(b => Math.hypot(a[0] - b[0], a[1] - b[1]) / 1.5))
      for (const cut of [0.05, 0.15, 0.3, 0.6]) expect(averageGroups(n, (i, j) => d[i]![j]!, cut)).toEqual(groupsOf(d, cut))
    }
  })

  test("a research path's tries are one group however its notes read, and the lead's notes are grouped by their words", () => {
    // Santa: half the tries of a path fell outside the group of most of its tries, and the tries made 472 groups
    const t0 = 1_700_000_000_000
    const pts: SpacePoint[] = []
    const add = (text: string, path: string, sessionId?: string) => pts.push({ id: `p${pts.length}`, kind: "attempt", text, note: text, ts: t0 + pts.length * 1000, row: pts.length + 1, score: 0.5 + pts.length / 1000, path, ...(sessionId ? { sessionId } : {}), agent: "codex-cli" })
    // one path, its notes each about its settings, with hardly a word in common
    for (const words of ["round two cooling slower seeds widened", "pair table lookahead deeper eliminate moves", "start chain table rebuilt larger", "closing merge with newer files spliced"]) add(`rr-moves: ${words}`, "rr-moves", "s-rr")
    // the lead: two kinds of work, two notes of each
    add("Lead merge of builder lines from three paths into one file", "lead")
    add("Lead merge of builder lines from four paths into one file", "lead")
    add("Fresh programs against a matched control on eight cores", "lead")
    add("Fresh programs against a matched control on sixteen cores", "lead")
    const sp = spaceOf(pts, { goal: "max" })
    expect(new Set(sp.basinOf.slice(0, 4)).size).toBe(1)
    expect(sp.basinOf[4]).toBe(sp.basinOf[5])
    expect(sp.basinOf[6]).toBe(sp.basinOf[7])
    expect(sp.basinOf[4]).not.toBe(sp.basinOf[6])
    expect(sp.basinOf[4]).not.toBe(sp.basinOf[0])
    expect(sp.basins).toHaveLength(3)
  })

  test("the lead's merges are one group, whichever paths each one names", () => {
    // Santa: 229 merges by the lead made 36 groups, parted by the names of the paths each took from (2026-12-17)
    const t0 = 1_700_000_000_000
    const pts: SpacePoint[] = []
    const add = (text: string, path: string, sessionId?: string) => pts.push({ id: `p${pts.length}`, kind: "attempt", text, note: text, ts: t0 + pts.length * 1000, row: pts.length + 1, score: 0.5 + pts.length / 1000, path, ...(sessionId ? { sessionId } : {}), agent: "codex-cli" })
    // made-up words, a name and a method to each of 20 paths, with no word in common
    const syl = ["ka", "lo", "mi", "ru", "te", "so", "vi", "pa", "ne", "do", "zu", "fe"]
    const word = (k: number, salt: number) => syl[k % 12]! + syl[(k * 7 + salt) % 12]! + syl[(k * 5 + salt * 3) % 12]! + "x"
    const names = Array.from({ length: 20 }, (_, k) => `${word(k, 1)}-${word(k, 2)}`)
    names.forEach((name, k) => add(`${name}: ${word(k, 3)} ${word(k, 4)} ${word(k, 5)}`, name, `s-${k}`))
    // 30 merges by the lead, each of the files of three paths, named with what each tried
    const merges: number[] = []
    for (let m = 0; m < 30; m++) {
      const from = [0, 7, 14].map(j => (m * 3 + j) % 20)
      merges.push(pts.length)
      add(`Lead merge after ${names[from[0]!]} ended: shortest program of merged best, ${from.map(k => `${names[k]} ${word(k, 3)}`).join(", ")}; replayed by check`, "lead")
    }
    const sp = spaceOf(pts, { goal: "max" })
    expect(new Set(merges.map(i => sp.basinOf[i])).size).toBe(1)
    // and no path is drawn into it
    names.forEach((_, k) => expect(sp.basinOf[k]).not.toBe(sp.basinOf[merges[0]!]))
  })

  test("in a run too large to group exactly, alike notes far from every landmark still make one group", () => {
    // On the Santa run, 1,537 distinct notes made 1,058 groups, 944 of them of one note, though half the notes had
    // another within 0.45: a note far from every landmark started a group of its own, alike or not (2026-12-17).
    const t0 = 1_700_000_000_000, D = 400
    const oneHot = (k: number, noise = 0) => { const v = new Array<number>(D).fill(0); v[k] = 1; if (noise) v[(k + 1) % D] = noise; return normalizeVector(v)! }
    const pts: SpacePoint[] = [], vectors: Float32Array[] = []
    const add = (text: string, v: Float32Array) => { pts.push({ id: `p${pts.length}`, kind: "attempt", text, note: text, ts: t0 + pts.length * 1000, row: pts.length + 1, score: 0.5, path: "p", agent: "codex-cli" }); vectors.push(v) }
    for (let k = 0; k < 300; k++) add(`unlike note ${k}`, oneHot(k))
    // twenty alike notes, before the latest notes, where the landmarks picked by spread never reach
    for (let k = 0; k < 20; k++) add(`ridge regression on lagged weekly sales, variant ${k}`, oneHot(399, 0.02 + k * 0.004))
    for (let k = 300; k < 340; k++) add(`unlike note ${k}`, oneHot(k))
    const sp = spaceOf(pts, { goal: "max", vectors, spaceLabel: "test (400d)" })
    const alike = new Set(sp.basinOf.slice(300, 320))
    expect(alike.size).toBe(1)
    expect(sp.basins).toHaveLength(341)
  })

  test("groups semantically identical attempts via dense vectors, tracks novelty drop, and measures per-model diversity", () => {
    const t0 = 1_700_000_000_000
    const pts: SpacePoint[] = [
      { id: "r1", kind: "attempt", text: "LightGBM with OOF target encoding", note: "LightGBM + OOF target encoding", ts: t0 + 1000, row: 1, score: 0.81, path: "gbdt", agent: "codex-cli", model: "gpt-6.2" },
      { id: "r2", kind: "attempt", text: "gradient boosted trees with mean encoding", note: "GBDT + mean encoding", ts: t0 + 2000, row: 2, score: 0.84, isNewBest: true, path: "gbdt", agent: "codex-cli", model: "gpt-6.2" },
      { id: "r3", kind: "attempt", text: "simulated annealing cooling schedule", note: "simulated annealing schedule", ts: t0 + 3000, row: 3, score: 0.86, isNewBest: true, path: "sa", agent: "google", model: "gemini-4" },
      { id: "r4", kind: "attempt", text: "LightGBM tuned depth 6 target encoding", note: "LightGBM depth 6", ts: t0 + 4000, row: 4, score: 0.83, path: "gbdt", agent: "codex-cli", model: "gpt-6.2" },
      { id: "r5", kind: "attempt", text: "LightGBM tuned depth 7 target encoding", note: "LightGBM depth 7", ts: t0 + 5000, row: 5, score: 0.82, path: "gbdt", agent: "codex-cli", model: "gpt-6.2" },
      { id: "i1", kind: "idea", text: "Fourier periodic spline regression", note: "Fourier spline idea", ts: t0 + 6000, path: "spline", agent: "claude-cli", model: "claude-opus" },
    ]
    // Dense unit vectors: r1, r2, r4, r5 are all near [1,0,0]; r3 is [0,1,0]; i1 is [0,0,1]
    const vectors = [
      normalizeVector([0.99, 0.05, 0])!,
      normalizeVector([0.98, 0.10, 0])!,
      normalizeVector([0.02, 0.99, 0])!,
      normalizeVector([0.99, 0.04, 0])!,
      normalizeVector([0.99, 0.03, 0])!,
      normalizeVector([0.00, 0.02, 1])!,
    ]

    const sp = spaceOf(pts, { goal: "max", vectors, spaceLabel: "gemini-embedding-001 (256d)" })
    expect(sp.spaceLabel).toBe("gemini-embedding-001 (256d)")
    expect(sp.basins).toHaveLength(3)
    // r1 and r2 have zero word overlap, yet dense embeddings place them in the same basin
    expect(sp.basinOf[0]).toBe(sp.basinOf[1])
    expect(sp.basinOf[0]).toBe(sp.basinOf[3])
    expect(sp.basinOf[0]).toBe(sp.basinOf[4])
    // r3 (simulated annealing) and i1 (Fourier spline) are each in their own distinct basin
    expect(sp.basinOf[2]).not.toBe(sp.basinOf[0])
    expect(sp.basinOf[5]).not.toBe(sp.basinOf[0])
    expect(sp.basinOf[5]).not.toBe(sp.basinOf[2])

    // Dense vectors can change the map but the word comparison reaching the lead is stable.
    expect(sp.novelty[2]!).toBeGreaterThan(0.8)
    expect(sp.novelty).toEqual(spaceOf(pts).novelty)
    expect(sp.novelty[3]!).toBeLessThan(sp.novelty[2]!)
    expect(sp.novelty[4]!).toBeLessThan(0.05)
    expect(noveltyLine(sp)).toContain("came close to an earlier try")

    // Model diversity: all 3 models visited unique basins
    expect(sp.models).toHaveLength(3)
    const gemini = sp.models.find(m => m.model === "gemini-4")!
    expect(gemini.uniqueBasins).toBe(1)
    expect(gemini.crossModelNovelty!).toBeGreaterThan(0.8)
    expect(spaceHead(sp)).toContain("5 attempts and 1 idea in 3 groups")
    expect(spaceSummaryLines(sp).join("\n")).toContain("By model:")
  })

  test("while the answer for a new point is on its way, the last answer keeps the map laid out by it", () => {
    const t0 = 1_700_000_000_000
    const pts: SpacePoint[] = [
      { id: "r1", kind: "attempt", text: "LightGBM with OOF target encoding", note: "a", ts: t0 + 1000, row: 1, score: 0.81, path: "gbdt", agent: "codex-cli" },
      { id: "r2", kind: "attempt", text: "gradient boosted trees with mean encoding", note: "b", ts: t0 + 2000, row: 2, score: 0.84, path: "gbdt", agent: "codex-cli" },
      { id: "r3", kind: "attempt", text: "simulated annealing cooling schedule", note: "c", ts: t0 + 3000, row: 3, score: 0.86, path: "sa", agent: "google" },
    ]
    const vectors = [normalizeVector([0.99, 0.05, 0])!, normalizeVector([0.98, 0.1, 0])!, normalizeVector([0.02, 0.99, 0])!]
    const kept = embeddedOf("3", pts.map(p => p.text), vectors)
    expect(vectorsFor(pts, "3", kept)).toBe(vectors)
    expect(vectorsFor(pts, "3", undefined)).toBeUndefined()

    // a fourth row is written; the service has not answered for it yet
    const more: SpacePoint[] = [...pts, { id: "r4", kind: "attempt", text: "LightGBM tuned depth 6", note: "d", ts: t0 + 4000, row: 4, score: 0.83, path: "gbdt", agent: "codex-cli" }]
    const carried = vectorsFor(more, "4", kept)!
    expect(carried.slice(0, 3)).toEqual(vectors)
    expect(carried[3]).toBeUndefined()
    const sp = spaceOf(more, { goal: "max", vectors: carried, spaceLabel: "gemini-embedding-001 (256d)" })
    expect(sp.spaceLabel).toBe("gemini-embedding-001 (256d)")
    // r1 and r2 share no word, so only the embedding puts them in one basin
    expect(sp.basinOf[0]).toBe(sp.basinOf[1])
  })

  test("clampedCut prevents merging totally unrelated items and prevents splitting near-duplicates", () => {
    const unrelated = [
      [0, 0.95, 0.98, 0.99],
      [0.95, 0, 0.97, 1.0],
      [0.98, 0.97, 0, 0.96],
      [0.99, 1.0, 0.96, 0],
    ]
    expect(clampedCut(unrelated)).toBe(0.65)

    const duplicates = [
      [0, 0.05, 0.08, 0.12],
      [0.05, 0, 0.07, 0.10],
      [0.08, 0.07, 0, 0.09],
      [0.12, 0.10, 0.09, 0],
    ]
    expect(clampedCut(duplicates)).toBe(0.20)
  })

  test("landmark MDS scales deterministically past 250 unique texts", () => {
    const pts: SpacePoint[] = Array.from({ length: 260 }, (_, i) => ({
      id: `p${i}`,
      kind: "attempt" as const,
      text: i % 2 === 0 ? `gradient boosting fold variant alpha_${i} trees` : `neural network cosine schedule beta_${i} layers`,
      note: `trial ${i}`,
      ts: 1000 + i * 100,
      row: i + 1,
      score: 0.7 + (i % 20) * 0.01,
      isNewBest: i === 19,
      path: i % 2 === 0 ? "gbdt" : "mlp",
      agent: i % 2 === 0 ? "codex-cli" : "claude-cli",
    }))
    const a = spaceOf(pts, { goal: "max" })
    const b = spaceOf(pts, { goal: "max" })
    expect(a.points).toHaveLength(260)
    expect(a.at).toEqual(b.at)
    expect(a.basins.length).toBeGreaterThanOrEqual(2)
    expect(a.at.every(([x, y]) => x >= 0 && x <= 1 && y >= 0 && y <= 1)).toBe(true)
  })

  test("scales to 10,000+ attempts with Datashader cloud and separable KDE in under a second", () => {
    const templates = [
      "temporal LightGBM with out-of-fold target encoding depth",
      "Fourier seasonal spline basis + ridge regression harmonics",
      "deep tabular MLP with batch norm and cosine decay layer",
      "isotonic temperature calibration rank average across families",
      "Huber robust generalized additive model winsorized quantile",
    ]
    const agents = ["google", "google", "codex-cli", "claude-cli", "nvidia"]
    const pts: SpacePoint[] = Array.from({ length: 10_000 }, (_, i) => {
      const k = i % templates.length
      return {
        id: `r${i}`, kind: "attempt" as const,
        text: `${templates[k]} ${i % 17} seed ${i}`,
        note: `${templates[k]} #${i}`,
        ts: 1000 + i * 10, row: i + 1,
        score: 0.78 + k * 0.012 + (i % 50) * 0.0005,
        isNewBest: i === 49 || i === 499 || i === 4999 || i === 9999,
        path: `path-${k}`, agent: agents[k]!, model: `m-${k}`,
      }
    })
    const t0 = performance.now()
    const sp = spaceOf(pts, { goal: "max" })
    const tSpace = performance.now() - t0
    expect(sp.points).toHaveLength(10_000)
    expect(sp.basins.length).toBeGreaterThanOrEqual(3)
    expect(tSpace).toBeLessThan(2000)

    const palette = {
      bg: hexRgb("#14171d"), muted: hexRgb("#7d8590"), agent: hexRgb("#58a6ff"),
      good: hexRgb("#3fb950"), warn: hexRgb("#d29922"), accent: hexRgb("#bc8cff"), ring: hexRgb("#ffffff"),
    }
    const t1 = performance.now()
    const { dots, cloud, trails, edges, field, frame } = spaceMap(sp, { colorMode: "score", showTrails: true, chosenBasin: 0, radius: 5, palette })
    expect(cloud).toHaveLength(10_000)
    // Salient foreground stays compact (never 10,000 overlapping discs)
    expect(dots.length).toBeLessThan(200)
    const rgba = rasterDots({ width: 320, height: 320, background: palette.bg, pad: 12, dots, cloud, trails, edges, field, frame })
    const tRender = performance.now() - t1
    expect(rgba.byteLength).toBe(320 * 320 * 4)
    expect(tRender).toBeLessThan(1000)
  })
})

describe("session collector and Analytics UI kit (collab/space.ts, ui/kit/space-view.ts)", () => {
  test("with many new bests, only those that moved past much of the run, and the latest, shine on the map", () => {
    // the Santa run had 597 new bests in 1,277 tries, and every one glowed alike: the map was one green blob (2026-12-17)
    const t0 = 1_700_000_000_000
    const pts: SpacePoint[] = []
    const add = (score: number, isNewBest = false) => pts.push({ id: `p${pts.length}`, kind: "attempt", text: `try ${pts.length % 7} of a search`, note: "a try", ts: t0 + pts.length * 1000, row: pts.length + 1, score, ...(isNewBest ? { isNewBest } : {}), path: "p", agent: "codex-cli" })
    add(1000) // a sample file, scored first
    add(500, true) // a step past the sixty tries below
    for (let k = 0; k < 60; k++) add(600 + k * 5)
    for (let k = 1; k <= 30; k++) add(500 - k, true) // thirty steps, each past nothing
    const sp = spaceOf(pts, { goal: "min" })
    const glow = newBestGlow(sp)
    expect(glow[1]).toBe(1)
    expect(glow[pts.length - 1]).toBe(1)
    expect(glow.every(g => g >= 0 && g <= 1)).toBe(true)
    expect(glow.filter(g => g >= 0.5)).toHaveLength(2)
    expect(glow.filter((g, i) => pts[i]!.isNewBest && g > 0 && g < 0.2)).toHaveLength(29)
    const palette = {
      bg: hexRgb("#14171d"), muted: hexRgb("#7d8590"), agent: hexRgb("#58a6ff"),
      good: hexRgb("#3fb950"), warn: hexRgb("#d29922"), accent: hexRgb("#bc8cff"), ring: hexRgb("#ffffff"),
    }
    const { dots } = spaceMap(sp, { colorMode: "score", showTrails: false, chosenBasin: 0, radius: 4, palette })
    expect(pts.filter(p => p.isNewBest)).toHaveLength(31)
    expect(dots.filter(d => d.star)).toHaveLength(2)
    expect(dots.filter(d => (d.glow ?? 0) >= 0.45)).toHaveLength(2)
  })

  test("a first score far from all the rest does not leave every dot the colour of the best", () => {
    // Santa: 1,490,379 first, 124,512 best, nearly all under 200,000, and every dot was green (2026-12-17)
    const t0 = 1_700_000_000_000
    const pts: SpacePoint[] = []
    const add = (score: number) => pts.push({ id: `p${pts.length}`, kind: "attempt", text: `try ${pts.length % 5}`, note: "a try", ts: t0 + pts.length * 1000, row: pts.length + 1, score, path: "p", agent: "codex-cli" })
    add(1000)
    for (let k = 0; k < 99; k++) add(200 - k) // 200 down to 102
    add(100)
    const sp = spaceOf(pts, { goal: "min" })
    const floor = scoreFloor(sp)!
    expect(floor).toBeGreaterThanOrEqual(190); expect(floor).toBeLessThanOrEqual(200)
    const palette = { bg: hexRgb("#14171d"), muted: hexRgb("#7d8590"), agent: hexRgb("#58a6ff"), good: hexRgb("#3fb950"), warn: hexRgb("#d29922"), accent: hexRgb("#bc8cff"), ring: hexRgb("#ffffff") }
    const { field } = spaceMap(sp, { colorMode: "score", showTrails: false, chosenBasin: 0, radius: 4, palette })
    const mid = pts.findIndex(p => p.score === 150)
    // the try halfway between the floor and the best has the colour halfway along the scale, not that of the best
    expect(field.kernels[mid]!.color).toEqual(scoreColor(150, floor, 100, "min"))
    expect(field.kernels[mid]!.color).not.toEqual(scoreColor(100, floor, 100, "min"))
    expect(field.kernels[0]!.color).toEqual(scoreColor(floor, floor, 100, "min")) // the far start: the lowest colour
  })

  test("a row stands where the score file has it, not at the time an agent wrote on it", () => {
    // Santa: a path wrote 18:05 on a row written at 11:03, and its new best stood among later and better ones, as a
    // step back from 124,523 to 129,157 (2026-12-17)
    expect(heldToFileOrder([100, 200, 900, 300, Number.NaN, 400])).toEqual([100, 200, 200, 300, 300, 400])
    expect(heldToFileOrder([Number.NaN, 500, 600])).toEqual([500, 500, 600])
    const dir = tempDir("rs-space-order-")
    const store = new Store(join(dir, "test.db"))
    try {
      store.saveSession({ id: "lead1", title: "Lead", provider: "claude-cli", model: "claude-opus-5-5", cwd: dir, origin: "roguescientist", status: "working", createdAt: 1000, updatedAt: 2000, space: "laboratory" })
      const at = (h: number) => new Date(Date.UTC(2026, 11, 12, h)).toISOString()
      writeFileSync(join(dir, SCORE_FILE), [
        JSON.stringify({ score: 1000, goal: "min", name: "length", note: "first file", time: at(9) }),
        JSON.stringify({ score: 900, note: "shorter by a merge", time: at(10) }),
        JSON.stringify({ score: 800, path: "swap", note: "swapped helpers", time: at(18) }),
        JSON.stringify({ score: 700, note: "merged again", time: at(12) }),
      ].join("\n") + "\n")
      const collected = collectSpacePoints(store, "lead1", readScoreFile(dir))
      const sp = spaceOf(collected.points, { goal: collected.goal })
      expect(bestSteps(sp).map(i => sp.points[i]!.score)).toEqual([1000, 900, 800, 700])
      // where Rogue Scientist saw a row, that is its time
      const seen = new Map([[1, Date.UTC(2026, 11, 12, 9)], [2, Date.UTC(2026, 11, 12, 10)], [3, Date.UTC(2026, 11, 12, 11)], [4, Date.UTC(2026, 11, 12, 12)]])
      const told = collectSpacePoints(store, "lead1", readScoreFile(dir), { seen })
      expect(told.points.find(p => p.row === 3)!.ts).toBe(Date.UTC(2026, 11, 12, 11))
    } finally {
      store.close()
    }
  })

  test("collects attempts, enriches terse notes with latest idea, preserves ideas, and renders all 3 tabs within width", () => {
    const dir = tempDir("rs-space-ui-")
    const store = new Store(join(dir, "test.db"))
    try {
      store.saveSession({ id: "lead1", title: "Lead", provider: "claude-cli", model: "claude-opus-5-5", cwd: dir, origin: "roguescientist", status: "working", createdAt: 1000, updatedAt: 2000, space: "laboratory" })
      store.saveSession({ id: "p1", title: "↳ gbdt · trees", provider: "google", model: "gemini-4-flash", cwd: dir, origin: "roguescientist", status: "working", createdAt: 1500, updatedAt: 2500, parentId: "lead1", space: "laboratory" })
      store.saveSession({ id: "p2", title: "↳ mlp · neural", provider: "codex-cli", model: "gpt-6.2", cwd: dir, origin: "roguescientist", status: "idle", createdAt: 1600, updatedAt: 2600, parentId: "lead1", space: "laboratory" })
      setShare(store, "p1", { lead: "lead1", path: "gbdt", machines: [{ id: "local", cores: 4 }], at: 1500 })
      setShare(store, "p2", { lead: "lead1", path: "mlp", machines: [{ id: "local", cores: 4 }], at: 1600 })
      store.set("ideas:lead1", [
        { from: "p1", path: "gbdt", agent: "google", text: "out-of-fold target encoding on temporal splits", at: 1550 },
        { from: "p2", path: "mlp", agent: "codex-cli", text: "cosine learning rate decay on residual MLP", at: 1650 },
      ])

      writeFileSync(join(dir, SCORE_FILE), [
        JSON.stringify({ score: 0.80, goal: "max", name: "auc", note: "baseline", time: new Date(1200).toISOString() }),
        JSON.stringify({ score: 0.84, path: "gbdt", note: "v2", time: new Date(1700).toISOString() }),
        JSON.stringify({ score: 0.82, path: "mlp", note: "cosine decay residual MLP", time: new Date(1800).toISOString() }),
        JSON.stringify({ retracts: 3, note: "folded leak" }),
      ].join("\n") + "\n")

      const read = readScoreFile(dir)!
      const collected = collectSpacePoints(store, "lead1", read)
      expect(collected.goal).toBe("max")
      // 3 attempt rows (retraction directive itself is not a standalone point) + 2 ideas = 5 points
      expect(collected.points).toHaveLength(5)
      const gbdtRow = collected.points.find(p => p.row === 2)!
      // Terse note "v2" is enriched with the path's latest idea for semantic embedding
      expect(gbdtRow.text).toContain("out-of-fold target encoding")
      expect(gbdtRow.agent).toBe("google")
      expect(gbdtRow.sessionId).toBe("p1")
      const retractedRow = collected.points.find(p => p.row === 3)!
      expect(retractedRow.excluded).toBe(true)

      const sp = spaceOf(collected.points, { goal: collected.goal })
      const palette = {
        bg: hexRgb("#111318"), muted: hexRgb("#888c94"), agent: hexRgb("#4c8df6"),
        good: hexRgb("#3fb950"), warn: hexRgb("#d29922"), accent: hexRgb("#a371f7"), ring: hexRgb("#ffffff"),
      }

      for (const colorMode of ["score", "model", "basin"] as const) {
        const { dots, trails } = spaceMap(sp, { colorMode, showTrails: true, chosenBasin: 0, pickedIndex: 1, radius: 4, palette })
        expect(dots).toHaveLength(sp.points.length)
        expect(trails.length).toBeGreaterThanOrEqual(1)
        const rgba = rasterDots({ width: 120, height: 120, background: palette.bg, dots, trails, pad: 8 })
        expect(rgba.byteLength).toBe(120 * 120 * 4)
      }

      // Hit-test finds point 0 at its exact projected pixel
      const [px0, py0] = sp.at[0]!
      const hit = pointAt(sp, 8 + px0 * 104, 8 + (1 - py0) * 104, 120, 120, 10, 8)
      expect(hit).toBeDefined()

      // every box beside the map keeps its rows within its width, narrow and wide
      const ap = approachesOf(sp), ter = territoriesOf(sp, ap)
      for (const w of [44, 68, 108]) {
        for (const rows of [stepRows(sp, w, 8), yieldRows(sp, ap, w, 8), territoryRows(ter, ap, w)]) {
          expect(rows.length).toBeGreaterThan(0)
          for (const r of rows) expect(Bun.stringWidth(r.parts.map(p => p.t).join(""))).toBeLessThanOrEqual(w)
        }
      }
      const head = headSpans(sp, ap, 3000).map(s => s.t).join("")
      expect(head).toStartWith("3 tries")
      expect(head).toContain("2 ideas")
      expect(head).toContain("best 0.84")
    } finally {
      store.close()
    }
  })
})

// A run of `n` attempts by three models over four ideas, each idea tried again with other settings, the best
// climbing now and then: new bests marked as the record marks them (the first score is none).
function longRun(n: number): SpacePoint[] {
  const ideas = ["gradient boosted trees with target encoding", "deep tabular MLP with cosine decay", "periodic Fourier spline ridge", "isotonic calibration of probabilities"]
  const who = [{ agent: "claude-cli", model: "claude-opus-5-5" }, { agent: "google", model: "gemini-4-flash" }, { agent: "codex-cli", model: "gpt-6.2" }]
  const t0 = 1_700_000_000_000
  let best: number | undefined
  return Array.from({ length: n }, (_, i) => {
    const score = 0.7 + ((i * 37) % 100) / 1000 + (i / n) * 0.1
    const isNewBest = best !== undefined && score > best
    if (best === undefined || score > best) best = score
    const note = `${ideas[i % 4]}, depth ${i % 7}, seed ${i}`
    return { id: `r${i + 1}`, kind: "attempt" as const, text: note, note, ts: t0 + i * 1000, row: i + 1, score, path: `path-${i % 4}`, ...who[i % 3]!, ...(isNewBest ? { isNewBest: true } : {}) }
  })
}

describe("zoom, names over the map, hover and how the best was reached (ui/kit/space-zoom.ts, ui/kit/space-time.ts)", () => {
  const palette = {
    bg: hexRgb("#14171d"), muted: hexRgb("#7d8590"), agent: hexRgb("#58a6ff"),
    good: hexRgb("#3fb950"), warn: hexRgb("#d29922"), accent: hexRgb("#bc8cff"), ring: hexRgb("#ffffff"),
  }

  test("the wheel zooms round the pointer, a drag moves, and the view stays on the map", () => {
    const v = zoomAt(WHOLE, 0.3, 0.7, 4)
    expect(v.side).toBeCloseTo(0.25, 6)
    // the place under the pointer stays under it
    const [fx, fy] = toView(v, 0.3, 0.7)
    expect(fx).toBeCloseTo(0.3, 6)
    expect(fy).toBeCloseTo(0.7, 6)
    // zooming out past the whole map is the whole map, and so is a drag of it
    expect(zoomAt(v, 0.5, 0.5, 1 / 8)).toEqual(WHOLE)
    expect(panBy(WHOLE, 0.3, 0.3)).toEqual(WHOLE)
    // no nearer than MOST_ZOOM, and a drag far off keeps the middle of the view on the map
    expect(zoomAt(WHOLE, 0.5, 0.5, 10_000).side).toBeCloseTo(1 / MOST_ZOOM, 9)
    const far = panBy(v, -50, 50)
    expect(far.x + far.side / 2).toBeLessThanOrEqual(1)
    expect(far.y + far.side / 2).toBeGreaterThanOrEqual(0)
    expect(keepView({ x: 0, y: 0, side: 3 })).toEqual(WHOLE)
  })

  test("zoomed in on a cloud of 2,000 tries, the few in view are each a dot, and nothing is drawn off the view", () => {
    const sp = spaceOf(longRun(2000), { goal: "max" })
    const whole = spaceMap(sp, { colorMode: "score", showTrails: true, chosenBasin: 0, radius: 4, palette })
    expect(whole.cloud).toHaveLength(2000)
    expect(whole.shown).toBe(2000)

    const [x, y] = sp.at[1500]!
    const view = keepView({ side: 0.02, x: x - 0.01, y: y - 0.01 })
    const near = spaceMap(sp, { colorMode: "score", showTrails: true, chosenBasin: 0, radius: 4, palette, view })
    expect(near.shown).toBe(shownCount(sp, view))
    expect(near.shown).toBeGreaterThan(0)
    expect(near.shown).toBeLessThanOrEqual(CLOUD_FROM)
    expect(near.cloud).toBeUndefined()
    expect(near.dots).toHaveLength(near.shown)
    for (const d of near.dots) for (const v of [d.x, d.y]) { expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(1) }
    // zoomed in, more than CLOUD_FROM in view are still each a dot: the tries of a pile stand apart
    const pile = keepView({ side: 0.1, x: x - 0.05, y: y - 0.05 })
    const some = spaceMap(sp, { colorMode: "score", showTrails: false, chosenBasin: 0, radius: 4, palette, view: pile })
    expect(some.shown).toBeGreaterThan(CLOUD_FROM)
    expect(some.shown).toBeLessThanOrEqual(cloudFrom(pile))
    expect(some.cloud).toBeUndefined()
    expect(some.dots).toHaveLength(some.shown)
    for (const t of near.trails) for (const [tx, ty] of t.points) { expect(tx).toBeGreaterThanOrEqual(0); expect(ty).toBeLessThanOrEqual(1) }
    for (const e of near.edges) for (const v of [...e.from, ...e.to]) { expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(1) }
    // pointing at the place of the try finds it, through the view
    const [fx, fy] = toView(view, x, y)
    const found = pointNear(sp, view, fx, fy, 0.05)
    expect(found).toBeDefined()
    expect(sp.basinOf[found!]).toBe(sp.basinOf[1500])
  })

  test("the names over the map: the best four approaches and the one chosen, inside the map, apart, numbered by their best", () => {
    const kinds = ["gradient boosted trees", "deep tabular network", "Fourier spline ridge", "isotonic calibration", "random forest bagging",
      "k nearest neighbours", "logistic regression", "support vector machine", "naive Bayes counts"]
    const many = spaceOf(kinds.flatMap((k, i) => [0, 1, 2].map(j => ({ id: `m${i}-${j}`, kind: "attempt" as const, text: k, note: k, ts: 1_700_000_000_000 + (i * 3 + j) * 1000, row: i * 3 + j + 1, score: 0.7 + i / 100 + j / 1000, path: `p${i}`, sessionId: `s${i}`, agent: "codex-cli", model: "gpt-6.2" }))), { goal: "max" })
    const ap = approachesOf(many)
    expect(ap.list).toHaveLength(kinds.length)
    const f = { cols: 120, rows: 40, pw: 1200, ph: 800, pad: 20 }
    const cards = mapCards(many, WHOLE, f, ap)
    expect(cards.map(k => k.number)).toEqual([1, 2, 3, 4])
    // 1 holds the best of the run, and its card says its number and its name
    expect(ap.list[0]!.best).toBe(many.bestScore!)
    expect(cards[0]!.text).toBe(`  1  ${ap.list[0]!.name} `)
    for (const k of cards) {
      expect(k.col).toBeGreaterThanOrEqual(0)
      expect(k.col + k.w).toBeLessThanOrEqual(f.cols)
      expect(k.row).toBeGreaterThanOrEqual(0)
      expect(k.row).toBeLessThan(f.rows)
    }
    // no card over another, nor on the row next to one where their columns meet, also where the map is too small for them to keep away
    const apart = (cs: typeof cards) => {
      for (const a of cs) for (const b of cs) {
        if (a === b || Math.abs(a.row - b.row) > 1) continue
        expect(a.col + a.w < b.col || b.col + b.w < a.col).toBe(true)
      }
    }
    apart(cards)
    const crowded = mapCards(many, WHOLE, { cols: 60, rows: 5, pw: 600, ph: 100, pad: 10 }, ap)
    expect(crowded).toHaveLength(4)
    apart(crowded)
    // the approach chosen is named whatever its place
    const last = ap.list.at(-1)!
    expect(mapCards(many, WHOLE, f, ap, { chosen: last.basin }).some(k => k.basin === last.basin)).toBe(true)
    // zoomed onto one approach, its name is there and those out of view are not
    const sp = spaceOf(longRun(1200), { goal: "max" })
    const spAp = approachesOf(sp), top = spAp.list[0]!
    const view = viewOn(sp, top.members)
    const zoomed = mapCards(sp, view, { cols: 60, rows: 30, pw: 600, ph: 600, pad: 20 }, spAp)
    expect(zoomed.some(k => k.basin === top.basin)).toBe(true)
    for (const k of zoomed) { expect(k.x).toBeGreaterThanOrEqual(0); expect(k.x).toBeLessThanOrEqual(1) }
    // a place in the view and the character over it go both ways
    const [col, row] = cellAt(0.25, 0.75, f)
    const [bx, by] = placeAt(col, row, f)
    expect(Math.abs(bx - 0.25)).toBeLessThan(0.03)
    expect(Math.abs(by - 0.75)).toBeLessThan(0.05)
  })

  test("what the pointer says of a try: who and when, its note, its novelty, the try it is close to, and how it stood", () => {
    const pts = longRun(40)
    const sp = spaceOf(pts, { goal: "max" })
    const before = bestBefore(sp)
    const firstBest = sp.points.findIndex(p => p.isNewBest)
    const lines = hoverLines(sp, firstBest, before, 1_700_000_100_000)
    expect(lines).toHaveLength(3)
    expect(lines[0]).toContain(`#${sp.points[firstBest]!.row}`)
    expect(lines[1]).toBe(sp.points[firstBest]!.note)
    expect(lines[2]).toContain("a new best")
    const below = sp.points.findIndex((p, i) => i > 0 && before[i] !== undefined && p.score! < before[i]!)
    expect(hoverLines(sp, below, before)[2]).toContain("below the best at the time")
    expect(hoverLines(sp, 0, before)[2]).toContain("the first score of the run")
    expect(hoverLines(sp, below, before)[2]).toMatch(/novelty \d\.\d\d/)
    // a try above the best before it that the record does not count says so, as the board does
    const quiet = spaceOf(pts.map((q, i) => (i === firstBest ? { ...q, isNewBest: undefined } : q)), { goal: "max" })
    const said = hoverLines(quiet, firstBest, bestBefore(quiet))[2]!
    expect(said).toContain("within the noise, so not a new best")
    expect(said).not.toContain("a new best,")
    // in a narrow map the box folds its lines rather than cut them: every fact is still there, at a dot
    const long = [lines[0]!, `${lines[1]!} with a much longer account of the features and the folds it used`, lines[2]!]
    const rows = hoverRows(long, 30)
    for (const r of rows) expect(Bun.stringWidth(r.text)).toBeLessThanOrEqual(30)
    expect(rows.filter(r => r.line === 1).length).toBeGreaterThan(1)
    expect(rows.filter(r => r.line === 1).length).toBeLessThanOrEqual(3)
    const words = (t: string) => t.replace(/·/g, " ").split(/\s+/).filter(Boolean)
    expect(words(rows.filter(r => r.line === 2).map(r => r.text).join(" "))).toEqual(words(lines[2]!))
  })

  test("how the best was reached: the first score then each new best; too many for the room, the first, the latest and those that moved it most", () => {
    const sp = spaceOf(longRun(300), { goal: "max" })
    const steps = bestSteps(sp)
    expect(steps[0]).toBe(0)
    expect(steps.slice(1).every(i => sp.points[i]!.isNewBest)).toBe(true)
    expect(steps.length).toBe(1 + sp.points.filter(p => p.isNewBest).length)
    const room = 5
    const rows = stepRows(sp, 90, room)
    expect(rows.length).toBeLessThanOrEqual(room)
    // the headings, and no time of day nor step number, at the owner's pick (2026-12-17)
    expect(rows[0]!.parts[0]!.t.split(/\s{2,}/)).toEqual(["Score", "Moved", "By", "What was tried"])
    if (steps.length > room - 1) expect(stepsSaid(sp, room)).toContain("that moved it most")
    expect(rows.at(-1)!.pointIndex).toBe(steps.at(-1))
    expect(rows[1]!.parts.map(p => p.t).join("")).toContain("(the first score)")
    for (const r of rows) expect(Bun.stringWidth(r.parts.map(p => p.t).join(""))).toBeLessThanOrEqual(90)
    // in every room: never more rows than the room, no step twice, the latest last, and no count below one
    for (let r = 2; r <= steps.length + 2; r++) {
      const got = stepRows(sp, 90, r)
      expect(got.length).toBeLessThanOrEqual(r)
      const idx = got.flatMap(g => (g.pointIndex !== undefined ? [g.pointIndex] : []))
      expect(new Set(idx).size).toBe(idx.length)
      expect(idx.at(-1)).toBe(steps.at(-1))
      // in the order they came, and those between the first and the latest moved the best more than any left out
      expect(idx).toEqual(steps.filter(i => idx.includes(i)))
      const gains = new Map(steps.map((i, k) => [i, stepGains(sp, steps)[k]!] as const))
      const middle = idx.slice(1, -1), left = steps.slice(1, -1).filter(i => !idx.includes(i))
      if (r >= 4 && middle.length && left.length) expect(Math.min(...middle.map(i => gains.get(i)!))).toBeGreaterThanOrEqual(Math.max(...left.map(i => gains.get(i)!)))
      if (r >= steps.length + 1) expect(idx).toEqual(steps)
    }
  })

  test("how the best was reached shows the big drops, not the last small ones", () => {
    // Santa: the seven latest of 597 steps moved the best by 24, from a start of 1,490,379 (2026-12-17)
    const t0 = 1_700_000_000_000
    const scores = [1000, 500, 490, 200, 199, 198, 197, 196]
    const pts: SpacePoint[] = scores.map((score, k) => ({ id: `r${k}`, kind: "attempt", text: `try ${k} of the packing`, note: `try ${k}`, ts: t0 + k * 60_000, row: k + 1, score, path: "lead", agent: "codex-cli", ...(k ? { isNewBest: true } : {}) }))
    const sp = spaceOf(pts, { goal: "min" })
    expect(shownSteps(sp, 4).map(i => sp.points[i]!.score)).toEqual([1000, 500, 200, 196])
    const rows = stepRows(sp, 90, 5)
    expect(stepsSaid(sp, 5)).toBe("7 new bests, the 2 that moved it most")
    expect(rows.slice(1).map(r => r.parts[1]!.t.trim())).toEqual(["", "-500", "-290", "-1"])
    // where the best of the run is a try within the noise of the new best before it, a last row says so
    const noisy = spaceOf([...pts, { id: "r9", kind: "attempt", text: "try 9 of the packing", note: "try 9", ts: t0 + 9 * 60_000, row: 9, score: 195.9, path: "lead", agent: "codex-cli" }], { goal: "min" })
    const said = stepRows(noisy, 90, 6)
    expect(said.at(-1)!.parts.map(p => p.t).join("")).toContain("within the noise of the new best before it, so not a new best")
    expect(said.length).toBeLessThanOrEqual(6)
  })

  test("a group's name keeps the agent's words and leaves off the settings a sweep changes", () => {
    expect(withoutSettings("OOF target encoding on year-split folds, depth 5, rate 0.03, seed 48213")).toBe("OOF target encoding on year-split folds")
    expect(withoutSettings("XGBoost depth 5 with pairwise feature interactions")).toBe("XGBoost depth 5 with pairwise feature interactions")
    expect(withoutSettings("lr=0.1, wd 0.01")).toBe("lr=0.1, wd 0.01")
    expect(withoutSettings("LightGBM baseline, lr=0.05")).toBe("LightGBM baseline")
  })
})

// A try of a run: `who` names the path (with its conversation) or the lead (none), the model's maker by its agent.
function tryOf(k: number, note: string, score: number, who: { path?: string; agent: string }, extra: Partial<SpacePoint> = {}): SpacePoint {
  return { id: `t${k}`, kind: "attempt", text: note, note, ts: 1_700_000_000_000 + k * 60_000, row: k + 1, score, agent: who.agent, path: who.path ?? "", ...(who.path ? { sessionId: `s-${who.path}` } : {}), ...extra }
}
/** The record's new bests: each try that beat every one before it, the first left out. */
function marked(pts: SpacePoint[], goal: "min" | "max"): SpacePoint[] {
  let best: number | undefined
  return pts.map(p => {
    const better = p.score !== undefined && best !== undefined && (goal === "min" ? p.score < best : p.score > best)
    if (p.score !== undefined && (best === undefined || better)) best = p.score
    return better ? { ...p, isNewBest: true } : p
  })
}
const textOf = (r: { parts: Array<{ t: string }> }) => r.parts.map(p => p.t).join("")

describe("approaches, Information yield, Model territory and the charts (ui/kit/space-parts.ts, space-territory.ts, space-charts.ts)", () => {
  const A = { path: "greedy", agent: "claude-cli" }, B = { path: "beam", agent: "codex-cli" }, LEAD = { agent: "claude-cli" }

  test("the lead's merges stand apart from the approaches, which are numbered by their best", () => {
    // Santa: the lead's merges of the paths' files held the best, and the work in them is the paths' (2026-12-17)
    const pts = marked([
      ...[100, 98, 96, 94, 90].map((v, k) => tryOf(k, "greedy tour of the reindeer stables by nearest chimney", v, A)),
      ...[99, 95, 91, 88, 85].map((v, k) => tryOf(5 + k, "beam search over sleigh routes with pruned frontier", v, B)),
      ...[82, 81, 80].map((v, k) => tryOf(10 + k, "Lead merge of the paths' files, best of each puzzle", v, LEAD)),
    ], "min")
    const sp = spaceOf(pts, { goal: "min" })
    const ap = approachesOf(sp)
    expect(ap.merges.tries).toBe(3)
    expect(ap.merges.best).toBe(80)
    expect(ap.list.map(a => [a.number, a.best])).toEqual([[1, 85], [2, 90]])
    for (const a of ap.list) for (const i of a.members) expect(sp.points[i]!.note).not.toContain("merge")
    expect(headSpans(sp, ap, Date.now()).map(s => s.t).join("")).toContain("2 approaches")

    // a try that is no merge stays in an approach, though it lands in the group of the merges, where they are the most
    const near = marked([...pts, tryOf(13, "Lead check of the paths' files, best of each puzzle", 83, LEAD)], "min")
    const sp2 = spaceOf(near, { goal: "min" })
    const check = sp2.points.findIndex(p => p.note.startsWith("Lead check"))
    const mergeAt = sp2.points.findIndex(p => p.note.startsWith("Lead merge"))
    expect(sp2.basinOf[check]).toBe(sp2.basinOf[mergeAt]!)
    const ap2 = approachesOf(sp2)
    expect(ap2.merges.tries).toBe(3)
    expect(ap2.list.some(a => a.members.includes(check))).toBe(true)
    // every try is in one approach or in the merges
    expect(ap2.list.reduce((n, a) => n + a.attempts, 0) + ap2.merges.tries).toBe(sp2.attempts)
  })

  test("an approach is said short, and two that would read alike each say their next words too", () => {
    expect(shortName("Lead merge: no public program used; files of three paths")).toBe("Lead merge: no public program used")
    expect(shortName("OOF target encoding (year folds)")).toBe("OOF target encoding")
    expect(shortNames(["Simulated annealing: geometric cooling", "Simulated annealing: parallel tempering", "Beam search: wide"]))
      .toEqual(["Simulated annealing: geometric cooling", "Simulated annealing: parallel tempering", "Beam search: wide"])
    expect(shortNames(["Simulated annealing: geometric cooling", "Beam search: wide"])).toEqual(["Simulated annealing", "Beam search: wide"])
  })

  test("Information yield: what each approach gained in the last quarter of the run, the most first, and how many had no tries there", () => {
    // 40 tries: the last quarter begins at the 31st
    const pts: SpacePoint[] = []
    for (let k = 0; k < 30; k++) pts.push(k % 2 ? tryOf(k, "beam search over sleigh routes with pruned frontier", 70, B) : tryOf(k, "greedy tour of the reindeer stables by nearest chimney", 50, A))
    for (let k = 30; k < 40; k++) pts.push(k % 2 ? tryOf(k, "integer programme of the gift packing with cuts", 60, { path: "ilp", agent: "google" }) : tryOf(k, "greedy tour of the reindeer stables by nearest chimney", 50 - (k - 28), A))
    const sp = spaceOf(marked(pts, "min"), { goal: "min" })
    const ap = approachesOf(sp)
    const greedy = ap.list.find(a => a.name.startsWith("greedy"))!, ilp = ap.list.find(a => a.name.startsWith("integer"))!
    expect(lately(sp, greedy.members)).toEqual({ tries: 5, gain: 10 })
    // begun in the last quarter, an approach gains from its own first score
    expect(lately(sp, ilp.members)).toEqual({ tries: 5, gain: 0 })
    const rows = yieldRows(sp, ap, 98, 10).map(textOf)
    expect(rows[0]).toContain("greedy tour")
    expect(rows[0]!).toEndWith("-10 in 5 tries")
    expect(rows[0]).toContain("▆".repeat(16))
    expect(rows[1]).toContain("integer programme")
    expect(rows[1]!).toEndWith("flat in 5 tries")
    expect(rows.at(-1)).toBe("     1 of 3 approaches had no tries in the last quarter.")
    // in too few rows, the most gained first and what is left out counted; never wider than the room
    expect(yieldRows(sp, ap, 98, 3).map(textOf)).toEqual([rows[0]!, rows[1]!, "     1 of 3 approaches had no tries in the last quarter."])
    expect(yieldRows(sp, ap, 98, 2).map(textOf)).toEqual([rows[0]!, rows[1]!])
    expect(yieldRows(sp, ap, 98, 1).map(textOf)).toEqual([rows[0]!])
    for (const w of [30, 40, 60, 98]) for (const r of yieldRows(sp, ap, w, 10)) expect(Bun.stringWidth(textOf(r))).toBeLessThanOrEqual(w)
  })

  test("Information yield counts the approaches as the page head does: the merges' line is no approach, and an approach of ideas alone is one", () => {
    // Santa run sr2: the head said 32 approaches and the yield 33 with no tries, the lead's merges counted as one more
    const pts: SpacePoint[] = []
    for (let k = 0; k < 30; k++) pts.push(k % 3 === 0 ? tryOf(k, "Lead merge of the paths' files, best of each puzzle", 40 - k / 10, LEAD) : k % 3 === 1 ? tryOf(k, "greedy tour of the reindeer stables by nearest chimney", 50, A) : tryOf(k, "beam search over sleigh routes with pruned frontier", 70, B))
    for (let k = 30; k < 40; k++) pts.push(tryOf(k, "integer programme of the gift packing with cuts", 60 - (k - 30), { path: "ilp", agent: "google" }))
    pts.push({ id: "i1", kind: "idea", text: "Fourier periodic spline regression of the chimney heights", note: "Fourier periodic spline regression of the chimney heights", ts: 1_700_000_000_000 + 41 * 60_000, path: "spline", agent: "claude-cli" })
    const sp = spaceOf(marked(pts, "min"), { goal: "min" })
    const ap = approachesOf(sp)
    expect(ap.merges.tries).toBe(10)
    expect(ap.list.some(a => a.attempts === 0)).toBe(true)
    const all = ap.list.length
    expect(headSpans(sp, ap, Date.now()).map(s => s.t).join("")).toContain(`${all} approaches`)
    const rows = yieldRows(sp, ap, 98, 10).map(textOf)
    // one approach has tries in the last quarter; every other, the one of ideas alone too, had none, and the merges are no approach
    expect(rows.filter(r => /\d+ in \d+ tr|flat in|no score in|first score/.test(r))).toHaveLength(1)
    expect(rows.at(-1)).toBe(`     ${all - 1} of ${all} approaches had no tries in the last quarter.`)
  })

  test("Information yield shows an approach tried in the last quarter without a score, and does not count it among those with no tries", () => {
    // Santa run sr2: 17 of the 19 tries of the last quarter had no score, and the panel said every approach had none
    const pts: SpacePoint[] = []
    for (let k = 0; k < 30; k++) pts.push(k % 2 ? tryOf(k, "beam search over sleigh routes with pruned frontier", 70 - k / 10, B) : tryOf(k, "greedy tour of the reindeer stables by nearest chimney", 50 - k / 10, A))
    for (let k = 30; k < 40; k++) pts.push(k % 2 ? tryOf(k, "beam search over sleigh routes with pruned frontier", 60, B) : { ...tryOf(k, "greedy tour of the reindeer stables by nearest chimney", 0, A), score: undefined, excluded: k === 30, excludedWhy: k === 30 ? "failed" : undefined })
    const sp = spaceOf(marked(pts, "min"), { goal: "min" })
    const ap = approachesOf(sp)
    const rows = yieldRows(sp, ap, 98, 10).map(textOf)
    const greedy = rows.find(r => r.includes("greedy tour"))
    expect(greedy).toBeDefined()
    expect(greedy!).toEndWith("no score in 5 tries")
    expect(rows.find(r => r.includes("beam search"))!).toEndWith("in 5 tries")
    expect(rows.some(r => r.includes("had no tries"))).toBe(false)
    // where the columns are few, said short
    expect(yieldRows(sp, ap, 30, 10).map(textOf).find(r => r.includes("no score"))!).toEndWith("no score")
  })

  test("Information yield does not say a try whose score was taken back as a try with no score", () => {
    const pts: SpacePoint[] = []
    for (let k = 0; k < 30; k++) pts.push(k % 2 ? tryOf(k, "beam search over sleigh routes with pruned frontier", 70 - k / 10, B) : tryOf(k, "greedy tour of the reindeer stables by nearest chimney", 50 - k / 10, A))
    for (let k = 30; k < 40; k++) pts.push(k === 30
      ? { ...tryOf(k, "greedy tour of the reindeer stables by nearest chimney", 0, A), score: undefined, excluded: true, excludedWhy: "taken back: wrong file" }
      : tryOf(k, "beam search over sleigh routes with pruned frontier", 60 - k / 10, B))
    const sp = spaceOf(marked(pts, "min"), { goal: "min" })
    const rows = yieldRows(sp, approachesOf(sp), 98, 10).map(textOf)
    expect(rows.some(r => r.includes("greedy tour"))).toBe(false)
    expect(rows.some(r => r.includes("1 of 2 approaches had no tries"))).toBe(true)
  })

  test("Information yield says what results from outside moved in the last quarter, on a line of their own", () => {
    // Santa run sr2: the one score of the last quarter came from outside, and the panel showed no row at all
    const O = { agent: "claude-cli" }
    const pts: SpacePoint[] = []
    for (let k = 0; k < 30; k++) pts.push(k === 20 ? tryOf(k, "public frontier of the gift routes, per puzzle", 30, O, { outside: true }) : tryOf(k, "greedy tour of the reindeer stables by nearest chimney", 50 - k / 10, A))
    for (let k = 30; k < 40; k++) pts.push(k === 34 || k === 38 ? tryOf(k, "public frontier of the gift routes, per puzzle", k === 34 ? 27 : 26, O, { outside: true }) : { ...tryOf(k, "greedy tour of the reindeer stables by nearest chimney", 0, A), score: undefined })
    const sp = spaceOf(marked(pts, "min"), { goal: "min" })
    const ap = approachesOf(sp)
    const rows = yieldRows(sp, ap, 98, 10).map(textOf)
    const outside = rows.find(r => r.includes("Results from outside"))
    expect(outside).toBeDefined()
    // measured against the best from outside before the last quarter: 30 to 26
    expect(outside!).toEndWith("-4 in 2 tries")
    expect(outside!).toContain("▆".repeat(16))
    // the approaches gain only by scores made here
    expect(lately(sp, ap.list.flatMap(a => a.members))).toEqual({ tries: 0, gain: 0 })
    // the first score from outside, in the last quarter, has nothing before it to gain on
    const alone = spaceOf(marked(pts.filter(p => !p.outside || p.score === 27), "min"), { goal: "min" })
    expect(yieldRows(alone, approachesOf(alone), 98, 10).map(textOf).find(r => r.includes("Results from outside"))!).toEndWith("first score only")
  })

  test("Model territory names the approaches it counts apart from those of the page head", () => {
    // Santa run sr2: "More than one maker tried 1 of 18 approaches" beside 32 approaches at the head of the page
    const pts = marked([
      ...[100, 98, 96].map((v, k) => tryOf(k, "greedy tour of the reindeer stables by nearest chimney", v, A)),
      ...[99, 95].map((v, k) => tryOf(3 + k, "greedy tour of the reindeer stables by nearest chimney", v, { agent: "codex-cli" })),
      ...[91, 88].map((v, k) => tryOf(5 + k, "beam search over sleigh routes with pruned frontier", v, B)),
    ], "min")
    const sp = spaceOf([...pts, { id: "i1", kind: "idea", text: "Fourier periodic spline regression of the chimney heights", note: "Fourier periodic spline regression of the chimney heights", ts: 1_700_000_000_000 + 9 * 60_000, path: "spline", agent: "claude-cli" }], { goal: "min" })
    const ap = approachesOf(sp)
    const t = territoriesOf(sp, ap)
    expect(t.reached).toBe(2)
    expect(t.shared).toBe(1)
    expect(ap.list.length).toBeGreaterThan(t.reached)
    const rows = territoryRows(t, ap, 90).map(textOf)
    expect(rows).toContain("Of the 2 approaches the agents tried, 1 had tries by more than one maker.")
    // no number of approaches said bare beside the one at the head of the page
    expect(rows.some(r => /\d+ approach(es)?\b(?! the agents tried)/.test(r))).toBe(false)
  })

  test("Model territory: each maker's exclusive approaches are independent of display coordinates", () => {
    const pts = marked([
      ...[100, 98, 96, 94].map((v, k) => tryOf(k, "greedy tour of the reindeer stables by nearest chimney", v, A)),
      ...[99, 95, 91, 88].map((v, k) => tryOf(4 + k, "beam search over sleigh routes with pruned frontier", v, B)),
    ], "min")
    const sp = spaceOf(pts, { goal: "min" })
    const ap = approachesOf(sp)
    // Claude's tries in one corner, GPT's in the other: no cell is shared
    const apart = { ...sp, at: sp.points.map((_, i) => (i < 4 ? [0.1 + i * 0.02, 0.1] as const : [0.85 + (i - 4) * 0.02, 0.9] as const)) }
    const t = territoriesOf(apart, ap)
    expect(t.list.map(x => [x.name, x.tries])).toEqual([["Claude", 4], ["GPT", 4]])
    expect(t.list.map(x => x.bests)).toEqual([3, 2])
    expect(t.shared).toBe(0)
    expect(t.own[0]! + t.own[1]!).toBe(t.reached)
    const rows = territoryRows(t, ap, 70).map(textOf)
    expect(rows[0]!.split(/\s{2,}/)).toEqual(["Maker", "Tries", "New bests", "Own share", "Approaches"])
    expect(rows).toContain("Own share counts approaches tried only by that maker.")
    expect(rows).toContain("No approach was tried by more than one maker.")
    // Putting two distinct methods at the same pixel cannot change their ownership.
    const together = territoriesOf({ ...sp, at: sp.points.map(() => [0.5, 0.5] as const) }, ap)
    expect(together.shared).toBe(0)
    expect(together.own).toEqual([1, 1])
    const repeated = spaceOf(Array.from({ length: 501 }, (_, k) => tryOf(k, "identical method", 1, k ? A : B)))
    const shared = territoriesOf(repeated, approachesOf(repeated))
    expect(shared.shared).toBe(1)
    expect(shared.own).toEqual([0, 0])
    // a run of one maker says so
    const one = spaceOf(pts.slice(0, 4), { goal: "min" })
    expect(territoryRows(territoriesOf(one, approachesOf(one)), approachesOf(one), 70).map(textOf)).toContain("Every try was by Claude.")
    // in a narrow place the columns at the right give way, and no row is wider than the room
    for (const w of [24, 40, 70]) for (const r of territoryRows(t, ap, w)) expect(Bun.stringWidth(textOf(r))).toBeLessThanOrEqual(w)
    // and a line wider than the room goes on at its words on the next row, none of them lost
    const narrow = territoryRows(t, ap, 30).map(textOf)
    expect(narrow.join(" ").replace(/\s+/g, " ")).toContain("Own share counts approaches tried only by that maker.")
    // the picture: Claude's colour where its tries are, the page's where no try is
    const px = drawTerritory(apart, t, 100, 100, true, [0, 0, 0])
    expect(px.byteLength).toBe(100 * 100 * 4)
    const at = (x: number, y: number) => [px[(y * 100 + x) * 4]!, px[(y * 100 + x) * 4 + 1]!, px[(y * 100 + x) * 4 + 2]!]
    const box = { left: 4, size: 92 }
    const [r, g] = at(Math.round(box.left + 0.12 * box.size), Math.round(box.left + 0.9 * box.size))
    expect(r).toBeGreaterThan(g!)
    expect(at(50, 50)).toEqual([0, 0, 0])
  })

  test("where the scores landed and how new the tries were", () => {
    const sp = spaceOf(longRun(400), { goal: "max" })
    const bars = scoreBars(sp, 72)
    const inBars = bars.n.reduce((a, b) => a + b, 0)
    expect(bars.scored).toBe(400)
    // the bars begin at the score 95 of every 100 tries beat
    expect(inBars).toBe(bars.scored)
    expect(bars.to).toBe(sp.bestScore!)
    const axis = barsAxis(bars, 40)
    expect(Bun.stringWidth(axis)).toBe(40)
    expect(axis).toEndWith(`★ ${String(sp.bestScore)}`.replace(/(\.\d*?)0+$/, "$1"))
    const nov = noveltySeries(sp)
    expect(nov.novel).toHaveLength(sp.attempts)
    expect(nov.line).toHaveLength(sp.attempts)
    for (const v of [nov.first, nov.last]) { expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(1) }
    expect(noveltySaid(nov)).toMatch(/^like an earlier try: \d+% at first, \d+% lately$/)
    // where the chart is narrow the line is said shorter, never cut: both shares stay
    const shares = noveltySaid(nov).match(/\d+%/g)!
    for (let w = 24; w <= 50; w++) {
      const said = noveltySaid({ ...nov, first: 1, last: 1 }, w)
      expect(Bun.stringWidth(said)).toBeLessThanOrEqual(w)
      expect(said.match(/100%/g)).toHaveLength(2)
      expect(noveltySaid(nov, w).match(/\d+%/g)).toEqual(shares)
    }
    // the line is the mean of each try and its neighbours, ten to a side here (400 tries make a reach of ten)
    for (const k of [0, 3, 200, 399]) {
      const near = nov.novel.slice(Math.max(0, k - 10), k + 11)
      expect(nov.line[k]!).toBeCloseTo(near.reduce((a, b) => a + b, 0) / near.length, 9)
    }
    // the scale of the colours under the map is drawn in a row of two pixels too, where the terminal shows no pictures
    const scale = drawScale(sp, 12, 2, [0, 0, 0])
    expect([...scale].filter((v, k) => k % 4 !== 3 && v > 0).length).toBeGreaterThan(0)
  })

  test("how new the tries were, after a run of 200,000 tries, in a moment", () => {
    // only what the chart reads of a space: the tries, their novelty and the cut
    const n = 200_000
    const long = { points: Array.from({ length: n }, () => ({ kind: "attempt" })), novelty: Array.from({ length: n }, (_, k) => (k * 7919 % 1000) / 1000), cut: 0.3 } as unknown as Parameters<typeof noveltySeries>[0]
    const t0 = performance.now()
    const nov = noveltySeries(long)
    const pic = drawNovelty(nov, 0.3, 600, 200, true, { bg: [0, 0, 0], border: [60, 60, 60], muted: [140, 140, 140], good: [0, 200, 0], line: [80, 160, 255] })
    // window by window the line took two seconds here, and a dot and a stroke to every try 160 ms more
    expect(performance.now() - t0).toBeLessThan(150)
    expect(pic.length).toBe(600 * 200 * 4)
    expect(nov.line[100_000]!).toBeCloseTo(nov.novel.slice(95_000, 105_001).reduce((a, b) => a + b, 0) / 10_001, 6)
  })
})

describe("whether the space places a try by what it tried (board/space-check.ts)", () => {
  // three research paths, each given its own task by the lead, and the problem written into every task again
  const problem = "Problem: pack the presents into the sleigh with the fewest trips, scored on every one of the 1000 puzzles."
  const tasks = new Map([
    ["s-anneal", `${problem} Path anneal: run simulated annealing over the order of the stops, with a geometric cooling schedule.`],
    ["s-beam", `${problem} Path beam: a beam search over partial routes that keeps the widest frontier the memory holds.`],
    ["s-greedy", `${problem} Path greedy: the nearest neighbour tour from each chimney, then two-opt swaps until none helps.`],
  ])
  const names = ["anneal", "beam", "greedy"]

  test("a path's name is taken off as a whole name, in any case, and nothing inside another word", () => {
    expect(withoutNames("anneal: cooling of the Anneal path, annealing kept", names)).toBe("cooling of the path, annealing kept")
    expect(withoutNames("shared-dag: a DAG, not shared-dagger", ["shared-dag"])).toBe("a DAG, not shared-dagger")
    expect(withoutNames("nothing to take", [])).toBe("nothing to take")
  })

  test("a try lies nearest its own path's task by what it tried, and a guess is what the check is against", () => {
    const tries = [
      { sessionId: "s-anneal", text: "annealing with a slower geometric cooling schedule over the stops" },
      { sessionId: "s-beam", text: "a wider beam over the partial routes, frontier of 400" },
      { sessionId: "s-greedy", text: "two-opt swaps after the nearest neighbour tour" },
    ]
    const c = checkSpace(tries, tasks, all => wordsSimilarity(all))
    expect(c).toMatchObject({ texts: 3, paths: 3, first: 1, three: 1, mrr: 1 })
    expect(c.chance).toBeCloseTo(1 / 3, 9)
    // a try that says nothing of its idea finds its own task by its name alone, and not once the names are off
    const named = [{ sessionId: "s-beam", text: "beam: 1,204 so far" }]
    const plain = new Map([...tasks].map(([s, t]) => [s, withoutNames(t, names)] as const))
    expect(checkSpace([...tries, ...named], tasks, all => wordsSimilarity(all)).first).toBe(1)
    expect(checkSpace([...tries, ...named].map(t => ({ ...t, text: withoutNames(t.text, names) })), plain, all => wordsSimilarity(all)).first).toBeCloseTo(3 / 4, 9)
  })

  test("two paths given the same task cannot be told apart: a tie counts against the try", () => {
    const twins = new Map([...tasks, ["s-beam2", tasks.get("s-beam")!]])
    const c = checkSpace([{ sessionId: "s-beam", text: "a wider beam over the partial routes" }], twins, all => wordsSimilarity(all))
    expect(c.first).toBe(0)
    expect(c.three).toBe(1)
    expect(c.mrr).toBeCloseTo(1 / 2, 9)
  })

  test("a text of a path with no task is left out, and vectors from a service are measured as the list says", () => {
    const tries = [{ sessionId: "s-anneal", text: "a" }, { sessionId: "s-none", text: "b" }, { sessionId: "s-beam", text: "c" }]
    const { all, sessions } = checkList(tries, tasks)
    // every task is a place a text may land, the greedy path's with no try in it too
    expect(sessions).toEqual(["s-anneal", "s-beam", "s-greedy"])
    expect(all).toEqual(["a", "c", tasks.get("s-anneal")!, tasks.get("s-beam")!, tasks.get("s-greedy")!])
    // a service's vectors, one to each of the list: each try along its own task
    const v = (x: number, y: number) => { const n = Math.hypot(x, y); return new Float32Array([x / n, y / n]) }
    const c = checkSpace(tries, tasks, () => vectorSimilarity([v(1, 0.1), v(0.1, 1), v(1, 0), v(0, 1), v(-1, -1)]))
    expect(c).toMatchObject({ texts: 2, paths: 3, first: 1 })
    expect(vectorSimilarity([undefined, v(1, 0)])(0, 1)).toBe(-1)
  })

  test("the part of a task that is its own leaves out the problem written into every task", () => {
    const own = ownParts(tasks)
    for (const [s, t] of own) {
      expect(t).not.toContain("Problem")
      expect(t.length).toBeGreaterThan(0)
      expect(tasks.get(s)).toContain(t)
    }
    expect(own.get("s-beam")).toContain("beam search")
  })

  test("technical tokenizer keeps acronyms, alphanumeric method IDs, code identifiers, and stems variants", () => {
    const t = termsOf("writer sr4: divisor DP + target_encoding order annealing, merged fit2")
    expect(t).toContain("sr4")
    expect(t).toContain("dp")
    expect(t).toContain("fit2")
    expect(t).toContain("target")
    expect(t).toContain("encod")
    expect(t).toContain("target encod")
    expect(t).toContain("anneal")
    expect(t).toContain("merg")
  })

  test("centerVectors leaves orthogonal vectors untouched and separates an anisotropic single-domain cone", () => {
    // Orthogonal vectors: meanNorm <= 0.65 -> untouched
    const ortho = Array.from({ length: 12 }, (_, i) => {
      const a = new Array<number>(12).fill(0); a[i] = 1
      return normalizeVector(a)!
    })
    expect(centerVectors(ortho).centered).toBe(false)

    // Single-domain cone: every vector has 0.92 along shared axis 0, plus small method signal on axis 1 or 2
    const cone = Array.from({ length: 14 }, (_, i) =>
      normalizeVector([0.92, i % 2 === 0 ? 0.35 : -0.05, i % 2 === 1 ? 0.35 : -0.05, 0.01 * (i % 3)])!,
    )
    const { vectors: centered, centered: didCenter } = centerVectors(cone)
    expect(didCenter).toBe(true)
    // Before centering, even/odd points had cosine > 0.80; after centering, same-parity > 0.8 and opposite-parity < 0
    const rawSim = vectorSimilarity(cone)
    const cenSim = vectorSimilarity(centered)
    expect(rawSim(0, 1)).toBeGreaterThan(0.8)
    expect(cenSim(0, 2)).toBeGreaterThan(0.8)
    expect(cenSim(0, 1)).toBeLessThan(0)
  })

  test("resolveEmbedBackend is opt-in only and never sends notes unless configured", async () => {
    const prevUrl = process.env.ROGUESCIENTIST_EMBED_URL
    const prevProv = process.env.ROGUESCIENTIST_EMBED_PROVIDER
    delete process.env.ROGUESCIENTIST_EMBED_URL
    delete process.env.ROGUESCIENTIST_EMBED_PROVIDER
    try {
      expect(await resolveEmbedBackend(undefined)).toBeUndefined()
      const custom = await resolveEmbedBackend({ providers: { embeddings: { base_url: "http://localhost:11434/v1", model: "nomic-embed-text" } } } as any)
      expect(custom).toMatchObject({ id: "custom", baseUrl: "http://localhost:11434/v1", model: "nomic-embed-text" })
    } finally {
      if (prevUrl !== undefined) process.env.ROGUESCIENTIST_EMBED_URL = prevUrl
      if (prevProv !== undefined) process.env.ROGUESCIENTIST_EMBED_PROVIDER = prevProv
    }
  })

  test("short notes are enriched with the path's distinctive task sentences rather than shared problem preamble", () => {
    const dir = tempDir("rs-space-own-")
    const store = new Store(join(dir, "test.db"))
    try {
      store.saveSession({ id: "lead1", title: "Lead", provider: "claude-cli", cwd: dir, origin: "roguescientist", status: "working", createdAt: 1000, updatedAt: 2000, space: "laboratory" })
      store.saveSession({ id: "p1", title: "↳ anneal", provider: "codex-cli", cwd: dir, origin: "roguescientist", status: "working", createdAt: 1500, updatedAt: 2500, parentId: "lead1", space: "laboratory" })
      store.saveSession({ id: "p2", title: "↳ beam", provider: "google", cwd: dir, origin: "roguescientist", status: "working", createdAt: 1600, updatedAt: 2600, parentId: "lead1", space: "laboratory" })
      setShare(store, "p1", { lead: "lead1", path: "anneal", machines: [{ id: "local" }], at: 1500 })
      setShare(store, "p2", { lead: "lead1", path: "beam", machines: [{ id: "local" }], at: 1600 })
      const preamble = "Problem: pack the presents into the sleigh with the fewest trips, scored on every one of the 1000 puzzles. Keep all rules and never rewrite the score file. "
      store.saveItems("p1", [{ seq: 1, item: { id: "u1", kind: "user", source: "collab", text: `Context\n\nTask:\n${preamble}Use simulated annealing with geometric cooling over stop permutations.`, ts: 1500 } }])
      store.saveItems("p2", [{ seq: 1, item: { id: "u2", kind: "user", source: "collab", text: `Context\n\nTask:\n${preamble}Use beam search over partial routes with frontier width 400.`, ts: 1600 } }])
      writeFileSync(join(dir, SCORE_FILE), [
        JSON.stringify({ score: 120, goal: "min", name: "trips", path: "anneal", note: "v2", time: new Date(1700).toISOString() }),
      ].join("\n") + "\n")
      const collected = collectSpacePoints(store, "lead1", readScoreFile(dir))
      const pt = collected.points.find(p => p.path === "anneal")!
      expect(pt.text).toContain("simulated annealing")
      expect(pt.text).not.toContain("Problem: pack")
    } finally {
      store.close()
    }
  })

  test("hybridSimilarity combines words and centered dense vectors", () => {
    const texts = ["simulated annealing cooling", "beam search frontier", "simulated annealing schedule"]
    const vecs = [normalizeVector([1, 0])!, normalizeVector([0, 1])!, normalizeVector([0.95, 0.05])!]
    const sim = hybridSimilarity(texts, vecs, 0.5)
    expect(sim(0, 2)).toBeGreaterThan(sim(0, 1))
  })

  test("lsaVectors is deterministic and aligns co-occurring method terms onto shared latent axes", () => {
    const docs = [
      "gpu walk large program cuda kernel",
      "cuda kernel lateral rebuild on gpu",
      "gpu bench throughput walk",
      "simulated annealing geometric cooling schedule",
      "annealing temperature cooling swap moves",
      "geometric cooling schedule order swap",
    ]
    const sp = bigramVectors(docs)
    const a = lsaVectors(sp, 4)
    const b = lsaVectors(sp, 4)
    expect(a).toEqual(b)
    const sim = vectorSimilarity(a)
    // GPU docs sit closer to each other than to annealing docs
    expect(sim(0, 2)).toBeGreaterThan(sim(0, 3))
    expect(sim(3, 5)).toBeGreaterThan(sim(3, 0))
  })

  test("basin labels strip leading path-name prefixes and skip pure-failure notes", () => {
    const t0 = 1_700_000_000_000
    const pts: SpacePoint[] = [
      { id: "p1", kind: "attempt", text: "gpu-walk: failed before fitting", note: "gpu-walk: failed before fitting", ts: t0, row: 1, excluded: true, path: "gpu-walk", sessionId: "s1", agent: "claude-cli" },
      { id: "p2", kind: "attempt", text: "gpu-walk: lateral rebuild on large programs", note: "gpu-walk: lateral rebuild on large programs", ts: t0 + 1000, row: 2, score: 120, path: "gpu-walk", sessionId: "s1", agent: "claude-cli" },
    ]
    const sp = spaceOf(pts, { goal: "min" })
    expect(sp.basins[0]!.label).toBe("lateral rebuild on large programs")
  })

  test("spaceSummaryLines separates lead merges from approaches, clips long notes, and reports recent yield", () => {
    const t0 = 1_700_000_000_000
    const longNote = "exact joint finisher over large independent puzzles using CP-SAT operand choice and writer fit2 across all saved candidate value lists replayed cleanly"
    const pts: SpacePoint[] = [
      ...Array.from({ length: 6 }, (_, k) => ({ id: `a${k}`, kind: "attempt" as const, text: longNote, note: longNote, ts: t0 + k * 1000, row: k + 1, score: 100 - k * 2, path: "finisher", sessionId: "s1", agent: "claude-cli" })),
      ...Array.from({ length: 6 }, (_, k) => ({ id: `m${k}`, kind: "attempt" as const, text: "Lead merge of builder lines per puzzle", note: "Lead merge of builder lines per puzzle", ts: t0 + (6 + k) * 1000, row: 7 + k, score: 88 - k, path: "", agent: "claude-cli" })),
    ]
    const sp = spaceOf(pts, { goal: "min" })
    const lines = spaceSummaryLines(sp)
    expect(lines.some(l => l.startsWith("Approaches (1):"))).toBe(true)
    expect(lines.some(l => l.startsWith("Lead merges: 6 tries"))).toBe(true)
    // Long note is clipped concisely instead of dumping hundreds of characters
    const apLine = lines.find(l => l.startsWith("Approaches"))!
    expect(apLine.length).toBeLessThan(180)
  })

  test("Information yield ignores unscored diagnostic rows and disclaimer prefixes promote parenthesized methods", () => {
    const t0 = 1_700_000_000_000
    const pts: SpacePoint[] = [
      { id: "a1", kind: "attempt", text: "no external code in this step (solver OR-Tools CP-SAT, writer fit2)", note: "no external code in this step (solver OR-Tools CP-SAT, writer fit2)", ts: t0, row: 1, score: 100, path: "cpsat", sessionId: "s1", agent: "claude-cli" },
      { id: "a2", kind: "attempt", text: "no external code in this step (solver OR-Tools CP-SAT, writer fit2)", note: "no external code in this step (solver OR-Tools CP-SAT, writer fit2)", ts: t0 + 1000, row: 2, score: 90, path: "cpsat", sessionId: "s1", agent: "claude-cli" },
      { id: "d1", kind: "attempt", text: "closing check of deliverable: no score", note: "closing check of deliverable: no score", ts: t0 + 2000, row: 3, path: "check", sessionId: "s2", agent: "claude-cli" },
      { id: "d2", kind: "attempt", text: "closing check of deliverable: verified", note: "closing check of deliverable: verified", ts: t0 + 3000, row: 4, excluded: true, excludedWhy: "taken back", score: 50, path: "check", sessionId: "s2", agent: "claude-cli" },
    ]
    const sp = spaceOf(pts, { goal: "min" })
    const ap = approachesOf(sp)
    const cpsat = ap.list.find(a => a.best === 90)!
    const check = ap.list.find(a => a.best === undefined)!
    expect(cpsat.label).toContain("solver OR-Tools CP-SAT")
    expect(cpsat.label).not.toStartWith("no external code")
    // Unscored / excluded diagnostic rows are never counted as flat optimization tries
    expect(lately(sp, check.members, 0)).toEqual({ tries: 0, gain: 0 })
  })
})

