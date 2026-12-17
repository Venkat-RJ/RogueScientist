import { expect, test } from "bun:test"
import { join } from "node:path"
import { writeFileSync } from "node:fs"
import { tempDir } from "./helpers"
import { Store } from "../src/store/db"
import { toolEnv } from "../src/core/process"
import { collectSpacePoints } from "../src/collab/space"
import { semanticClosest } from "../src/collab/ideas"
import { readScore } from "../src/board/score"
import { attemptNovelty, attemptWeights } from "../src/board/novelty"
import { bigramVectors, lately, lsaVectors, spaceOf, spaceSummaryLines, termsOf, type SpacePoint } from "../src/board/space"
import { vectorSimilarity, wordsSimilarity } from "../src/board/space-check"
import { barsAxis, scoreBars } from "../src/ui/kit/space-charts"
import { bestSteps, stepGains } from "../src/ui/kit/space-time"
import { configuredEmbedCache, embedTexts, readCachedVectors, resolveEmbedBackend } from "../src/providers/embed"

function row(i: number, text: string, score = i): SpacePoint {
  return { id: String(i), row: i + 1, ts: i, text, note: text, path: "", kind: "attempt", score, agent: "sim" }
}

test("a plan is never an earlier attempt and later words do not move earlier distances", () => {
  const points = Array.from({ length: 300 }, (_, i) => row(i, "solver" + i + " partial packing"))
  const prefix = attemptNovelty(points)
  points.push({ ...row(300, "attention decay"), kind: "idea", score: undefined }, row(301, "attention decay"), row(302, points[117]!.text))
  const current = attemptNovelty(points)
  expect(current.novelty.slice(0, 300)).toEqual(prefix.novelty)
  expect(current.nearestPrior[301]).toBeUndefined()
  expect(current.novelty[301]).toBe(1)
  expect(current.nearestPrior[302]).toBe(117)
  expect(current.novelty[302]).toBe(0)
  expect(current.noveltyTrend.latestMatch).toEqual({ row: 303, earlier: 118, similarity: 1 })
  const w = points.map(p => attemptWeights(p.text))
  for (let i = 1; i < 300; i++) {
    let best = 0
    for (let j = 0; j < i; j++) {
      let dot = 0
      for (const [k, v] of w[i]!) dot += v * (w[j]!.get(k) ?? 0)
      best = Math.max(best, dot)
    }
    expect(current.novelty[i]).toBeCloseTo(1 - best, 10)
  }
})

test("the same pool of 100 methods has zero cross-model novelty", () => {
  const a = Array.from({ length: 100 }, (_, i) => row(i, "concept" + i))
  const s = spaceOf([...a, ...a.map((p, i) => ({ ...row(i + 100, p.text), agent: "other" }))])
  expect(s.models.map(m => m.crossModelNovelty)).toEqual([0, 0])
})

test("yield is chronological, directional, noise-aware and identical for the lead", () => {
  for (const goal of ["min", "max"] as const) {
    const sign = goal === "min" ? -1 : 1
    const pts = Array.from({ length: 8 }, (_, i) => row(i, i < 6 ? "cubic spline" : "genetic algorithm", i < 6 ? 0 : (i === 6 ? 10 : 15) * sign))
    const s = spaceOf(pts, { goal })
    expect(lately(s, [7, 6])).toEqual({ tries: 2, gain: 5 })
    expect(lately(s, [6, 7])).toEqual(lately(s, [7, 6]))
    expect(spaceSummaryLines(s).join(" ")).toContain((sign < 0 ? "-" : "+") + "5 in 2 recent tries")
    s.points[7]!.noise = 5
    expect(lately(s, [7, 6]).gain).toBe(0)
    expect(lately(s, [6]).baselineOnly).toBe(true)
  }
})

test("an outside best remains a step and a later idea cannot explain a past attempt", () => {
  const db = new Store(join(tempDir("rs-steps-"), "t.db"))
  try {
    db.set("ideas:lead", [{ from: "lead", path: "", at: 4000, text: "future plan" }])
    const read = readScore([{ score: 1, goal: "max", note: "v2" }, { score: 9, origin: "outside" }, { score: 10 }].map((v, i) => ({ n: i + 1, row: { ...v, time: new Date(i + 1000).toISOString() } })))
    const { points } = collectSpacePoints(db, "lead", read)
    expect(points[0]!.text).toBe("v2")
    const s = spaceOf(points)
    expect(bestSteps(s)).toEqual([0, 1, 2])
    expect(stepGains(s)).toEqual([0, 8, 1])
    expect(s.points[1]!.isNewBest).toBeUndefined()
  } finally { db.close() }
})

test("a full-rank latent projection preserves the original cosine", () => {
  const texts = ["gpu walk","gpu cuda","search gpu","spline search","spline regression"]
  const l = vectorSimilarity(lsaVectors(bigramVectors(texts), texts.length))
  const w = wordsSimilarity(texts)
  texts.forEach((_, i) => texts.forEach((_, j) => expect(l(i, j)).toBeCloseTo(w(i, j), 5)))
})

test("technical terms survive punctuation, inflection, negation and method parameters", () => {
  expect(termsOf("cp-sat")).toEqual(termsOf("cp sat"))
  expect(termsOf("merge")).toEqual(termsOf("merged"))
  expect(termsOf("degree 2")).not.toEqual(termsOf("degree 8"))
  expect(termsOf("no target encoding")).not.toEqual(termsOf("target encoding"))
  expect(semanticClosest("target encoding", [{ text: "no target encoding" }])).toEqual([])
})

test("explicit embedding credentials stay out of jobs, including a custom variable", () => {
  const home = tempDir("rs-credentials-")
  const saved = { ROGUESCIENTIST_HOME: process.env.ROGUESCIENTIST_HOME, ROGUESCIENTIST_EMBED_KEY: process.env.ROGUESCIENTIST_EMBED_KEY, TEST_EMBED_VALUE: process.env.TEST_EMBED_VALUE }
  try {
    writeFileSync(join(home, "config.yaml"), "providers:\n  embeddings:\n    api_key_env: TEST_EMBED_VALUE\n")
    Object.assign(process.env, { ROGUESCIENTIST_HOME: home, ROGUESCIENTIST_EMBED_KEY: "dummy", TEST_EMBED_VALUE: "dummy" })
    const env = toolEnv()
    expect(env.ROGUESCIENTIST_EMBED_KEY).toBeUndefined()
    expect(env.TEST_EMBED_VALUE).toBeUndefined()
    expect(env.ROGUESCIENTIST_EMBED_CACHE_ONLY).toBe("1")
  } finally {
    for (const [key, value] of Object.entries(saved)) if (value === undefined) delete process.env[key]; else process.env[key] = value
  }
})

test("same cache across sweep sizes, separate servers, partial batches and wrong widths", async () => {
  const store = new Store(join(tempDir("rs-vectors-"), "t.db"))
  const cfg = (port: number) => ({ providers: { embeddings: { base_url: "http://localhost:" + port, dimensions: 2 } } }) as any
  try {
    const backend = (await resolveEmbedBackend(cfg(9001)))!
    expect(backend.cacheKey).not.toBe(configuredEmbedCache(cfg(9002))!.cacheKey)
    const sweep = Array.from({ length: 401 }, (_, i) => "trial seed " + i)
    const ask = (async () => Response.json({ data: [{ index: 0, embedding: [1, 0] }, { index: 1, embedding: [1, 0, 0] }] })) as unknown as typeof fetch
    await embedTexts(sweep, { store, backend, ask })
    expect(readCachedVectors(sweep, backend.cacheKey, store).hits).toBe(401)
    expect(readCachedVectors(["trial seed 81"], backend.cacheKey, store).hits).toBe(1)
    let batch = 0
    const result = await embedTexts(Array.from({ length: 66 }, (_, i) => "method" + i), { store, backend, ask: (async () => ++batch === 1 ? ask("unused") : new Response("", { status: 503 })) as unknown as typeof fetch })
    expect(result?.vectors[0]).toBeDefined()
    expect(result?.vectors[1]).toBeUndefined()
    expect(result?.fetched).toBe(1)
  } finally { store.close() }
})

test("distinct session pivots and reused path names can form separate approaches", () => {
  const points = ["temperature annealing", "tree boosting", "integer programming"].map((text, i) =>
    ({ ...row(i, text), path: "search", sessionId: i < 2 ? "one" : "two", ideaAt: i ? 2 : 1 }))
  expect(new Set(spaceOf(points).basinOf).size).toBe(3)
  const unidentified = spaceOf([{ ...row(0, "merged columns"), path: "lost" }])
  expect(spaceSummaryLines(unidentified).join(" ")).not.toContain("Lead merges")
})

test("semantic suggestions require separation for moderate matches with no word overlap", () => {
  const ideas = Array.from({ length: 9 }, (_, i) => ({ text: i ? "candidate" + i : "annealing" }))
  const vec = (x: number) => new Float32Array([x, Math.sqrt(1 - x * x), 0])
  const vectors = [vec(1), vec(0.6), ...ideas.slice(1).map(() => new Float32Array([0, 0, 1]))]
  expect(semanticClosest("cooling schedule", ideas, { vectors })).toEqual([ideas[0]!])
  vectors[2] = vec(0.58)
  expect(semanticClosest("cooling schedule", ideas, { vectors })).toEqual([])
})

test("small steps accumulate against the last gain and a lower score cannot become a new best", () => {
  const pts = [10, 10.03, 10.06, 10.08, 10.07].map((score, i) => ({ ...row(i, "spline", score), noise: i === 4 ? 0 : 0.05 }))
  const s = spaceOf(pts)
  expect(lately(s, [4, 3, 2, 1, 0], 0).gain).toBeCloseTo(0.06, 8)
  expect(s.basins[0]!.own).toEqual({ first: 10, best: 10.08, gains: 1, since: 2 })
})

test("even a constant score range keeps the outlier in a labelled bin", () => {
  for (const goal of ["min", "max"] as const) {
    const s = spaceOf(Array.from({ length: 50 }, (_, i) => row(i, "route", i ? 1 : goal === "min" ? 5 : 0)), { goal })
    const bars = scoreBars(s)
    expect(bars.n[0]).toBe(1)
    expect(bars.n.at(-1)).toBe(49)
    expect(barsAxis(bars, 40)).toContain(goal === "min" ? "≥" : "≤")
  }
})
