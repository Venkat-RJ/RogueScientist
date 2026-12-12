/**
 * What a million tokens of a model costs through its service's paid API: the list price. A run on a person's plans
 * is not billed by the token, so this is not money that was paid. It is what the run used, in the one unit that
 * can be added over services, and it is said apart from what was paid (src/board/spent.ts).
 *
 * The prices are data and no logic: one table, each row with where the price is from and when it was read. A model
 * with no row has no price, and what is shown says so. A person changes or adds rows in `prices.json` of the home
 * folder: a list of rows like these, with `model` the model's name or a part of it. Those rows are looked at first.
 */
import { readFileSync, statSync } from "node:fs"
import { join } from "node:path"
import { homeWhere } from "../store/paths"
import type { Spent } from "../core/types"

export interface Price {
  /** The model's name, or a part of it: the row is for every model whose name holds it. An exact name wins. */
  model: string
  /** Dollars for a million tokens: sent and not from the cache, read from the cache, written to it, and what came back. */
  input: number
  cached?: number
  written?: number
  output: number
  source: string
}

const CLAUDE = "Anthropic's model reference, read 2026-12-12; a cache kept for an hour, as Rogue Scientist asks for"
const OPENAI = "OpenAI's price page, standard, up to 272K tokens sent, read 2026-12-12"
/** The list prices. A cache write of an hour is twice the price of input, a read as the service names it. */
export const PRICES: Price[] = [
  { model: "claude-fable-5-2", input: 8, cached: 0.2, written: 16, output: 40, source: CLAUDE },
  { model: "claude-opus-5-5", input: 4, cached: 0.2, written: 8, output: 20, source: CLAUDE },
  { model: "claude-sonnet-5-5", input: 2, cached: 0.1, written: 4, output: 10, source: CLAUDE },
  // up to 100K tokens sent; above that it is five times this, and a sum does not know which reply was which
  { model: "claude-haiku-5-5", input: 0.1, cached: 0.01, written: 0.2, output: 0.5, source: `${CLAUDE}; the price of a reply of up to 100K tokens sent` },
  // the short names the Claude command takes are the current model of each line
  { model: "fable", input: 8, cached: 0.2, written: 16, output: 40, source: CLAUDE },
  { model: "opus", input: 4, cached: 0.2, written: 8, output: 20, source: CLAUDE },
  { model: "sonnet", input: 2, cached: 0.1, written: 4, output: 10, source: CLAUDE },
  { model: "haiku", input: 0.1, cached: 0.01, written: 0.2, output: 0.5, source: `${CLAUDE}; the price of a reply of up to 100K tokens sent` },
  { model: "gpt-6.3-astra", input: 8, cached: 0.4, output: 40, source: OPENAI },
  { model: "gpt-6.2-astra", input: 8, cached: 0.4, output: 40, source: OPENAI },
  { model: "gpt-6-astra", input: 10, cached: 1, output: 50, source: OPENAI },
  { model: "gpt-6.2-sol", input: 2, cached: 0.1, output: 10, source: OPENAI },
  { model: "gpt-6.1-sol", input: 2, cached: 0.1, output: 10, source: OPENAI },
  { model: "gpt-6-sol", input: 2, cached: 0.2, output: 10, source: OPENAI },
  { model: "gpt-6.1-terra", input: 1, cached: 0.05, output: 5, source: OPENAI },
  { model: "gpt-6-luna", input: 0.1, cached: 0.01, output: 0.5, source: OPENAI },
  { model: "gpt-5.6-sol", input: 5, cached: 0.5, output: 30, source: OPENAI },
  { model: "gpt-5.6-terra", input: 2, cached: 0.2, output: 12, source: OPENAI },
  { model: "gpt-5.6-luna", input: 0.2, cached: 0.02, output: 1.2, source: OPENAI },
  { model: "gpt-5.5", input: 5, cached: 0.5, output: 30, source: OPENAI },
  { model: "gpt-5.4", input: 2.5, cached: 0.25, output: 15, source: OPENAI },
]

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : undefined)
let own: { at: string; rows: Price[] } | undefined
/** The person's own rows, read again when the file changes. A file that cannot be read gives none. */
export function ownPrices(file = join(homeWhere(), "prices.json")): Price[] {
  let at = ""
  try { const s = statSync(file); at = `${file}:${s.size}:${s.mtimeMs}` } catch { return [] }
  if (own?.at === at) return own.rows
  let rows: Price[] = []
  try {
    const read = JSON.parse(readFileSync(file, "utf8")) as unknown
    rows = (Array.isArray(read) ? read : []).flatMap(r => {
      const input = num(r?.input), output = num(r?.output)
      if (typeof r?.model !== "string" || !r.model.trim() || input === undefined || output === undefined) return []
      return [{ model: r.model.trim(), input, output, ...(num(r.cached) !== undefined ? { cached: num(r.cached)! } : {}), ...(num(r.written) !== undefined ? { written: num(r.written)! } : {}), source: typeof r.source === "string" && r.source.trim() ? r.source.trim() : "prices.json" }]
    })
  } catch { rows = [] }
  own = { at, rows }
  return rows
}
/** The price of a model: the person's rows first, an exact name before a part of one, the longest part first. */
export function priceOf(model: string | undefined, rows: Price[] = [...ownPrices(), ...PRICES]): Price | undefined {
  const name = (model ?? "").trim().toLowerCase()
  if (!name) return undefined
  const exact = rows.find(r => r.model.toLowerCase() === name)
  if (exact) return exact
  return rows.filter(r => name.includes(r.model.toLowerCase())).sort((a, b) => b.model.length - a.model.length)[0]
}
/** What tokens cost at a price, in dollars. Where a price names no cache, what was read from it or written to it costs as input. */
export function listCost(s: Spent, p: Price): number {
  const cached = Math.min(s.cached, s.input), written = Math.min(s.written, s.input - cached), fresh = s.input - cached - written
  return (fresh * p.input + cached * (p.cached ?? p.input) + written * (p.written ?? p.input) + s.output * p.output) / 1_000_000
}
