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
import { readFileSync } from "node:fs"
import { join } from "node:path"

export const PROJECT_FILE = "AGENTS.md"

export interface ProjectFile { path: string; text: string }

/** The file of the folder, where there is one with something in it. One that cannot be read is taken as none. */
export function projectFile(cwd: string): ProjectFile | undefined {
  try {
    const path = join(cwd, PROJECT_FILE)
    const text = readFileSync(path, "utf8").trim()
    return text ? { path, text } : undefined
  } catch { return undefined }
}

/** How it is given to an agent: whose words these are and where they stand, and then the file as it is. */
export const projectFileSaid = (file: ProjectFile): string =>
  `The person keeps instructions for the agents that work in this project in ${PROJECT_FILE}, in the working directory. They hold for all your work here. The file reads:\n\n${file.text}`

/** The row of the activity log for it: what was given, and how much. */
export const projectFileLogged = (file: ProjectFile): string =>
  `${PROJECT_FILE} of the project given to the agent, ${file.text.length.toLocaleString("en-US")} characters`
