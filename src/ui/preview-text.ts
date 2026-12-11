/**
 * Text for small previews (the session browser). A preview shows a few lines of an
 * answer, so its height has to be known before it is drawn and markup is only noise.
 */

export interface PreviewLine { text: string; code: boolean }

/** Hard-wrap text to a width, so the number of lines is known before drawing. */
export function wrap(text: string, width: number, maxLines: number): string[] {
  if (!(width >= 1)) return [] // no room for a single column: nothing can be shown, and nothing would ever fit
  const out: string[] = []
  // an empty line is kept once, after text: a run of them neither fills the preview nor counts towards its limit
  const push = (line: string) => { if (line.trim() || (out.length && out[out.length - 1]!.trim())) out.push(line) }
  for (const para of text.replace(/\t/g, "  ").split("\n")) {
    let line = ""
    for (const word of para.split(" ")) {
      if (Bun.stringWidth(line) + Bun.stringWidth(word) + 1 > width && line) { push(line); line = "" }
      line = line ? `${line} ${word}` : word
      while (Bun.stringWidth(line) > width) { const head = take(line, width); push(head); line = line.slice(head.length) }
    }
    push(line)
    if (out.length > maxLines) break
  }
  return limit(out, maxLines)
}

/** The longest prefix that fits a display width (wide characters count as two columns). */
function take(value: string, width: number): string {
  let out = ""
  for (const ch of value) { if (Bun.stringWidth(out + ch) > width) break; out += ch }
  return out || [...value][0] || ""
}
const limit = (lines: string[], max: number) => (lines.length > max ? [...lines.slice(0, Math.max(0, max - 1)), "…"] : lines)

/** Remove inline markup from text that is not code: emphasis markers, link targets, heading marks. */
function unmarkInline(line: string): string {
  return line
    .split(/(`[^`\n]+`)/) // code spans keep their content untouched
    .map(part => (part.length > 2 && part.startsWith("`") && part.endsWith("`") ? part.slice(1, -1) : part
      .replace(/!?\[([^\]\n]+)\]\((?:[^)\s]+)(?:\s+"[^"]*")?\)/g, "$1")
      .replace(/\*\*(?=\S)(.+?)(?<=\S)\*\*/g, "$1")
      .replace(/(?<![\w*])\*(?=\S)([^*\n]+?)(?<=\S)\*(?![\w*])/g, "$1")
      // underscores mark emphasis only around several words: __init__ and _id_ are names, not markup
      .replace(/(?<![\w_])(__|_)(?=\S)([^_\n]*\s[^_\n]*?)(?<=\S)\1(?![\w_])/g, "$2")
      .replace(/~~(?=\S)(.+?)(?<=\S)~~/g, "$1")))
    .join("")
}

/** Markdown reduced to what it says, line by line. Fence lines go; the code between them is kept and marked. */
export function unmark(markdown: string): PreviewLine[] {
  const out: PreviewLine[] = []
  let fence: string | undefined
  for (const raw of markdown.replace(/\r/g, "").split("\n")) {
    const mark = /^\s{0,3}(```+|~~~+)/.exec(raw)?.[1]
    if (mark && (!fence || mark.startsWith(fence))) { fence = fence ? undefined : mark.slice(0, 3); continue }
    if (fence) { out.push({ text: raw, code: true }); continue }
    out.push({ text: unmarkInline(raw.replace(/^(\s{0,3})#{1,6}\s+/, "$1").replace(/^(\s*)[*+]\s+/, "$1- ")), code: false })
  }
  return out
}

/** The first lines of an answer for a preview: prose is wrapped, code is cut at the edge instead of reflowed. */
export function previewLines(markdown: string, width: number, maxLines: number): PreviewLine[] {
  if (!(width >= 1)) return []
  const out: PreviewLine[] = []
  for (const line of unmark(markdown)) {
    if (line.code) out.push({ text: take("  " + line.text.replace(/\t/g, "  "), width), code: true })
    else if (!line.text.trim()) { if (out.length && out[out.length - 1]!.text.trim()) out.push({ text: "", code: false }) }
    else for (const l of wrap(line.text, width, maxLines + 1)) out.push({ text: l, code: false })
    if (out.length > maxLines) break
  }
  while (out.length && !out[out.length - 1]!.text.trim()) out.pop()
  return out.length > maxLines ? [...out.slice(0, Math.max(0, maxLines - 1)), { text: "…", code: false }] : out
}
