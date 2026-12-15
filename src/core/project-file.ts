/**
 * The project's own instructions: `AGENTS.md` in the folder a conversation works in. It is the file the agents of
 * the command line read (Codex, opencode, Cursor and others by this name, Claude Code as CLAUDE.md), so a project
 * that has one is read here as it is read there. It holds what Rogue Scientist cannot know by itself: a deadline, a
 * rule of the task, what counts for the person.
 *
 * Until 2026-12-15 Rogue Scientist read no such file. What it told an agent stood in the code and in the
 * `instructions` line of the home's config, which holds for every project alike, and nothing could be said for one
 * project alone (asked by the person after a run on a simple task that nothing could be told was simple).
 *
 * It is read whole when the connection of a conversation to its agent opens (Lab.connect), so a change to the file
 * holds from the next start. A research path works in the folder of the one that leads and is given the same file.
 * One that only thinks is told nothing of the project and is not given it.
 */
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { join } from "node:path"

export const PROJECT_FILE = "AGENTS.md"

/** The file as it was given: where it stands, its text, and the SHA-256 of that text, which says which file it was. */
export interface ProjectFile { path: string; text: string; sha256: string }
/** A file that is there and could not be read, and why. */
export interface ProjectFileUnread { path: string; error: string }

/**
 * The file of the folder, where there is one with something in it. One that is there and cannot be read is said
 * as that, and not taken as none: an agent that worked without the person's rules for the project looked the same
 * in the record as one in a project that has none (an outside review, 2026-12-15).
 */
export function projectFile(cwd: string): ProjectFile | ProjectFileUnread | undefined {
  const path = join(cwd, PROJECT_FILE)
  try {
    const text = readFileSync(path, "utf8").trim()
    return text ? { path, text, sha256: createHash("sha256").update(text).digest("hex") } : undefined
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    return code === "ENOENT" || code === "ENOTDIR" ? undefined : { path, error: code ?? ((err as Error).message || "it could not be read") }
  }
}

/** How it is given to an agent: whose words these are and where they stand, and then the file as it is. */
export const projectFileSaid = (file: ProjectFile): string =>
  `The person keeps instructions for the agents that work in this project in ${PROJECT_FILE}, in the working directory. They hold for all your work here. The file reads:\n\n${file.text}`

/** The row of the activity log for it: what was given, how much, and the beginning of its SHA-256, which tells one text of the file from another. */
export const projectFileLogged = (file: ProjectFile): string =>
  `${PROJECT_FILE} of the project given to the agent, ${file.text.length.toLocaleString("en-US")} characters (SHA-256 ${file.sha256.slice(0, 12)})`
/** The row of the activity log for a file that is there and was not given. */
export const projectFileUnreadLogged = (file: ProjectFileUnread): string =>
  `${PROJECT_FILE} of the project could not be read (${file.error}) and was not given to the agent`
