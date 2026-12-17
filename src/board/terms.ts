const STOP = new Set(("a an and are as at be been but by can could did do does each for from had has have if in into is it its may more most must " +
  "of on one only or other our out over same should so such than that the their them then there these they this those through to under until up use " +
  "used using was were what when where which while who will with would you your also any all both how now very yet").split(" "))

/** Light suffix stemming so morphological variants ("merge"/"merged"/"merging", "anneal"/"annealing") align. */
export function stemWord(w: string): string {
  if (w === "merge") return "merg"
  if (w.length <= 3) return w
  if (w.endsWith("ization") && w.length > 9) return w.slice(0, -7)
  if (w.endsWith("ation") && w.length > 7) return w.slice(0, -5)
  if (w.endsWith("ing") && w.length > 5) return w.slice(0, -3)
  if (w.endsWith("ied") && w.length > 5) return w.slice(0, -3) + "y"
  if (w.endsWith("ies") && w.length > 5) return w.slice(0, -3) + "y"
  if (w.endsWith("ed") && w.length > 4) return w.slice(0, -2)
  if (w.endsWith("es") && w.length > 4) return w.slice(0, -2)
  if (w.endsWith("ly") && w.length > 4) return w.slice(0, -2)
  if (w.endsWith("s") && !w.endsWith("ss") && w.length > 3) return w.slice(0, -1)
  return w
}

/**
 * Technical unigrams + adjacent bigrams: keeps 2-letter acronyms ("dp", "sa", "lp", "cv", "l2") and
 * alphanumeric method tokens ("sr4", "fit2"), splits hyphens and underscores into words, stems inflectional endings, and strips bare numbers and hex job IDs.
 */
export function termsOf(text: string): string[] {
  const cleaned = text.toLowerCase()
    .replace(/\b(degree|order|rank|dimension|folds?|n-gram)[ =:-]+(\d+)\b/g, "$1$2")
    .replace(/\b(without|not)\b/g, "no")
    .replace(/job-[0-9a-f]+|\b[0-9a-f]{10,}\b/g, " ")
    .replace(/\b\d+(?:\.\d+)?(?:e[-+]?\d+)?%?\b/g, " ")
  const raw = cleaned.match(/[a-z][a-z0-9_-]{1,}/g) ?? []
  const words: string[] = []
  for (const tok of raw) {
    const parts = tok.split(/[-_]+/).filter(Boolean)
    for (const p of parts) {
      const clean = p.replace(/^-+|-+$/g, "")
      if (clean.length >= 2 && /[a-z]/.test(clean) && !STOP.has(clean)) words.push(stemWord(clean))
    }
  }
  // Preserve the scope of a negation even when its bigram occurs only once.
  const out = words.map((w, i) => words[i - 1] === "no" ? "no_" + w : w)
  for (let i = 0; i + 1 < words.length; i++) out.push(`${out[i]} ${out[i + 1]}`)
  return out
}

/** Canonicalize repeated sweep settings, never arbitrary numbers or method identifiers. */
export function templateText(text: string): string {
  return text.replace(/\s+/g, " ").trim()
    .replace(/\b(seed|random_state|random seed)\s*[:=]?\s*\d+\b/gi, "$1 #")
}
