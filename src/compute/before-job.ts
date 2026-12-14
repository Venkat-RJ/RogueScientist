/**
 * What has to be there before a job starts. The brief, with its goal, is the first step of work in the Laboratory
 * (src/board/order.ts), and a job is where the measuring begins: so a job asked for in a directory whose
 * Laboratory conversation is at work with no brief handed over yet is not started, and the one that asked is told
 * what is missing. Told the order in words alone, the agent measured its baseline first in three live runs out of
 * three, and the person looked at a Board with no account of the work (2026-12-07).
 *
 * It reads the record (the conversations of this directory and what their agents handed over) from the database,
 * as the check of a decision file does (trial.ts). Where nothing can be read, nothing is held back.
 */
import { Database } from "bun:sqlite"
import { existsSync, readdirSync, realpathSync, statSync } from "node:fs"
import { isAbsolute, join } from "node:path"
import { toolEnv } from "../providers/emitter"
import { dbPath } from "../store/paths"
import { splitBlocks } from "../ui/kit/blocks"

/**
 * Whether a saved reply holds a brief the Board drew. A brief the checks refused is not one: the Board showed none,
 * yet the job it was handed over for was let through (a live run, 2026-12-14).
 */
export function holdsBrief(data: string): boolean {
  let item: { text?: unknown }
  try { item = JSON.parse(data) } catch { return false }
  return typeof item.text === "string" && splitBlocks(item.text).some(p => p.kind === "block" && p.block.type === "brief")
}

/** Why a job may not start yet in this directory, in words for the agent that asked; nothing when it may. */
export function briefOwed(project: string): string | undefined {
  let db: Database
  try { db = new Database(dbPath(), { readonly: true }) } catch { return undefined }
  try {
    const real = (dir: string) => { try { return realpathSync(dir) } catch { return dir } }
    const here = real(project)
    const leads = (db.query("SELECT id, cwd FROM sessions WHERE parent_id IS NULL AND run_id IS NULL AND space = 'laboratory' AND status IN ('working', 'waiting')").all() as Array<{ id: string; cwd: string }>)
      .filter(row => real(row.cwd) === here)
    if (!leads.length) return undefined
    const handed = db.query("SELECT data FROM items WHERE session_id = ? AND kind = 'assistant' AND data LIKE '%brief%'")
    const briefed = leads.some(lead => (handed.all(lead.id) as Array<{ data: string }>).some(row => holdsBrief(row.data)))
    return briefed ? undefined : "No brief is on the Board yet, and the brief with its goal comes before the first job: hand it over in a short message now (it is read as it arrives, in the middle of your turn), then start the job. Nothing was started."
  } catch { return undefined } finally { db.close() }
}

/**
 * A job on this computer whose program is not here cannot start, and that is known before it is started: one was
 * taken, failed in the same second on "python" (this Mac has python3), and its agent found out two commands later
 * (a live run, 2026-12-08). So it is said at once, with the programs here whose name is the asked one and a
 * version ("python3" for "python"). Nothing when the program is there, or when it cannot be known from here (a job
 * with inputs runs in a copy, and the runner says what is missing in it).
 */
export function programMissing(program: string, project: string, staged: boolean, path = toolEnv().PATH ?? ""): string | undefined {
  if (isAbsolute(program)) return existsSync(program) ? undefined : `"${program}" is not a file on this computer.`
  if (program.includes("/")) return staged || existsSync(join(project, program)) ? undefined : `"${program}" is not a file in the project directory (${project}).`
  if (Bun.which(program, { PATH: path })) return undefined
  const versioned = new RegExp(`^${program.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[0-9.]+$`)
  const like = new Map<string, string>()
  for (const dir of path.split(":").filter(Boolean)) {
    let names: string[]
    try { names = readdirSync(dir) } catch { continue }
    for (const name of names) if (versioned.test(name) && !like.has(name)) like.set(name, join(dir, name))
  }
  const has = [...like].sort(([a], [b]) => a.length - b.length || a.localeCompare(b)).slice(0, 3).map(([name, at]) => `${name} (${at})`)
  return `"${program}" is not a program on this computer.${has.length ? ` It has ${has.join(", ")}.` : ""}`
}

/**
 * A job on another machine has only the files it names as inputs. A job sent to Kaggle as "python3 dir/script.py"
 * with no input ended there on "can't open file" (a live run, 2026-12-08): the script the command starts is a
 * file of this project and did not travel. Only that one word is looked at, the first after the program that is no
 * option: a later word may as well name a file the job writes. The file that was left behind, or nothing.
 */
export function scriptNotSent(argv: string[], project: string, inputs: string[]): string | undefined {
  const word = argv.slice(1).find(one => !one.startsWith("-"))
  if (!word || word.includes("=") || isAbsolute(word)) return undefined
  const clean = word.replace(/^(\.\/)+/, "")
  if (inputs.some(input => clean === input || clean.startsWith(input.replace(/\/$/, "") + "/"))) return undefined
  try { return statSync(join(project, clean)).isFile() ? clean : undefined } catch { return undefined }
}
