/**
 * A separate process that uses a Rogue Scientist database, for tests of what two processes on one home do to each other.
 * It runs the simulated agent only and writes nowhere but the database it is given.
 *
 *   bun tests/fixtures/second-process.ts turn <database> <prompt>   a Rogue Scientist with a turn in progress. Prints one line of
 *                                                                   JSON once the turn is under way (a prompt starting
 *                                                                   with "edit": once it waits for permission), then
 *                                                                   stays until it is killed.
 *   bun tests/fixtures/second-process.ts open <database> <label>    opens the store as every Rogue Scientist command does at
 *                                                                   start, writes one session and one log entry, ends.
 *   bun tests/fixtures/second-process.ts hold <database> <ms>       holds the write lock for that long. Prints "held"
 *                                                                   once it has it.
 */
import { Database } from "bun:sqlite"
import { Lab } from "../../src/core/lab"
import { Store } from "../../src/store/db"
import { DEFAULT_CONFIG } from "../../src/config/schema"
import { simProvider } from "../../src/providers/sim"

const [mode, path, arg] = process.argv.slice(2)
if (!mode || !path || arg === undefined) { console.error("usage: bun tests/fixtures/second-process.ts turn|open|hold <database> <prompt|label|ms>"); process.exit(2) }

if (mode === "turn") {
  const store = new Store(path)
  // it asks before every action: a turn that waits for permission is what the tests of two processes need
  const lab = new Lab({ store, config: { config: { ...structuredClone(DEFAULT_CONFIG), permission_mode: "ask" }, issues: [], path: `${path}.yaml`, exists: false }, providers: [simProvider] })
  await lab.refreshProviders()
  const s = lab.createSession({ target: { provider: "sim" }, cwd: "/tmp" })
  void lab.send(s.record.id, arg)
  const under = () => (/^edit\b/.test(arg) ? s.pending.length === 1 : s.items.some(i => i.kind === "assistant" || i.kind === "tool"))
  while (!under()) await new Promise(r => setTimeout(r, 10))
  lab.flush()
  console.log(JSON.stringify({ session: s.record.id, owner: store.owner }))
  setInterval(() => {}, 1000) // the turn stays in progress until the test ends this process
} else if (mode === "open") {
  const store = new Store(path)
  store.saveSession({ id: arg, title: arg, provider: "sim", cwd: "/tmp", origin: "roguescientist", status: "idle", createdAt: 1, updatedAt: 2 })
  store.logEvent({ sessionId: arg, type: "session.created", source: "roguescientist", summary: arg })
  store.close()
  console.log("ok")
} else if (mode === "hold") {
  const db = new Database(path)
  db.exec("PRAGMA busy_timeout = 5000")
  db.exec("BEGIN IMMEDIATE")
  console.log("held")
  await new Promise(r => setTimeout(r, Number(arg)))
  db.exec("COMMIT")
  db.close()
} else { console.error(`unknown mode ${mode}`); process.exit(2) }
