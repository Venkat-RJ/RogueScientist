/** Reading a diff line by line: what is a change, and what only names a file. */

export type DiffLineKind = "add" | "del" | "head" | "plain"

/**
 * What each line of a diff is. "--- a/x" and "+++ b/x" name a file only where a file starts. Inside a hunk a line
 * that begins that way is a change like any other: adding the line "++i;" is written "+++i;".
 */
export function diffKinds(lines: string[]): DiffLineKind[] {
  let body = false // inside a hunk, or under a patch's "*** Update File:" line
  return lines.map((line, i) => {
    if (line.startsWith("diff ")) { body = false; return "head" }
    if (line.startsWith("*** ")) { body = / File: /.test(line); return "head" }
    if (line.startsWith("@@")) { body = true; return "head" }
    // the next file of a diff that has no "diff" lines between its files
    if (body && line.startsWith("--- ") && !!lines[i + 1]?.startsWith("+++ ") && (lines[i + 2] ?? "@@").startsWith("@@")) body = false
    if (!body && (line.startsWith("+++") || line.startsWith("---"))) return "head"
    return line.startsWith("+") ? "add" : line.startsWith("-") ? "del" : "plain"
  })
}

/** Lines added and removed, as "+3 −1"; empty when the diff changes nothing. */
export function diffStat(diff: string | undefined): string {
  if (!diff) return ""
  let add = 0, del = 0
  for (const kind of diffKinds(diff.split("\n"))) { if (kind === "add") add++; else if (kind === "del") del++ }
  return add || del ? `+${add} −${del}` : ""
}

/** One file of a `git diff`, cut into pieces that can each be drawn by themselves. */
export interface DiffFile {
  path: string
  /** Where it was, for a rename or a copy. */
  from?: string
  /** What happened to the file as a whole, when it is more than an edit: "new file", "deleted", "renamed", "binary". */
  note?: string
  added: number
  removed: number
  /** Each hunk as a complete patch (file names and one hunk), in order. Empty for a binary file or a pure rename. */
  hunks: string[]
  /** Changed and context lines in all hunks together. */
  lines: number
}

const unquote = (name: string) => (name.startsWith('"') && name.endsWith('"') ? name.slice(1, -1).replace(/\\(["\\])/g, "$1") : name)
const stripSide = (name: string) => unquote(name.trim()).replace(/^[ab]\//, "")

/**
 * Split the output of `git diff` into its files and their hunks. A whole diff handed to a drawing component as one
 * patch shows only its first file; this is what lets every changed file be listed under its own name.
 */
export function splitGitDiff(text: string): DiffFile[] {
  const files: DiffFile[] = []
  let file: DiffFile | undefined, head: string[] = [], hunk: string[] | undefined
  /** Lines the open hunk still has to come, from its @@ line. With them, where a hunk ends is known and not guessed. */
  let left: { old: number; new: number } | undefined
  const closeHunk = () => { if (file && hunk) { file.hunks.push([...head, ...hunk].join("\n") + "\n"); hunk = undefined; left = undefined } }
  const open = (path: string) => { closeHunk(); file = { path, added: 0, removed: 0, hunks: [], lines: 0 }; files.push(file); head = []; hunk = undefined }
  const lines = text.split("\n")
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    if (hunk && file) {
      const complete = left ? left.old <= 0 && left.new <= 0 : false
      const kind = line.startsWith("\\") ? "note" : complete ? "out" : line.startsWith("+") ? "add" : line.startsWith("-") ? "del" : line.startsWith(" ") || (line === "" && (!!left || i < lines.length - 1)) ? "same" : "out"
      // without counts, a file header is the only way a hunk shows that it has ended
      const nextFile = !left && line.startsWith("--- ") && !!lines[i + 1]?.startsWith("+++ ") && (lines[i + 2] ?? "@@").startsWith("@@")
      if (kind !== "out" && !nextFile && !line.startsWith("diff --git ")) {
        if (kind === "add") { file.added++; if (left) left.new-- }
        else if (kind === "del") { file.removed++; if (left) left.old-- }
        else if (kind === "same" && left) { left.old--; left.new-- }
        hunk.push(line); file.lines++
        continue
      }
      closeHunk() // and this line is read again below, as what follows the hunk
    }
    const git = /^diff --git (.+)$/.exec(line)
    if (git) {
      // "a/path b/path": for a path with spaces the two halves are the same length, which is how it is cut
      const both = git[1]!, half = (both.length - 1) / 2
      const guess = Number.isInteger(half) && both[half] === " " && stripSide(both.slice(0, half)) === stripSide(both.slice(half + 1)) ? both.slice(half + 1) : both.slice(both.lastIndexOf(" b/") + 1)
      open(stripSide(guess))
      continue
    }
    if (line.startsWith("--- ") && lines[i + 1]?.startsWith("+++ ")) {
      // a diff without "diff --git" lines starts each file here
      if (!file || file.hunks.length) open("")
      const before = line.slice(4).trim(), after = lines[i + 1]!.slice(4).trim()
      if (after !== "/dev/null") file!.path = stripSide(after); else if (before !== "/dev/null") file!.path = stripSide(before)
      head = [line, lines[i + 1]!]
      i++
      continue
    }
    if (!file) continue
    if (line.startsWith("@@")) {
      if (!head.length) head = [`--- a/${file.path}`, `+++ b/${file.path}`]
      const m = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/.exec(line)
      left = m ? { old: Number(m[1] ?? 1), new: Number(m[2] ?? 1) } : undefined
      hunk = [line]
      continue
    }
    if (line.startsWith("new file mode")) file.note = "new file"
    else if (line.startsWith("deleted file mode")) file.note = "deleted"
    else if (line.startsWith("rename from ")) { file.from = unquote(line.slice(12)); file.note = "renamed" }
    else if (line.startsWith("rename to ")) file.path = unquote(line.slice(10))
    else if (line.startsWith("copy from ")) { file.from = unquote(line.slice(10)); file.note = "copied" }
    else if (line.startsWith("copy to ")) file.path = unquote(line.slice(8))
    else if (line.startsWith("Binary files ") || line.startsWith("GIT binary patch")) file.note = file.note ? `${file.note}, binary` : "binary"
    else if (/^(old|new) mode /.test(line) && !file.note) file.note = "mode changed"
  }
  closeHunk()
  return files
}
