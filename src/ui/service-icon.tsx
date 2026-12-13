/**
 * The mark of a place where work can run (this computer, Google Colab, Kaggle, Hugging Face) as that service's own
 * icon, two characters wide and one tall, where the terminal shows real pictures. Elsewhere it is a small shape in
 * the service's colour: the same place, the same meaning.
 *
 * The icons are the services' own, used only to say where a job runs.
 */
import { useTheme } from "./context"
import { RenderedPicture, useImageMode } from "./kit/chart"
import { fitPicture, openPicture } from "./kit/pictures"
import { hexRgb } from "./kit/raster"
import { PLACES } from "./kit/acts"

interface Service { name: string; file?: string; glyph: string; color: string }
const mac = process.platform === "darwin"
const SERVICES: Record<string, Service> = {
  local: { name: PLACES.local, file: mac ? "apple.png" : undefined, glyph: "▪", color: "#C9C9C9" },
  colab: { name: PLACES.colab, file: "colab.png", glyph: "◈", color: "#F9AB00" },
  kaggle: { name: PLACES.kaggle, file: "kaggle.png", glyph: "▪", color: "#20BEFF" },
  hf: { name: PLACES.hf, file: "hf.png", glyph: "▪", color: "#FFD21E" },
}
/** The name a person knows a compute provider by. */
export const serviceName = (id: string, label?: string) => SERVICES[id]?.name ?? label ?? id
/** The file of a compute provider's icon, under assets/services, where there is one here; and its shape and colour where pictures are not shown. */
export const serviceMark = (id: string): { file?: string; glyph: string; color: string } => SERVICES[id] ?? { glyph: "▪", color: "#A4A097" }

const files = new Map<string, ReturnType<typeof Bun.file>>()
const fileOf = (name: string) => { let f = files.get(name); if (!f) { f = Bun.file(new URL(`../../assets/services/${name}`, import.meta.url)); files.set(name, f) } return f }

export function ServiceIcon({ id }: { id: string }) {
  const c = useTheme()
  const mode = useImageMode()
  const service = SERVICES[id]
  const glyph = <text fg={service?.color ?? c.muted} selectable={false} wrapMode="none">{service?.glyph ?? "▪"}</text>
  if (mode.protocol === "blocks" || !service?.file || process.env.ROGUESCIENTIST_AGENT_ICONS === "off") return glyph
  const f = fileOf(service.file)
  const art = f.name ? openPicture(f.name, 0, f.size) : { error: "no file" }
  if ("error" in art) return glyph
  const background = hexRgb(c.bg)
  return <RenderedPicture mode={mode} draw={(width, height) => fitPicture(art, width, height, background)} id={`service-icon-${id}-${c.bg}`} width={2} height={1} />
}
