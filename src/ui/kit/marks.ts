/**
 * A mark for each agent: a shape and a colour that are its own wherever it appears, so that with several models at
 * work it is seen at a glance whose reply this is and whose attempt moved the score. The shapes are of the box of
 * geometric shapes that every terminal font draws one cell wide; emoji are not used, whose width differs from one
 * terminal to the next. The colour belongs to the maker of the model, the same in every theme, and is always beside
 * the shape, never the only thing that tells two agents apart.
 */
export interface Mark { glyph: string; color: string; /** A short name for a legend: GPT, Claude, Gemini. */ short: string }

const FAMILIES: Array<[RegExp, Mark]> = [
  [/claude|anthropic/, { glyph: "▲", color: "#d97757", short: "Claude" }],
  [/codex|gpt|openai|chatgpt/, { glyph: "■", color: "#19c37d", short: "GPT" }],
  // the same maker reached with a key and not through Antigravity: its own name, so that the two are told apart in a list
  [/gemini api|ai studio/, { glyph: "◆", color: "#4c8df6", short: "Gemini API" }],
  [/gemini|antigravity|google/, { glyph: "◆", color: "#4c8df6", short: "Gemini" }],
  [/hugging ?face/, { glyph: "◒", color: "#ffd21e", short: "Hugging Face" }],
  [/nvidia/, { glyph: "▣", color: "#76b900", short: "NVIDIA" }],
  // before Groq, whose name differs by one letter and is a service of another maker
  [/\bgrok\b|\bxai\b/, { glyph: "◢", color: "#b8bcc6", short: "Grok" }],
  [/\bsim\b|simulated/, { glyph: "○", color: "#8a8f98", short: "Sim" }],
]
/** For an agent of no family known here: one of these, always the same one for the same name. */
const OTHERS: Array<Omit<Mark, "short">> = [{ glyph: "▼", color: "#e5c07b" }, { glyph: "◉", color: "#c678dd" }, { glyph: "▶", color: "#56b6c2" }, { glyph: "◈", color: "#e06c9f" }]

/**
 * The services whose id is not their name, by id. A list made from ids (the commands) names them as a list made
 * from names does (the panes): `roguescientist spent` said "openrouter", "zai" and "groq", and put the Gemini API
 * under "Gemini" together with Antigravity, where the Spent pane says OpenRouter, Z.ai, Groq and Gemini API (a live
 * run, 2026-12-15).
 */
const BY_ID: Record<string, string> = { openrouter: "OpenRouter", zai: "Z.ai", groq: "Groq", google: "Gemini API" }
/** The mark of an agent, from its name or id ("GPT via Codex", "claude-code", "Gemini 4 Hydrogen"). */
export function agentMark(given: string): Mark {
  const name = BY_ID[given] ?? given, t = name.toLowerCase()
  for (const [family, mark] of FAMILIES) if (family.test(t)) return mark
  let h = 0
  for (const ch of t) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  const first = name.trim().split(/\s+/)[0] ?? name
  return { ...OTHERS[h % OTHERS.length]!, short: first.length > 10 ? first.slice(0, 9) + "…" : first }
}
