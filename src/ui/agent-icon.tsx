/**
 * An agent's mark as the icon of the company whose model it runs on (OpenAI, Anthropic, Google) or of the service
 * that carries it (Hugging Face, NVIDIA, OpenRouter, Groq, Z.ai, Grok), two characters wide and one tall, where the
 * terminal shows real pictures. Elsewhere, and for an agent with no icon here, it is the agent's shape in its
 * colour (kit/marks.ts): the same place, the same meaning. Rogue Scientist has an icon of its own, the scientist's
 * head, for what it says and does by itself.
 *
 * The icons are the companies' own, used only to say whose model an agent runs on.
 */
import { useTheme } from "./context"
import { RenderedPicture, useImageMode } from "./kit/chart"
import { fitPicture, openPicture, plateFor } from "./kit/pictures"
import { agentMark } from "../core/marks"
import { hexRgb } from "./kit/raster"

const FILES: Record<string, string> = { GPT: "openai.png", Claude: "anthropic.png", Gemini: "gemini.png", "Gemini API": "gemini.png", "Hugging Face": "../services/hf.png", NVIDIA: "nvidia.png", Grok: "grok.png" }
/** Services whose agents have no family of their own in kit/marks.ts, and Rogue Scientist itself, by name. */
const NAMED: Array<[RegExp, string]> = [[/rogue ?scientist/, "roguescientist.png"], [/openrouter/, "openrouter.png"], [/groq/, "groq.png"], [/z\.?-?ai\b|zhipu/, "zai.png"]]
/** The file of an agent's icon, when there is one here. */
export const iconFile = (name: string): string | undefined => NAMED.find(([re]) => re.test(name.toLowerCase()))?.[1] ?? FILES[agentMark(name).short]
const files = new Map<string, ReturnType<typeof Bun.file>>()
const fileOf = (name: string) => { let f = files.get(name); if (!f) { f = Bun.file(new URL(`../../assets/agents/${name}`, import.meta.url)); files.set(name, f) } return f }

/** Whether an agent's icon is a picture here: then it fills the two characters it stands in. */
export function AgentIcon({ name, fallback, color }: { name: string; /** What stands there when no agent is known. */ fallback?: string; /** The colour of that shape, when it is not the agent's own. */ color?: string }) {
  const c = useTheme()
  const mode = useImageMode()
  const mark = agentMark(name), file = iconFile(name)
  const glyph = <text fg={color ?? mark.color} selectable={false} wrapMode="none">{fallback ?? mark.glyph}</text>
  if (mode.protocol === "blocks" || !file || process.env.ROGUESCIENTIST_AGENT_ICONS === "off") return glyph
  const f = fileOf(file)
  const art = f.name ? openPicture(f.name, 0, f.size) : { error: "no file" }
  if ("error" in art) return glyph
  const background = hexRgb(c.bg)
  return <RenderedPicture mode={mode} draw={(width, height) => fitPicture(art, width, height, background, plateFor(art))} id={`agent-icon-${file}-${c.bg}`} width={2} height={1} />
}
