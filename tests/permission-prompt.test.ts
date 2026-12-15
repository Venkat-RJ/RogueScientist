/**
 * Answering a permission request: what the person can read before deciding, and what a standing
 * "always allow" answer leaves behind (a line in the conversation, and a way to take it back).
 * The keyboard side (no answer by accident while typing) runs against the real interface in e2e.test.ts.
 */
import { describe, expect, test } from "bun:test"
import { standingScope } from "../src/core/permissions"
import type { AgentEvent, PermissionRequest, Provider } from "../src/core/types"
import { bodyWindow, requestText, wrapLine } from "../src/ui/request-text"
import { makeLab, until, untimed } from "./helpers"

const OPTIONS = [{ id: "allow", label: "Allow once", kind: "allow" as const }, { id: "always", label: "Always allow Bash this session", kind: "allow-always" as const }, { id: "deny", label: "Deny", kind: "deny" as const }]
const req = (over: Partial<PermissionRequest> = {}): PermissionRequest => ({ id: "r1", tool: "Bash", toolKind: "exec", title: "rm -rf build", options: OPTIONS, ...over })

describe("wrapping a line of a request", () => {
  test("every character survives, in order, and no row is wider than asked", () => {
    const lines = [
      "short",
      "  bun test --bail && bun run check && git add -A && git commit -m 'a fairly long message that will not fit'",
      "/a/very/long/path/with/no/spaces/at/all/that/keeps/going/and/going/and/going/until/it/has/to/be/split/somewhere.ts",
      "        deeply indented python:    if x and y:   return compute(x, y, z)   # with a trailing comment",
      "宽字符也要换行而且不能丢字宽字符也要换行而且不能丢字宽字符也要换行而且不能丢字",
      "",
    ]
    for (const line of lines) for (const width of [4, 9, 20, 37, 80]) {
      const rows = wrapLine(line, width, width - 2)
      expect(rows.join("")).toBe(line)
      rows.forEach((row, i) => expect(Bun.stringWidth(row)).toBeLessThanOrEqual(Math.max(4, i ? width - 2 : width)))
    }
  })
  test("indentation is kept and a break prefers a space", () => {
    expect(wrapLine("    return compute(alpha, beta)", 80)).toEqual(["    return compute(alpha, beta)"])
    const rows = wrapLine("git commit --message hello --author someone", 24)
    expect(rows[0]).toBe("git commit --message ")
    expect(rows.every(r => !r.startsWith(" "))).toBe(true)
  })
  test("a width that makes no sense still ends", () => {
    for (const width of [0, -5, NaN, 1.5]) expect(wrapLine("some text that is longer than four", width).join("")).toBe("some text that is longer than four")
  })
  test("tabs take a known width", () => { expect(wrapLine("\tx", 10)).toEqual(["  x"]) })

  test("plain text, broken by its length, is broken as text that is measured", () => {
    // the rows as they were made before plain text had a way of its own: every width asked of the terminal's measure
    const measured = (line: string, width: number, contWidth = width): string[] => {
      const first = Math.max(4, Math.floor(width)), later = Math.max(4, Math.floor(contWidth))
      let rest = line.replace(/\t/g, "  ")
      const out: string[] = []
      while (Bun.stringWidth(rest) > (out.length ? later : first)) {
        const w = out.length ? later : first
        let head = ""
        for (const ch of rest) { if (Bun.stringWidth(head + ch) > w) break; head += ch }
        if (!head) head = [...rest][0]!
        const space = head.lastIndexOf(" ")
        const word = head.slice(space + 1) + (/^\S*/.exec(rest.slice(head.length))?.[0] ?? "")
        const fits = Bun.stringWidth(word) <= later && rest.length > head.length && !/^\s/.test(rest.slice(head.length))
        if ((fits || space > head.length * 0.6) && head.slice(0, space).trim()) head = head.slice(0, space + 1)
        out.push(head)
        rest = rest.slice(head.length)
      }
      out.push(rest)
      return out
    }
    let seed = 7
    const next = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n }
    const words = ["a", "of", "the", "score", "25.616429442261904", "src/ui/kit/stretch.ts", "x".repeat(40), "--message", "(alpha,", "beta)", "\t", "  ", "~", "漢字", "é", "🙂", "wörter"]
    let plain = 0
    for (let round = 0; round < 600; round++) {
      // two rounds in three of plain characters only, the others with wide and joined ones among them
      const from = round % 3 ? 13 : words.length
      const line = Array.from({ length: next(30) }, () => words[next(from)]!).join(next(4) ? " " : "")
      const width = [4, 7, 12, 24, 80, 1.5][next(6)]!, cont = next(2) ? width : width - 2
      expect(wrapLine(line, width, cont)).toEqual(measured(line, width, cont))
      if (/^[\x20-\x7e]*$/.test(line.replace(/\t/g, "  ")) && line.length > width) plain++
    }
    expect(plain).toBeGreaterThan(200)
  })
})

describe("the text of a request", () => {
  const all = (r: PermissionRequest, width: number, changeAbove = false) => { const t = requestText(r, width, { changeAbove }); return { ...t, flat: [...t.title, ...t.body.map(b => b.text)].join("\n") } }

  test("a long command is shown whole, however narrow the pane", () => {
    const command = "docker run --rm -v \"$PWD\":/work -w /work node:22 sh -c 'npm ci && npm run build && npm test -- --coverage --reporter=dot' && curl -fsS https://example.com/hook -d @report.json"
    for (const width of [30, 46, 72, 110]) {
      const t = all(req({ title: command, detail: `Runs the build in a container\n\n${command}` }), width)
      expect(t.body.filter(b => b.tone === "plain").map(b => b.text).join("")).toContain(command.replace(/\s+$/, ""))
      for (const row of [...t.title, ...t.body.map(b => (b.cont ? "↪ " : "") + b.text)]) expect(Bun.stringWidth(row)).toBeLessThanOrEqual(width)
    }
  })
  test("the title is shortened only when the full text follows it", () => {
    const long = "x".repeat(400)
    const withDetail = requestText(req({ title: long, detail: long }), 40)
    expect(withDetail.title.length).toBe(3); expect(withDetail.title[2]!.endsWith("…")).toBe(true)
    expect(withDetail.body.map(b => b.text).join("")).toBe(long)
    const alone = requestText(req({ title: long }), 40)
    expect(alone.title.join("")).toBe(`Permission needed  ${long}`)
  })
  test("the agent's reason stands out and is not said twice", () => {
    const t = requestText(req({ reason: "This command deletes files", detail: "Remove the build output\n\nThis command deletes files\n\nrm -rf build" }), 60)
    expect(t.body.map(b => `${b.tone}:${b.text}`)).toEqual(["reason:! This command deletes files", "plain:Remove the build output", "plain:", "plain:rm -rf build"])
  })
  test("an edit whose change is open above is not repeated, but the reason still shows", () => {
    const diff = "--- a/x.ts\n+++ b/x.ts\n@@ -1 +1 @@\n-old\n+new"
    const above = requestText(req({ tool: "Edit", toolKind: "edit", title: "Edit x.ts", detail: `outside the workspace\n\n${diff}`, reason: "outside the workspace" }), 60, { changeAbove: true })
    expect(above.body.map(b => b.tone)).toEqual(["reason", "note"]); expect(above.body[1]!.text).toContain("shown above")
    // nothing above to look at: the change itself is in the request, coloured as a change
    const here = requestText(req({ tool: "Edit", toolKind: "edit", title: "Edit x.ts", detail: diff }), 60)
    expect(here.body.map(b => b.tone)).toEqual(["plain", "plain", "plain", "del", "add"])
  })
  test("a command line that starts with a dash is not painted as a removal", () => {
    expect(requestText(req({ detail: "-rf build\n+x" }), 60).body.map(b => b.tone)).toEqual(["plain", "plain"])
  })
  test("Rogue Scientist's own questions carry their own heading", () => {
    const t = requestText(req({ heading: "Help requested", title: "Bring in Codex: review" }), 60)
    expect(t.heading).toBe("Help requested"); expect(t.title[0]).toBe("Help requested  Bring in Codex: review")
  })
  test("what does not fit scrolls, and says where you are", () => {
    expect(bodyWindow(5, 8, 0)).toEqual({ start: 0, count: 5 })
    expect(bodyWindow(40, 8, 0)).toEqual({ start: 0, count: 7, cue: "lines 1 to 7 of 40 · ↑↓ to read the rest" })
    expect(bodyWindow(40, 8, 999)).toEqual({ start: 33, count: 7, cue: "lines 34 to 40 of 40 · ↑↓ to read the rest" })
    expect(bodyWindow(40, 8, -3).start).toBe(0)
  })
})

describe("what an always-allow answer covers", () => {
  test("Rogue Scientist answers for the whole tool; an agent that remembers keeps exactly what it asked", () => {
    expect(standingScope(req(), OPTIONS[1], "Claude Code")).toBe("every later Bash request in this conversation")
    const codex = req({ tool: "shell", agentRemembers: true })
    expect(standingScope(codex, { id: "acceptForSession", label: "Always allow this command this session", kind: "allow-always" }, "Codex")).toBe("this command, for the rest of this Codex session")
    expect(standingScope(codex, { id: "x", label: "Allow always", kind: "allow-always" }, "Gemini")).toBe("what was asked here, for the rest of this Gemini session")
    expect(standingScope(req({ covers: "every later request to bring in other agents" }), OPTIONS[1], "Claude Code")).toBe("every later request to bring in other agents")
  })
})

/** An agent that asks before each of its turns, and records what it was told. */
function asker(opts: { remembers?: boolean; resume?: boolean } = {}) {
  const log: string[] = []
  let opened = 0
  const provider: Provider = {
    id: "asker", name: "Asker", kind: "native", category: "native", description: "asks every turn",
    capabilities: { resume: !!opts.resume, cancel: true, steer: false, permissions: true, models: false, switchModel: false, usage: false, cost: false, streaming: false },
    availability: async () => ({ installed: true, auth: "ok", detail: "test" }), listModels: async () => [],
    open: () => {
      opened++
      const subs = new Set<(e: AgentEvent) => void>()
      const emit = (e: AgentEvent) => subs.forEach(f => f(e))
      let n = 0
      return {
        subscribe: f => { subs.add(f); return () => subs.delete(f) },
        send: async (prompt: string) => {
          emit({ type: "turn-start" }); emit({ type: "session", nativeId: "native-1" })
          emit({ type: "permission", request: { id: `r${opened}.${++n}`, tool: untimed(prompt).startsWith("write") ? "Write" : "Bash", toolKind: "exec", title: `command ${n}`, agentRemembers: opts.remembers || undefined, options: OPTIONS } })
        },
        respondPermission: async (id, optionId) => { log.push(`${id}:${optionId}`); emit({ type: "permission-resolved", id, optionId, by: "user" }); emit({ type: "text", id: `t${id}`, text: "ok" }); emit({ type: "turn-end", reason: "completed" }) },
        cancel: async () => { emit({ type: "turn-end", reason: "cancelled" }) }, close: async () => { log.push("closed"); emit({ type: "closed" }) },
      }
    },
  }
  return { provider, log, opened: () => opened }
}
const notices = (s: { items: Array<{ kind: string; text?: string }> }) => s.items.filter(i => i.kind === "notice").map(i => i.text!)

describe("a standing permission leaves a trace and can be taken back", () => {
  test("allow once says nothing; always allow is written into the conversation with what it covers", async () => {
    const a = asker()
    const { lab } = await makeLab({}, [a.provider])
    const s = lab.createSession({ target: { provider: "asker" }, cwd: "/tmp" })
    void lab.send(s.record.id, "one"); await until(() => s.pending.length === 1)
    await lab.respondPermission(s.record.id, s.pending[0]!.id, "allow"); await lab.waitForTurn(s.record.id)
    expect(notices(s)).toEqual([]); expect(s.standing).toEqual([])

    void lab.send(s.record.id, "two"); await until(() => s.pending.length === 1)
    await lab.respondPermission(s.record.id, s.pending[0]!.id, "always"); await lab.waitForTurn(s.record.id)
    expect(notices(s)).toEqual(['Always allowed from here on: every later Bash request in this conversation. To be asked each time again, choose "Ask before every action again" in the command list.'])
    expect(s.standing).toEqual([{ what: "every later Bash request in this conversation", tool: "Bash", agent: true }])

    // from now on Rogue Scientist answers for the person, and says so in the log
    await lab.send(s.record.id, "three"); await lab.waitForTurn(s.record.id)
    expect(a.log).toEqual(["r1.1:allow", "r1.2:always", "r1.3:allow"]); expect(s.pending).toEqual([])
    await lab.shutdown()
  })

  test("taking it back makes Rogue Scientist ask again, and restarts an idle agent that can pick the conversation up", async () => {
    const a = asker({ resume: true })
    const { lab } = await makeLab({}, [a.provider])
    const s = lab.createSession({ target: { provider: "asker" }, cwd: "/tmp" })
    void lab.send(s.record.id, "one"); await until(() => s.pending.length === 1)
    await lab.respondPermission(s.record.id, s.pending[0]!.id, "always"); await lab.waitForTurn(s.record.id)
    expect(await lab.askAgain(s.record.id)).toBe(true)
    expect(s.allowed.size).toBe(0); expect(s.standing).toEqual([]); expect(s.conn).toBeUndefined(); expect(a.log).toContain("closed")
    expect(notices(s).at(-1)).toBe("Nothing is always allowed any more. Asker was restarted so that it forgets what it was allowed as well. Your next message continues this conversation.")
    // the next message starts the agent again and the person is asked
    void lab.send(s.record.id, "two"); await until(() => s.pending.length === 1)
    expect(a.opened()).toBe(2); expect(s.pending[0]!.id).toBe("r2.1")
    await lab.respondPermission(s.record.id, s.pending[0]!.id, "deny"); await lab.waitForTurn(s.record.id)
    await lab.shutdown()
  })

  test("an agent that cannot pick the conversation up again is left running, and that is said", async () => {
    const a = asker({ resume: false })
    const { lab } = await makeLab({}, [a.provider])
    const s = lab.createSession({ target: { provider: "asker" }, cwd: "/tmp" })
    void lab.send(s.record.id, "one"); await until(() => s.pending.length === 1)
    await lab.respondPermission(s.record.id, s.pending[0]!.id, "always"); await lab.waitForTurn(s.record.id)
    await lab.askAgain(s.record.id)
    expect(s.conn).toBeDefined(); expect(a.log).not.toContain("closed"); expect(s.allowed.size).toBe(0)
    expect(notices(s).at(-1)).toContain("Rogue Scientist will ask each time again. Asker may also remember what you allowed for as long as it keeps running")
    expect(s.standing.length).toBe(1) // still listed, because it may still hold
    void lab.send(s.record.id, "two"); await until(() => s.pending.length === 1) // Rogue Scientist itself no longer answers
    await lab.respondPermission(s.record.id, s.pending[0]!.id, "deny"); await lab.waitForTurn(s.record.id)
    await lab.shutdown()
  })

  test("a working agent is not interrupted: Rogue Scientist's part is taken back at once, the agent's when asked again later", async () => {
    const a = asker({ resume: true })
    const { lab } = await makeLab({}, [a.provider])
    const s = lab.createSession({ target: { provider: "asker" }, cwd: "/tmp" })
    void lab.send(s.record.id, "one"); await until(() => s.pending.length === 1)
    await lab.respondPermission(s.record.id, s.pending[0]!.id, "always"); await lab.waitForTurn(s.record.id)
    // a turn in progress: it waits on a request for another tool, which the standing answer does not cover
    void lab.send(s.record.id, "write a file"); await until(() => s.pending.length === 1)
    expect(s.pending[0]!.tool).toBe("Write"); expect(s.record.status).toBe("waiting")
    await lab.askAgain(s.record.id)
    expect(a.log).not.toContain("closed"); expect(s.conn).toBeDefined(); expect(s.allowed.size).toBe(0)
    expect(s.pending.length).toBe(1) // the open request is untouched
    expect(notices(s).at(-1)).toContain("choose this again once it has finished its turn")
    await lab.respondPermission(s.record.id, s.pending[0]!.id, "deny"); await lab.waitForTurn(s.record.id)
    await lab.askAgain(s.record.id)
    expect(a.log).toContain("closed"); expect(s.standing).toEqual([]); expect(s.conn).toBeUndefined()
    await lab.shutdown()
  })

  test("an answer the agent itself remembers is listed, is not widened by Rogue Scientist, and ends with the agent's process", async () => {
    const a = asker({ remembers: true, resume: true })
    const { lab } = await makeLab({}, [a.provider])
    const s = lab.createSession({ target: { provider: "asker" }, cwd: "/tmp" })
    void lab.send(s.record.id, "one"); await until(() => s.pending.length === 1)
    await lab.respondPermission(s.record.id, s.pending[0]!.id, "always"); await lab.waitForTurn(s.record.id)
    expect(s.allowed.size).toBe(0)
    expect(s.standing).toEqual([{ what: "Bash, for the rest of this Asker session", tool: undefined, agent: true }])
    void lab.send(s.record.id, "two"); await until(() => s.pending.length === 1) // a later request still reaches the person
    await lab.respondPermission(s.record.id, s.pending[0]!.id, "deny"); await lab.waitForTurn(s.record.id)
    await lab.terminate(s.record.id)
    expect(s.standing).toEqual([]) // the process that remembered is gone
    await lab.shutdown()
  })

  test("with nothing to take back, it says so and touches nothing", async () => {
    const a = asker({ resume: true })
    const { lab } = await makeLab({}, [a.provider])
    const s = lab.createSession({ target: { provider: "asker" }, cwd: "/tmp" })
    expect(await lab.askAgain(s.record.id)).toBe(false)
    expect(notices(s)).toEqual(["Nothing is always allowed in this conversation: you are already asked each time."])
    expect(a.log).toEqual([])
    await lab.shutdown()
  })
})
