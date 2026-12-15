/**
 * What a command writes, and text from elsewhere made safe to print on one line.
 */
export const out = (s: string) => process.stdout.write(s)
export const err = (s: string) => process.stderr.write(s)
/**
 * Text that came from a prompt, an agent or another program's history, as one line that is safe to print:
 * escape sequences and control characters in it would otherwise act on the terminal (clear it, retitle it).
 */
export const plain = (s: string) => s.replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[0-?]*[ -\/]*[@-~]/g, "").replace(/[\t\n\v\f\r]/g, " ").replace(/[\x00-\x1f\x7f-\x9f]/g, "")
export const quoted = (s: string) => { const t = plain(s); return `"${t.length > 48 ? t.slice(0, 48) + "…" : t}"` }
export const listed = (words: string[]) => (words.length > 1 ? `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}` : words.join(""))
/** One line of text output, without the control characters of whatever was stored or reported by another program. */
export const say = (line = "") => out(plain(line) + "\n")
