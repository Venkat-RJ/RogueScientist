/**
 * Signing in to a service with a key the person makes on its site: login, models and logout.
 */
import { Stop } from "./errors"
import { err, out, say } from "./output"

/** login, models and logout for a service whose key the person makes on its site and pastes here once. */
export async function keyCommand(rest: string[], of: { name: string; agent: string; help: string; url: string; env: () => string | undefined; key: () => Promise<string | null>; connect: (key: string) => Promise<void>; forget: () => Promise<unknown>; models: () => Promise<Array<{ id: string; description?: string }>>; /** What this service calls it, where it is not a key. */ word?: string }): Promise<number> {
  if (!rest.length) { out(of.help); return 0 }
  if (rest.length !== 1 || !["login", "models", "logout"].includes(rest[0]!)) throw new Stop(of.help, 2)
  if (rest[0] === "models") {
    try { for (const m of await of.models()) say(of.word && m.description ? `${m.id}  (${m.description})` : m.id) } catch (e) { throw new Stop((e as Error).message, 1) }
    return 0
  }
  const env = of.env()
  if (rest[0] === "logout") {
    await of.forget()
    say(env ? `The stored key is forgotten. ${env} is still set in this shell, and Rogue Scientist uses it.` : `The stored ${of.name} key is forgotten.`)
    return 0
  }
  if (env) say(`${env} is set in this shell and is used before a stored key.`)
  else if (await of.key()) say("A key is stored already. The one you paste now replaces it.")
  const key = await readSecret(`Make a ${of.word ?? "key"} at ${of.url} and paste it here (it is not shown), then press Enter: `)
  try { await of.connect(key) } catch (e) { throw new Stop((e as Error).message, 1) }
  say(`${of.name} connected. Its models are in the model picker (F3). Try: roguescientist think ${of.agent} "What is 17 times 23?"`)
  return 0
}
/** One key pressed in answer to a question: y is yes. From a pipe there is nobody to ask, and `otherwise` is the answer. */
export async function readYes(question: string, otherwise: boolean): Promise<boolean> {
  if (!process.stdin.isTTY) return otherwise
  err(question)
  return await new Promise<boolean>((resolve, reject) => {
    const take = (chunk: Buffer) => {
      const ch = chunk.toString("utf8")[0] ?? ""
      process.stdin.setRawMode(false); process.stdin.pause(); process.stdin.off("data", take)
      err((ch === "y" || ch === "Y" ? "yes" : ch === "\x03" ? "" : "no") + "\n")
      if (ch === "\x03") reject(new Stop("Stopped. Nothing was saved.", 130)); else resolve(ch === "y" || ch === "Y")
    }
    process.stdin.setRawMode(true); process.stdin.resume(); process.stdin.on("data", take)
  })
}
/**
 * A line typed or pasted that is not shown: a key. From a terminal it is read key by key with the echo off; from a
 * pipe it is the first line. It is returned and never printed, logged or written to a file here.
 */
async function readSecret(prompt: string): Promise<string> {
  if (!process.stdin.isTTY) return ((await Bun.stdin.text()).split("\n")[0] ?? "").trim()
  err(prompt)
  return await new Promise<string>((resolve, reject) => {
    let got = ""
    const end = (then: () => void) => { process.stdin.setRawMode(false); process.stdin.pause(); process.stdin.off("data", take); err("\n"); then() }
    const take = (chunk: Buffer) => {
      for (const ch of chunk.toString("utf8")) {
        if (ch === "\r" || ch === "\n") return end(() => resolve(got.replace(/\x1b\[[0-9;]*~/g, "").trim()))
        if (ch === "\x03" || ch === "\x04") return end(() => reject(new Stop("Stopped. Nothing was saved.", 130)))
        if (ch === "\x7f" || ch === "\b") got = got.slice(0, -1)
        else if (ch >= " " || ch === "\x1b") got += ch
      }
    }
    process.stdin.setRawMode(true); process.stdin.resume(); process.stdin.on("data", take)
  })
}
