/** Colour roles. Components use roles, never literal colours, so a theme is one object. */
export interface Theme {
  name: string
  label: string
  dark: boolean
  bg: string
  /** Secondary surface: composer, cards, overlays. */
  panel: string
  /** Hover / selected row / code block. */
  raised: string
  text: string
  muted: string
  faint: string
  /** Rogue Scientist's own voice: focus, selection, the user's messages. */
  accent: string
  /** Agents and models. */
  agent: string
  good: string
  warn: string
  error: string
  border: string
  diffAdd: string
  diffDel: string
}

// Readability floor, checked by tests/theme.test.ts: every text role reaches 4.5:1 on the panel surface
// (hints and footers are how the keys are discovered, so even the faintest role has to be readable),
// and muted stays clearly above faint so the three levels remain distinguishable.
const t = (name: string, label: string, dark: boolean, c: Omit<Theme, "name" | "label" | "dark">): Theme => ({ name, label, dark, ...c })

export const THEMES: Theme[] = [
  t("roguescientist", "Rogue Scientist", true, {
    bg: "#191919", panel: "#232323", raised: "#2E2D2B", text: "#E8E3D9", muted: "#A4A097", faint: "#8D8A83",
    accent: "#E9B47B", agent: "#83C5C8", good: "#A8C49A", warn: "#E0C27A", error: "#DA8B85", border: "#444440", diffAdd: "#243024", diffDel: "#3A2625",
  }),
  t("gruvbox", "Gruvbox", true, {
    bg: "#282828", panel: "#32302F", raised: "#3C3836", text: "#EBDBB2", muted: "#BDAE93", faint: "#A49680",
    accent: "#FABD2F", agent: "#83A598", good: "#B8BB26", warn: "#FE8019", error: "#F76C52", border: "#504945", diffAdd: "#32361A", diffDel: "#442624",
  }),
  t("catppuccin", "Catppuccin Mocha", true, {
    bg: "#1E1E2E", panel: "#262637", raised: "#313244", text: "#CDD6F4", muted: "#A6ADC8", faint: "#878DA5",
    accent: "#CBA6F7", agent: "#94E2D5", good: "#A6E3A1", warn: "#FAB387", error: "#F38BA8", border: "#45475A", diffAdd: "#24352F", diffDel: "#3B2535",
  }),
  t("tokyo-night", "Tokyo Night", true, {
    bg: "#1A1B26", panel: "#1F2335", raised: "#292E42", text: "#C0CAF5", muted: "#9AA5CE", faint: "#7F89B3",
    accent: "#7AA2F7", agent: "#7DCFFF", good: "#9ECE6A", warn: "#E0AF68", error: "#F7768E", border: "#3B4261", diffAdd: "#20303B", diffDel: "#37222C",
  }),
  t("nord", "Nord", true, {
    bg: "#2E3440", panel: "#353C4A", raised: "#434C5E", text: "#ECEFF4", muted: "#B8C0CE", faint: "#9DA6B6",
    accent: "#88C0D0", agent: "#BC9CB7", good: "#A3BE8C", warn: "#EBCB8B", error: "#D8949C", border: "#4C566A", diffAdd: "#394636", diffDel: "#4A3238",
  }),
  t("rose-pine", "Rosé Pine", true, {
    bg: "#191724", panel: "#1F1D2E", raised: "#26233A", text: "#E0DEF4", muted: "#9D99B6", faint: "#87849E",
    accent: "#EBBCBA", agent: "#9CCFD8", good: "#95C7AE", warn: "#F6C177", error: "#EB6F92", border: "#403D52", diffAdd: "#1F2F33", diffDel: "#3A2032",
  }),
  t("lab-coat", "Lab Coat (light)", false, {
    bg: "#F4EFE6", panel: "#EAE3D6", raised: "#DDD4C4", text: "#2A2622", muted: "#59524A", faint: "#6C655B",
    accent: "#93581E", agent: "#1F6B70", good: "#3F6B36", warn: "#826011", error: "#A3392F", border: "#C4B9A6", diffAdd: "#DCE8D2", diffDel: "#F0D6D0",
  }),
]
export const themeByName = (name: string): Theme => THEMES.find(x => x.name === name) ?? THEMES[0]!

/** Blend two hex colours; used for dimmed backdrops and subtle tints. */
export function mix(a: string, b: string, amount: number): string {
  const pa = [1, 3, 5].map(i => parseInt(a.slice(i, i + 2), 16)), pb = [1, 3, 5].map(i => parseInt(b.slice(i, i + 2), 16))
  return "#" + pa.map((v, i) => Math.round(v + (pb[i]! - v) * amount).toString(16).padStart(2, "0")).join("")
}
