/**
 * The web for every agent: a search carried by a signed-in service, a page opened by plain code, and the record
 * of prior work both are kept in. No test here asks anything of the web: the search is a route made for the test
 * or the simulated one, and a page comes from a stand-in for `fetch`.
 */
import { afterEach, describe, expect, test } from "bun:test"
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { askNote, askPage, askSearch, PAGE_AT_ONCE } from "../src/prior/asked"
import { entities, openPage, pageText, privateHost, webAddress } from "../src/prior/page"
import { NoSearch, searchRoutes, searchWeb, simSearchRoute, type SearchRoute } from "../src/prior/search"
import { addRow, addressKey, bestClaimed, claimOrder, keepSurvey, linesOfWork, nearSearches, priorDir, readBefore, readRows, readSurvey, searchedBefore, sameClaim, sourcesOf, standingOf, surveyOf, workName, type PriorRow } from "../src/prior/store"
import { SURVEY, SURVEY_SKILL, SURVEY_TITLE, plainOf, plainRows, recordHas, recordSaid, sameLine, surveyParts, surveySaid, surveyTask } from "../src/prior/survey"
import { FOLD_SAID, bestLine, countsLine, pageLines, priorView, surveyLine } from "../src/ui/kit/prior"
import { pathOf } from "../src/core/name"
import { THOUGHT } from "../src/collab/second"
import { searchReader } from "../src/prior/claude-search"
import { TOOLS } from "../src/providers/tools"
import { tempDir } from "./helpers"

const signal = new AbortController().signal
const realFetch = globalThis.fetch
afterEach(() => { globalThis.fetch = realFetch })
/** Stands in for the web: each address answers with what the test gives it, and every address asked is noted. */
function web(pages: Record<string, () => Response>) {
  const asked: string[] = []
  globalThis.fetch = (async (input: unknown) => {
    const url = String(input)
    asked.push(url)
    const page = pages[url]
    return page ? page() : new Response("nothing here", { status: 404, statusText: "Not Found" })
  }) as unknown as typeof fetch
  return asked
}
const html = (body: string, title = "A page") => new Response(`<!doctype html><html><head><title>${title}</title><style>p{color:red}</style></head><body>${body}</body></html>`, { headers: { "content-type": "text/html; charset=utf-8" } })

describe("a page as text", () => {
  test("what a reader sees stays, and scripts, styles, menus and hidden parts go", async () => {
    const page = await pageText(`<html><head><title>Packing &amp; search</title><script>var a = "<p>no</p>"</script></head><body>
      <nav><a href="/home">Home</a></nav><!-- a note -->
      <h1>Results <em>so far</em></h1><p data-x="a>b">A score of 124,784 &lt; the last &#8212; see <a href="/paper?a=1&amp;b=2">the <b>paper</b></a>.</p>
      <ul><li>one</li><li>two</li></ul><div hidden>not shown</div><script>bad()</script></body></html>`, "https://example.org/dir/page")
    expect(page.title).toBe("Packing & search")
    expect(page.text).toBe("# Results so far\n\nA score of 124,784 < the last \u2014 see the paper.\n\n- one\n- two")
    expect(page.links).toEqual([{ title: "the paper", url: "https://example.org/paper?a=1&b=2" }])
  })
  test("text set as written keeps its spaces and line breaks", async () => {
    const page = await pageText("<p>Run   it:</p><pre>for i in range(3):\n    print(i)   # three</pre><p>Then   stop.</p>", "https://example.org/")
    expect(page.text).toBe("Run it:\n\nfor i in range(3):\n    print(i)   # three\n\nThen stop.")
  })
  test("a link is listed once, without what follows '#', and the page's own address is no link", async () => {
    const page = await pageText('<a href="#top">top</a><a href="/a#x">first</a><a href="/a#y">again</a><a href="mailto:x@example.org">mail</a><a href="https://other.org/">other</a>', "https://example.org/")
    expect(page.links).toEqual([{ title: "first", url: "https://example.org/a" }, { title: "other", url: "https://other.org/" }])
  })
  test("named and numbered characters are read", () => {
    expect(entities("a &amp; b &lt;c&gt; &#65;&#x42; &nbsp;&unknown; &#0;")).toBe("a & b <c> AB  &unknown; &#0;".replace(" ", " "))
  })
})

describe("only the web is opened", () => {
  test("this computer and private networks are no part of the web", () => {
    for (const host of ["localhost", "app.localhost", "printer.local", "127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "[::1]", "fd00::1", "fe80::1", "::ffff:127.0.0.1"]) expect([host, privateHost(host)]).toEqual([host, true])
    for (const host of ["example.org", "arxiv.org", "8.8.8.8", "172.32.0.1", "2606:4700::1111"]) expect([host, privateHost(host)]).toEqual([host, false])
  })
  test("an address is refused in words that say why", () => {
    const refusal = (given: unknown) => { try { webAddress(given); return "opened" } catch (e) { return (e as Error).message } }
    expect(refusal("")).toContain("An address is required")
    expect(refusal("arxiv.org/abs/1")).toContain("is not an address")
    expect(refusal("file:///etc/passwd")).toContain("only http and https are opened")
    expect(refusal("http://127.0.0.1:8080/x")).toBe("127.0.0.1 is on this computer or inside a private network, and only the web is opened")
    // a number that is an address of this computer written another way
    expect(refusal("http://2130706433/")).toContain("on this computer")
    expect(refusal("https://name:secret@example.org/")).toContain("name and password")
    expect(refusal("https://example.org/a")).toBe("opened")
  })
  test("a page that sends on to this computer is not followed there", async () => {
    const asked = web({
      "https://example.org/go": () => new Response(null, { status: 302, headers: { location: "http://localhost:8080/admin" } }),
      "https://example.org/far": () => new Response(null, { status: 301, headers: { location: "/near" } }),
      "https://example.org/near": () => html("<p>Here.</p>", "Near"),
    })
    await expect(openPage("https://example.org/go", signal)).rejects.toThrow("sends on to an address that is not opened: localhost is on this computer")
    expect(asked).toEqual(["https://example.org/go"])
    const page = await openPage("https://example.org/far", signal)
    expect(page).toMatchObject({ url: "https://example.org/far", landed: "https://example.org/near", title: "Near", text: "Here.", type: "text/html" })
  })
  test("what a server refuses is said with its number, and what is no text comes as it is", async () => {
    web({
      "https://example.org/pdf": () => new Response(new Uint8Array([37, 80, 68, 70, 0, 1, 2]), { headers: { "content-type": "application/pdf" } }),
      "https://example.org/data": () => new Response('{"score": 1}', { headers: { "content-type": "application/json" } }),
      "https://example.org/shut": () => new Response("<h1>Forbidden</h1>", { status: 403, statusText: "Forbidden" }),
    })
    await expect(openPage("https://example.org/shut", signal)).rejects.toThrow("example.org answered HTTP 403 Forbidden: Forbidden")
    await expect(openPage("https://example.org/gone", signal)).rejects.toThrow("example.org answered HTTP 404")
    const pdf = await openPage("https://example.org/pdf", signal)
    expect(pdf.text).toBe(""); expect(pdf.type).toBe("application/pdf"); expect(pdf.bytes?.length).toBe(7)
    expect((await openPage("https://example.org/data", signal)).text).toBe('{"score": 1}')
  })
})

describe("the record of prior work", () => {
  test("rows are added a line each and read in their order, and a line that is no row is passed over", () => {
    const project = tempDir()
    expect(readRows(project)).toEqual([])
    const a: PriorRow = { kind: "search", at: 1, by: "s1", query: "square packing", through: "Sim", found: [{ title: "One", url: "https://example.org/1" }] }
    const b: PriorRow = { kind: "page", at: 2, by: "s2", url: "https://example.org/1", title: "One", chars: 10, file: "x.txt" }
    addRow(project, a); addRow(project, b)
    writeFileSync(join(priorDir(project), "record.jsonl"), readFileSync(join(priorDir(project), "record.jsonl"), "utf8") + '{"kind":"search","at":3,"query":"cut sh\n{"kind":"other","at":4}\n')
    expect(readRows(project)).toEqual([a, b])
  })
  test("two ways of writing one address are one source, and two pages are two", () => {
    const same = ["https://www.Example.org/a/", "http://example.org/a", "https://example.org/a#part", "https://example.org/a?utm_source=x"]
    expect(new Set(same.map(addressKey)).size).toBe(1)
    expect(addressKey("https://example.org/a?id=2")).not.toBe(addressKey("https://example.org/a?id=3"))
    expect(addressKey("https://example.org/a?b=1&a=2")).toBe(addressKey("https://example.org/a?a=2&b=1"))
  })
  test("the sources are what searches found and agents opened, each once, with its latest reading", () => {
    const rows: PriorRow[] = [
      { kind: "search", at: 1, query: "a", found: [{ title: "One", url: "https://example.org/1" }, { title: "", url: "https://example.org/2" }] },
      { kind: "search", at: 2, query: "b", found: [{ title: "One again", url: "https://www.example.org/1/" }] },
      { kind: "search", at: 3, query: "c", found: [], failed: "no service" },
      { kind: "page", at: 4, url: "https://example.org/2", title: "Two", chars: 5, file: "two.txt" },
      { kind: "page", at: 5, url: "https://example.org/3", failed: "HTTP 404" },
      { kind: "page", at: 6, url: "https://short.example/x", landed: "https://example.org/4", title: "Four", chars: 7, file: "four.txt" },
    ]
    expect(sourcesOf(rows).map(s => [s.url, s.title, s.found, s.read?.file ?? "not read"])).toEqual([
      ["https://example.org/1", "One", 2, "not read"], ["https://example.org/2", "Two", 1, "two.txt"], ["https://example.org/4", "Four", 0, "four.txt"],
    ])
    expect(searchedBefore(rows, "  A ")?.at).toBe(1)
    // a search that failed is no search to answer from
    expect(searchedBefore(rows, "c")).toBeUndefined()
  })
})

describe("the search through Claude, read from what its command sends", () => {
  const init = (over: Record<string, unknown> = {}) => JSON.stringify({ type: "system", subtype: "init", tools: ["WebSearch"], mcp_servers: [], apiKeySource: "none", model: "claude-haiku-5-5", ...over })
  const asks = JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "WebSearch", input: { query: "square packing records", mode: "standard" } }] } })
  const returns = JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", content: "Web search results ..." }] },
    tool_use_result: { query: "square packing records", results: [{ tool_use_id: "t1", content: [{ title: "Packings", url: "https://example.org/p" }, { title: "", url: "https://example.org/q" }] }, "Two pages list the best known packings."], durationSeconds: 4.9 } })
  test("the search is in hand the moment it returns: the links, what the service wrote, and the words it used", () => {
    const r = searchReader()
    expect(r.take(init())).toBe(false)
    expect(r.take("not json")).toBe(false)
    expect(r.take(asks)).toBe(false)
    expect(r.take(returns)).toBe(true)
    expect(r.found).toEqual({ links: [{ title: "Packings", url: "https://example.org/p" }, { title: "", url: "https://example.org/q" }], said: "Two pages list the best known packings.", sent: "square packing records", model: "claude-haiku-5-5" })
    expect(r.failed).toBeUndefined()
  })
  test("a command that was not started with only its search, or not on the subscription, gives no result", () => {
    for (const [over, said] of [[{ tools: ["WebSearch", "Bash"] }, "it had 2 tools of its own"], [{ mcp_servers: [{ name: "x" }] }, "it had 1 MCP servers"], [{ apiKeySource: "ANTHROPIC_API_KEY" }, "signed in by ANTHROPIC_API_KEY and not by the subscription"]] as const) {
      const r = searchReader()
      expect(r.take(init(over))).toBe(true)
      r.take(asks); r.take(returns)
      expect(r.found).toBeUndefined()
      expect(r.failed).toContain(said)
    }
  })
  test("a search that failed, a limit, and an answer with no search are each said as what they were", () => {
    const failedTool = searchReader()
    failedTool.take(init()); failedTool.take(asks)
    expect(failedTool.take(JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", is_error: true, content: "Web search is not available" }] }, tool_use_result: "Error: Web search is not available" }))).toBe(true)
    expect(failedTool.failed).toBe("Claude's web search failed: Web search is not available")
    const limit = searchReader()
    limit.take(init())
    expect(limit.take(JSON.stringify({ type: "result", subtype: "success", is_error: true, result: "You've hit your usage limit. It resets at 3pm." }))).toBe(true)
    expect(limit.failed).toBe("Claude did not search: You've hit your usage limit. It resets at 3pm.")
    const spoke = searchReader()
    spoke.take(init()); spoke.take(JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: "I know this one already." }] } }))
    expect(spoke.take(JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "I know this one already." }))).toBe(true)
    expect(spoke.failed).toBe("Claude answered without searching: I know this one already.")
  })
})

describe("which service carries a search", () => {
  const route = (id: string, does: Partial<SearchRoute>): SearchRoute => ({ id, name: id.toUpperCase(), async unready() { return undefined }, async search() { return { links: [], said: "" } }, ...does })
  test("the first that answers carries it, and what the ones before it said is told", async () => {
    const calls: string[] = []
    const got = await searchWeb("x", signal, [
      route("a", { async unready() { return "not installed" } }),
      route("b", { async search() { calls.push("b"); throw new Error("its usage limit is reached") } }),
      route("c", { async search(q) { calls.push("c"); return { links: [{ title: "T", url: "https://example.org/t" }], said: `found for ${q}` } } }),
      route("d", { async search() { calls.push("d"); return { links: [], said: "" } } }),
    ])
    expect(got.route.id).toBe("c")
    expect(got.searched.said).toBe("found for x")
    expect(got.passed).toEqual(["A: not installed", "B: its usage limit is reached"])
    expect(calls).toEqual(["b", "c"])
  })
  test("when none searched, each one's reason is said", async () => {
    await expect(searchWeb("x", signal, [])).rejects.toThrow("No signed-in service that can search the web is available here.")
    const none = searchWeb("x", signal, [route("a", { async unready() { return "not installed" } }), route("b", { async search() { throw new Error("not signed in") } })])
    await expect(none).rejects.toBeInstanceOf(NoSearch)
    await expect(none).rejects.toThrow("No service searched the web. A: not installed B: not signed in")
  })
  test("the person's setting and the services that are loaded decide which are asked", () => {
    const before = { search: process.env.ROGUESCIENTIST_SEARCH, providers: process.env.ROGUESCIENTIST_PROVIDERS }
    const set = (search?: string, providers?: string) => {
      if (search === undefined) delete process.env.ROGUESCIENTIST_SEARCH; else process.env.ROGUESCIENTIST_SEARCH = search
      if (providers === undefined) delete process.env.ROGUESCIENTIST_PROVIDERS; else process.env.ROGUESCIENTIST_PROVIDERS = providers
      return searchRoutes().map(r => r.id)
    }
    try {
      expect(set()).toEqual(["claude-cli"])
      expect(set("off")).toEqual([])
      expect(set("sim")).toEqual(["sim"])
      expect(set("claude-cli")).toEqual(["claude-cli"])
      expect(set("codex-cli")).toEqual([])
      // a run that loads only the simulated agent reaches no real service for a search either
      expect(set(undefined, "sim")).toEqual([])
      expect(set(undefined, "sim,claude-cli")).toEqual(["claude-cli"])
    } finally { set(before.search, before.providers) }
  })
})

describe("what an agent gets back, and what is kept", () => {
  test("a search is kept the moment it returns, and the same words are then answered from the record", async () => {
    const project = tempDir()
    let asked = 0
    const counting: SearchRoute = { ...simSearchRoute, name: "Sim", async search(q, s) { asked++; return simSearchRoute.search(q, s) } }
    const first = await askSearch(project, { query: "  best known   square packing " }, signal, "lead", [counting])
    expect(first.ok).toBe(true)
    expect(first.output).toContain('Searched the web through Sim (sim), 1 s: "best known square packing"')
    expect(first.output).toContain("3 results.")
    expect(first.output).toContain("1. Simulated result 1 for best known square packing\n   https://example.org/sim/best-known-square-packing/1")
    expect(first.output).toContain("What the search service wrote of these results (its own summary, not a reading of the pages):\nA simulated search: nothing was asked of the web.")
    expect(first.output).toContain("Kept as search 1 in the project's record of prior work (.roguescientist-research/prior-work/record.jsonl).")
    expect(readRows(project)).toMatchObject([{ kind: "search", by: "lead", query: "best known square packing", through: "Sim", model: "sim", found: [{ url: "https://example.org/sim/best-known-square-packing/1" }, {}, {}] }])
    // another agent, the same words written another way: the web is not asked
    const second = await askSearch(project, { query: "Best known square packing" }, signal, "path-1", [counting])
    expect(second.output).toContain("These words were searched before in this project,")
    expect(second.output).toContain("by another agent of this project, through Sim. Nothing was asked of the web now")
    expect(second.output).toContain("3 results for \"best known square packing\".")
    expect(asked).toBe(1)
    expect(readRows(project).length).toBe(1)
    const own = await askSearch(project, { query: "best known square packing" }, signal, "lead", [counting])
    expect(own.output).toContain("by this conversation")
    const anew = await askSearch(project, { query: "best known square packing", again: true }, signal, "path-1", [counting])
    expect(anew.output).toContain("Kept as search 2")
    expect(asked).toBe(2)
  })
  test("an agent that words its search another way is told what the project searched with close words", async () => {
    const project = tempDir()
    // the words of two real agents that were asked one question (2026-12-12)
    const first = "smallest known square packing 11 unit squares side length Erich Friedman Packing Center", second = "packing unit squares into square 11"
    await askSearch(project, { query: first }, signal, "a", [simSearchRoute])
    await askSearch(project, { query: "weather in Paris tomorrow" }, signal, "a", [simSearchRoute])
    web({ "https://example.org/sim/weather-in-paris-tomorrow/1": () => html("<p>Rain.</p>") })
    await askPage(project, { url: "https://example.org/sim/weather-in-paris-tomorrow/1" }, signal, "a")
    expect(nearSearches(readRows(project), second).map(r => r.query)).toEqual([first])
    const got = await askSearch(project, { query: second }, signal, "b", [simSearchRoute])
    expect(got.output).toMatch(new RegExp(`\\nSearched before in this project with words close to these \\(the same words are answered from the record\\):\\n- "${first}", [^\\n]+, 3 results\\n\\nKept as search 3 in the project's record of prior work \\(\\.roguescientist-research/prior-work/record\\.jsonl\\), which holds 1 page read\\.$`))
    // words that share less than half with any earlier search are told of none
    expect((await askSearch(project, { query: "transformer attention paper" }, signal, "b", [simSearchRoute])).output).not.toContain("Searched before in this project")
    // more than five close searches: the latest five by their words, the rest counted
    for (let i = 0; i < 7; i++) await askSearch(project, { query: `square packing record ${i}` }, signal, "a", [simSearchRoute])
    const many = (await askSearch(project, { query: "square packing record" }, signal, "b", [simSearchRoute])).output
    expect(many).toContain('- "square packing record 6", ')
    expect(many).not.toContain('- "square packing record 1", ')
    // seven of them, and the two searches of the two agents above, which share "square" and "packing"
    expect(many).toContain("- and 4 more of them in the record")
  })
  test("a search that failed is kept as failed and said as what it was, and it answers no later search", async () => {
    const project = tempDir()
    const failed = await askSearch(project, { query: "this will fail" }, signal, "lead", [simSearchRoute])
    expect(failed).toEqual({ ok: false, output: "No service searched the web. Simulated search: The simulated search failed, as asked." })
    expect(readRows(project)).toMatchObject([{ kind: "search", query: "this will fail", found: [], failed: "No service searched the web. Simulated search: The simulated search failed, as asked." }])
    expect((await askSearch(project, { query: "" }, signal)).output).toBe("The words to search for are required.")
    expect((await askSearch(project, { query: "anything" }, signal, "lead", [])).output).toBe("No signed-in service that can search the web is available here.")
    expect(readRows(project).length).toBe(2)
  })
  test("a page is kept as a file with its links, a second reading comes from that file, and a result says it was read", async () => {
    const project = tempDir()
    const asked = web({ "https://example.org/sim/packing/1": () => html('<h1>Packing</h1><p>The best known side is 22.0771.</p><a href="/cites/a">A cited paper</a>', "Packing records") })
    const first = await askPage(project, { url: "https://example.org/sim/packing/1" }, signal, "path-1")
    expect(first.ok).toBe(true)
    const file = /Kept at (\S+\.txt), the links at its end\./.exec(first.output)?.[1]
    expect(file).toStartWith(".roguescientist-research/prior-work/pages/example.org-sim-packing-1-")
    const kept = "# Packing\n\nThe best known side is 22.0771.\nA cited paper\n\nLinks of this page:\n- A cited paper: https://example.org/cites/a"
    expect(first.output).toBe(`Packing records\nhttps://example.org/sim/packing/1\nRead now: 56 characters of text and 1 link. Kept at ${file}, the links at its end.\n\n${kept}`)
    expect(readFileSync(join(project, file!), "utf8")).toBe(kept)
    expect(readRows(project)).toMatchObject([{ kind: "page", by: "path-1", url: "https://example.org/sim/packing/1", title: "Packing records", type: "text/html", links: 1, file }])
    // the lead opens the same page, written another way: it is given from the file
    const second = await askPage(project, { url: "http://www.example.org/sim/packing/1/" }, signal, "lead")
    expect(second.output).toContain("by another agent of this project and not fetched again now")
    expect(second.output).toContain("The best known side is 22.0771.")
    expect(asked).toEqual(["https://example.org/sim/packing/1"])
    // a search that finds this address says it was read, and where it is kept
    const found = await askSearch(project, { query: "packing" }, signal, "lead", [simSearchRoute])
    expect(found.output).toContain(`   https://example.org/sim/packing/1\n   Read `)
    expect(found.output).toContain(`by another agent of this project, kept at ${file}`)
    await askPage(project, { url: "https://example.org/sim/packing/1", again: true }, signal, "lead")
    expect(asked.length).toBe(2)
    expect(sourcesOf(readRows(project)).find(s => s.url.endsWith("/packing/1"))?.read?.by).toBe("lead")
  })
  test("a long page is given a part at a time, and what could not be read is kept as a failure", async () => {
    const project = tempDir()
    const long = Array.from({ length: 9000 }, (_, i) => `word${i}`).join(" ")
    web({ "https://example.org/long": () => html(`<p>${long}</p>`), "https://example.org/paper.pdf": () => new Response(new Uint8Array([37, 80, 68, 70, 0]), { headers: { "content-type": "application/pdf" } }) })
    const first = await askPage(project, { url: "https://example.org/long" }, signal)
    expect(first.output).toContain(`Characters 1 to ${PAGE_AT_ONCE.toLocaleString("en-US")} of ${long.length.toLocaleString("en-US")}:`)
    expect(first.output).toContain(`more characters. They are in the kept file, and this tool gives them from "offset": ${PAGE_AT_ONCE + 1}.`)
    // asked by a conversation with no id: the record names no one, and nothing is said of who it was
    const next = await askPage(project, { url: "https://example.org/long", offset: PAGE_AT_ONCE + 1 }, signal)
    expect(next.output).toMatch(/\nRead [^\n]*\d and not fetched again now: 79,889 characters of text/)
    expect(next.output).toContain(`Characters ${(PAGE_AT_ONCE + 1).toLocaleString("en-US")} to ${(2 * PAGE_AT_ONCE).toLocaleString("en-US")} of 79,889:`)
    const last = await askPage(project, { url: "https://example.org/long", offset: 2 * PAGE_AT_ONCE + 1 }, signal)
    expect(last.output).toEndWith("word8999")
    const pdf = await askPage(project, { url: "https://example.org/paper.pdf" }, signal)
    expect(pdf.output).toMatch(/^https:\/\/example\.org\/paper\.pdf\nIt is application\/pdf and no text: 5 bytes\. Kept as it came at \.roguescientist-research\/prior-work\/pages\/example\.org-paper\.pdf-[0-9a-f]{8}\.pdf\.$/)
    expect(existsSync(join(project, /at (\S+\.pdf)\.$/.exec(pdf.output)![1]!))).toBe(true)
    const gone = await askPage(project, { url: "https://example.org/gone" }, signal, "lead")
    // a page that a browser draws with scripts is sent with no text: that is said, and no empty file is kept
    web({ "https://example.org/app": () => html('<div id="root"></div><script>draw()</script>', "An app") })
    expect((await askPage(project, { url: "https://example.org/app" }, signal)).output).toBe("An app\nhttps://example.org/app\nRead now: the page as sent holds no text and no links. Scripts are not run here, so a page that a browser draws with them reads as empty.")
    expect(readBefore(project, readRows(project), "https://example.org/app")).toBeUndefined()
    web({})
    expect(gone).toEqual({ ok: false, output: "example.org answered HTTP 404 Not Found: nothing here" })
    const local = await askPage(project, { url: "http://localhost:3000/" }, signal, "lead")
    expect(local.ok).toBe(false)
    expect(readRows(project).filter(r => "failed" in r && r.failed).map(r => r.kind === "page" && r.url)).toEqual(["https://example.org/gone", "http://localhost:3000/"])
    // a page that failed is asked again the next time
    expect(readBefore(project, readRows(project), "https://example.org/gone")).toBeUndefined()
  })
})

describe("the two tools every agent has", () => {
  test("they are in the list, ask no permission, and so are there for an agent that may only read", () => {
    const names = TOOLS.filter(t => !t.gated).map(t => t.name)
    expect(names).toContain("web_search"); expect(names).toContain("open_page")
    const search = TOOLS.find(t => t.name === "web_search")!, page = TOOLS.find(t => t.name === "open_page")!
    expect([search.kind, page.kind]).toEqual(["fetch", "fetch"])
    expect(search.title({ query: "square   packing\nrecords" })).toBe("Search the web: square packing records")
    expect(page.title({ url: "https://example.org/a" })).toBe("Open https://example.org/a")
  })
  test("run as the agent loop runs them, with the simulated search, they keep what they did under the conversation's id", async () => {
    const project = tempDir(), before = process.env.ROGUESCIENTIST_SEARCH
    process.env.ROGUESCIENTIST_SEARCH = "sim"
    try {
      web({ "https://example.org/sim/prior-work/1": () => html("<p>Read me.</p>", "First") })
      const found = await TOOLS.find(t => t.name === "web_search")!.run({ query: "prior work" }, project, signal, "s-lead")
      expect(found.ok).toBe(true)
      const opened = await TOOLS.find(t => t.name === "open_page")!.run({ url: "https://example.org/sim/prior-work/1" }, project, signal, "s-path")
      expect(opened.output).toContain("Read me.")
      expect(readRows(project).map(r => [r.kind, r.by])).toEqual([["search", "s-lead"], ["page", "s-path"]])
    } finally { if (before === undefined) delete process.env.ROGUESCIENTIST_SEARCH; else process.env.ROGUESCIENTIST_SEARCH = before }
  })
})

// The person asked where the survey was (2026-12-12), of a run in which the one that led searched after its first
// paths and no sub agent searched. What a survey leaves behind is notes, and they are rows as the rest.
describe("a note of a source", () => {
  test("it is kept as a row, what is said back says where it stands, and the source stands as its latest note has it", async () => {
    const project = tempDir()
    web({ "https://example.org/table": () => html("<p>n = 11: 3.8771</p>", "Best known packings") })
    await askPage(project, { url: "https://example.org/table" }, signal, "survey")
    const first = (await askNote(project, { url: "https://www.example.org/table/", what: "table of results", does: "One row for each n.", claim: "Side 3.8771 for n = 11.", score: 3.8771 }, signal, "survey")).output.split("\n")
    expect(first[0]).toBe("Noted in the project's record of prior work (.roguescientist-research/prior-work/record.jsonl): Best known packings")
    expect(first[1]).toMatch(/^The record holds a reading of this address, .+ by this conversation, kept at \.roguescientist-research\/prior-work\/pages\/example\.org-table-[0-9a-f]{8}\.txt\.$/)
    expect(first[2]).toBe("The record now holds 1 source with a note, 1 of them with a number.")
    // a later note of the same address, by another agent, of an address nobody opened, with a number written as text
    const later = (await askNote(project, { url: "https://example.org/table", replayed: "Ran it here: 3.8812." }, signal, "path")).output.split("\n")
    expect(later[2]).toMatch(/^It was noted before, .+ by another agent of this project\. Both rows stay in the record, and the source stands as this note has it, with what this note leaves out as the earlier one had it\.$/)
    const unread = (await askNote(project, { url: "https://example.org/paper", title: "A paper", does: "Proves a bound.", score: "4.25" }, signal, "path")).output.split("\n")
    expect(unread).toEqual(["Noted in the project's record of prior work (.roguescientist-research/prior-work/record.jsonl): A paper", "The record holds no reading of this address: the note stands beside no kept page.", "The record now holds 2 sources with a note, 2 of them with a number."])
    const sources = sourcesOf(readRows(project))
    expect(sources.map(x => [x.title, standingOf(x), x.note?.score, x.note?.does, x.note?.replayed, x.note?.by])).toEqual([
      ["Best known packings", "replayed", 3.8771, "One row for each n.", "Ran it here: 3.8812.", "path"],
      ["A paper", "noted", 4.25, "Proves a bound.", undefined, "path"],
    ])
    expect(bestClaimed(sources, true)?.title).toBe("Best known packings"); expect(bestClaimed(sources, false)?.title).toBe("A paper")
  })
  test("one claim written with more or fewer digits is one claim, and the source with the most digits is the best claimed", () => {
    // as a live run had it: sources wrote Trump's side as 3.87708, 3.877084, 3.8771 and with fifteen digits
    expect(sameClaim(3.87708, 3.877083590022814)).toBe(true); expect(sameClaim(3.877084, 3.877083590022814)).toBe(true); expect(sameClaim(3.8771, 3.877084)).toBe(true)
    expect(sameClaim(3.87708, 3.877084)).toBe(true); expect(sameClaim(4, 3.877)).toBe(false); expect(sameClaim(3.879, 3.8771)).toBe(false); expect(sameClaim(3.87, 3.88)).toBe(false)
    expect(sameClaim(-0.523, -0.5234)).toBe(true); expect(sameClaim(0.9, 0.87)).toBe(false); expect(sameClaim(0.0871, 0.08712)).toBe(true); expect(sameClaim(124784, 124784)).toBe(true); expect(sameClaim(124784, 124785)).toBe(false)
    const note = (url: string, score: number): PriorRow => ({ kind: "note", at: 1, url, title: url.split("/").at(-1)!, score })
    const sources = sourcesOf([note("https://example.org/rounded", 3.87708), note("https://example.org/exact", 3.877083590022814), note("https://example.org/six", 3.877084), note("https://example.org/worse", 3.886)])
    expect(bestClaimed(sources, true)?.title).toBe("exact"); expect(bestClaimed(sources, false)?.title).toBe("worse")
    expect([3.8771, 3.886, 3.87708, 3.877083590022814, 3.877084].sort(claimOrder(true))).toEqual([3.877083590022814, 3.877084, 3.87708, 3.8771, 3.886])
    expect([3.8771, 3.886, 3.877083590022814].sort(claimOrder(false))).toEqual([3.886, 3.877083590022814, 3.8771])
  })
  test("a note holds what a literature survey needs, and what is said back lists the lines of work the record has", async () => {
    const project = tempDir()
    const first = (await askNote(project, { url: "https://example.org/trump", title: "Eleven squares", authors: "Trump", year: 1979, what: "packing", line: "Packings built by hand", does: "Six squares straight, five tilted." }, signal, "sv")).output.split("\n")
    expect(first.at(-1)).toBe("Lines of work in the record: Packings built by hand (1).")
    // the same line in other letters is the same line; a year that is no year is left out; a note may name only how a work stands to others
    await askNote(project, { url: "https://example.org/friedman", title: "A survey", authors: "Friedman", year: "2009", line: "packings built by  hand", relates: "Collects Trump 1979 and what came after." }, signal, "sv")
    await askNote(project, { url: "https://example.org/anneal", authors: "Gensane, Ryckelynck", year: 2005.5, line: "Search by computer", does: "Annealing." }, signal, "sv")
    const last = (await askNote(project, { url: "https://example.org/code", title: "squarepack", does: "Code." }, signal, "sv")).output.split("\n")
    expect(last.at(-1)).toBe("Lines of work in the record: Packings built by hand (2) · Search by computer (1). 1 noted source names no line.")
    const sources = sourcesOf(readRows(project))
    expect(sources.map(x => [x.note?.authors, x.note?.year, x.note?.line, x.note?.relates])).toEqual([
      ["Trump", 1979, "Packings built by hand", undefined], ["Friedman", 2009, "packings built by hand", "Collects Trump 1979 and what came after."],
      ["Gensane, Ryckelynck", undefined, "Search by computer", undefined], [undefined, undefined, undefined, undefined],
    ])
    // a work is cited by who wrote it and when, and by its title where no author was noted
    expect(sources.map(workName)).toEqual(["Trump 1979", "Friedman 2009", "Gensane, Ryckelynck", "squarepack"])
    const cite = (authors: string, year?: number) => workName({ url: "u", title: "T", seen: 0, found: 0, note: { kind: "note", at: 0, url: "u", authors, ...(year ? { year } : {}) } })
    expect([cite("Trump, W.", 1979), cite("Berthold, Kamp, Mexi", 2026), cite("Berthold et al.", 2026), cite("Berthold and others"), cite("Google DeepMind", 2025), cite("A; B"), cite("Levy, after Ahmed", 2026)]).toEqual(["Trump, W. 1979", "Berthold and others 2026", "Berthold and others 2026", "Berthold and others", "Google DeepMind 2025", "A; B", "Levy, after Ahmed 2026"])
    // the lines of work: one for each name, the works of each by their year, the works with no line last
    expect(linesOfWork(sources).map(l => [l.name, l.works.map(workName)])).toEqual([["Packings built by hand", ["Trump 1979", "Friedman 2009"]], ["Search by computer", ["Gensane, Ryckelynck"]], ["", ["squarepack"]]])
    expect(linesOfWork(sources, ["Computer search", "Search by computer"]).map(l => l.name)).toEqual(["Search by computer", "Packings built by hand", ""])
  })
  test("a note that says nothing, or of no address, is refused and keeps no row", async () => {
    const project = tempDir()
    expect(await askNote(project, { does: "Something." }, signal)).toEqual({ ok: false, output: "The address of the source is required." })
    expect((await askNote(project, { url: "https://example.org/a", title: "Only a title", what: "paper" }, signal)).ok).toBe(false)
    expect(readRows(project)).toEqual([])
  })
  test("a note of an address that was sent on is of the page that answered", async () => {
    const rows: PriorRow[] = [
      { kind: "page", at: 1, url: "https://example.org/old", landed: "https://example.org/new", title: "The page", chars: 10, file: "x.txt" },
      { kind: "note", at: 2, url: "https://example.org/old", does: "It moved." },
    ]
    expect(sourcesOf(rows).filter(x => x.note).map(x => [x.url, x.title, standingOf(x)])).toEqual([["https://example.org/new", "The page", "noted"]])
  })
  test("the tool is in the list of every agent, and writes under the conversation's id", async () => {
    const tool = TOOLS.find(t => t.name === "note_source")!, project = tempDir()
    expect([tool.gated, tool.kind]).toEqual([false, "fetch"])
    expect(tool.title({ url: "https://example.org/a", title: "A  long\ntitle" })).toBe("Note A long title")
    expect((await tool.run({ url: "https://example.org/a", does: "It does a thing." }, project, signal, "s-survey")).ok).toBe(true)
    expect(readRows(project).map(r => [r.kind, r.by])).toEqual([["note", "s-survey"]])
  })
})

describe("the literature survey, in words", () => {
  const rows: PriorRow[] = [
    { kind: "survey", at: 1000, by: "sv", lead: "ld", state: "started", ends: 1000 + 3_600_000 },
    { kind: "search", at: 2000, by: "sv", query: "packing unit squares", found: [{ title: "Survey", url: "https://example.org/survey" }, { title: "Table", url: "https://example.org/table" }, { title: "Blog", url: "https://example.org/blog" }] },
    { kind: "search", at: 2500, by: "sv", query: "fail", found: [], failed: "It failed." },
    { kind: "page", at: 3000, by: "sv", url: "https://example.org/survey", title: "Survey of packings", chars: 5000, file: "pages/survey.txt" },
    { kind: "note", at: 4000, by: "sv", url: "https://example.org/survey", authors: "Friedman", year: 2009, what: "survey", line: "Packings built by hand", does: "Lists the best known.", claim: "Side 3.8771 for n = 11.", score: 3.8771 },
    { kind: "page", at: 5000, by: "sv", url: "https://example.org/table", title: "Table", chars: 900, file: "pages/table.txt" },
    { kind: "note", at: 6000, by: "sv", url: "https://example.org/code", title: "squarepack", what: "code", does: "Annealing.", score: 3.879 },
  ]
  test("its title is no research path and no mind that only thought", () => {
    expect(SURVEY_TITLE).toBe("↳ prior-work · A literature survey")
    expect(SURVEY.test(SURVEY_TITLE)).toBe(true); expect(THOUGHT.test(SURVEY_TITLE)).toBe(false)
    expect(pathOf(SURVEY_TITLE)).toBe("prior-work")
    expect(SURVEY.test("↳ prior-work-of-others · A path the agent named")).toBe(false)
  })
  test("what it is told: the problem, the tools, and the skill whole, which is one file", () => {
    const task = surveyTask({ problem: "Pack n unit squares into the smallest square", measure: "the side, lower is better", asked: "pack 11 squares", minutes: 60, launcher: "roguescientist", has: recordHas(rows) })
    expect(task.split("\n\n")[0]).toBe("A literature survey is wanted, and only that: what is published on the problem below, found, read and kept for every agent of this project. The agent that leads the work asked for it, and goes on working while you read. You have 60 minutes at most: Rogue Scientist ends you then, and what is kept by then stays.")
    expect(task).toContain("Problem: Pack n unit squares into the smallest square\nMeasured: the side, lower is better\nWhat the person asked for, in their words: pack 11 squares")
    expect(task).toContain("`roguescientist research kaggle ...` and `roguescientist research hf ...` (`roguescientist research --help` lists them)")
    expect(task).toContain("The record already holds 1 search, 2 pages read and 2 sources with a note, from agents of this project before you")
    expect(task).toContain(`How a literature survey is done here:\n\n${SURVEY_SKILL}`)
    expect(task.split("\n\n").at(-1)).toBe("Run no experiment and change no file of the work. Others do that, from what you bring. Your last reply is the survey: Rogue Scientist keeps it as written (.roguescientist-research/prior-work/survey.md), gives it to the one that leads, and shows it to the person on the Prior work page under its headings.")
    expect(task).not.toMatch(/[\u2013\u2014]/)
    expect(recordHas([])).toBe("")
    // the skill is the file a person reads and changes: its body without its head, with the headings the page reads the survey by
    const file = readFileSync(join(import.meta.dir, "../src/prior/skills/literature-survey/SKILL.md"), "utf8")
    expect(file.startsWith("---\nname: literature-survey\ndescription: ")).toBe(true)
    expect(file.endsWith(SURVEY_SKILL + "\n")).toBe(true); expect(SURVEY_SKILL.startsWith("A literature survey says what is known about a problem")).toBe(true)
    for (const head of ["## What is established", "## Lines of work", "## Open in the literature", "## Looked for and not found", "## Could not be read"]) expect(SURVEY_SKILL).toContain(`\n${head}\n`)
    // and every field it asks a note for is one the tool takes
    const fields = Object.keys((TOOLS.find(t => t.name === "note_source")!.parameters as { properties: Record<string, unknown> }).properties)
    for (const field of SURVEY_SKILL.match(/^- `[a-z]+`(?:(?:,| and) `[a-z]+`)*/gm)!.flatMap(l => l.match(/`([a-z]+)`/g)!).map(f => f.slice(1, -1))) expect(fields).toContain(field)
    expect(SURVEY_SKILL).toContain("`claim` and `score`")
  })
  test("what the record holds after it, counted from the rows, with the noted works by line of work", () => {
    expect(recordSaid(rows, true, true).split("\n\n")).toEqual([
      "The project's record of prior work (.roguescientist-research/prior-work/record.jsonl) now holds 2 searches (1 of them failed), 4 sources found, 2 pages read and 2 works with a note in 1 line of work; 1 source that a search found was not opened.",
      "The best a noted work claims on the measure is 3.8771 (Friedman 2009). It is what its source says and was not run here; it is no goal of this work.",
      "The noted works by line of work, the earliest of each line first:\n- Packings built by hand (1): Friedman 2009\n- No line of work named (1): squarepack",
      "The survey as it was written is kept at .roguescientist-research/prior-work/survey.md. Every agent of the project reads the record with its file tools, and the Prior work tab shows it to the person.",
    ])
    // where the direction of the measure is not known, no best is named; where no survey was kept, no file is named
    expect(recordSaid(rows)).not.toContain("The best a noted work claims")
    expect(recordSaid(rows).split("\n\n").at(-1)).toBe("Every agent of the project reads the record with its file tools, and the Prior work tab shows it to the person.")
  })
  test("what the one that leads is told at its end, with a survey and without one", () => {
    const project = tempDir()
    for (const row of rows) addRow(project, row)
    const said = surveySaid(project, { who: "Claude (fable)", report: "The best known is 3.8771." }, true)
    expect(said.startsWith("The literature survey you asked for has ended (Claude (fable)). It searched the web and read sources, and ran nothing. The survey, as it wrote it and not checked by anyone:\n\nThe best known is 3.8771.\n\nThe project's record of prior work")).toBe(true)
    const none = surveySaid(tempDir(), { who: "Claude (fable)", none: "Rogue Scientist ended it after the 60 minutes it had" })
    expect(none).toBe("The literature survey you asked for (Claude (fable)) brought no survey: Rogue Scientist ended it after the 60 minutes it had.\n\nThe project's record of prior work (.roguescientist-research/prior-work/record.jsonl) holds nothing: no search was made and no page was read.")
    // a long survey is given by its beginning, and the whole of it is in the file it was kept as
    expect(surveySaid(project, { who: "x", report: "a".repeat(41_000) }).includes("… (cut here; 1,000 more characters are in the survey's own conversation)")).toBe(true)
    // one as long as a real one was (16,227 characters) is given whole
    expect(surveySaid(project, { who: "x", report: "a".repeat(16_227) })).not.toContain("cut here")
    // a survey is kept in a file of its own, named by when it ended, and the latest is at survey.md as well: a second
    // survey leaves the file of the first as it was written (an outside review, 2026-12-15)
    const at = Date.UTC(2026, 11, 15, 9, 5, 7)
    const earlier = keepSurvey(project, "the first survey", at)
    expect(earlier).toBe(".roguescientist-research/prior-work/survey-20261215-090507.md"); expect(readSurvey(project)).toBe("the first survey\n")
    const file = keepSurvey(project, "a".repeat(41_000), at)
    expect(file).toBe(".roguescientist-research/prior-work/survey-20261215-090507-2.md"); expect(readSurvey(project)).toBe("a".repeat(41_000) + "\n"); expect(readSurvey(tempDir())).toBeUndefined()
    expect(readFileSync(join(project, earlier), "utf8")).toBe("the first survey\n"); expect(readFileSync(join(project, file), "utf8")).toBe("a".repeat(41_000) + "\n")
    const kept = surveySaid(project, { who: "x", report: "a".repeat(41_000), file })
    // the lines of work are said in the order the survey wrote them
    const two: PriorRow[] = [...rows, { kind: "note", at: 7000, url: "https://example.org/a", authors: "Roth", year: 1978, line: "Bounds", does: "A bound." }, { kind: "note", at: 7100, url: "https://example.org/b", authors: "Okafor", year: 2003, line: "Bounds", does: "A proof." }]
    expect(recordSaid(two, true).split("\n\n")[2]).toBe("The noted works by line of work, the earliest of each line first:\n- Bounds (2): Roth 1978 · Okafor 2003\n- Packings built by hand (1): Friedman 2009\n- No line of work named (1): squarepack")
    expect(recordSaid(two, true, false, ["Packings built by hand", "Bounds"]).split("\n\n")[2]).toBe("The noted works by line of work, the earliest of each line first:\n- Packings built by hand (1): Friedman 2009\n- Bounds (2): Roth 1978 · Okafor 2003\n- No line of work named (1): squarepack")
    expect(kept).toContain("… (cut here; 1,000 more characters are in .roguescientist-research/prior-work/survey-20261215-090507-2.md)"); expect(kept).toContain("The survey as it was written is kept at .roguescientist-research/prior-work/survey.md.")
  })
  test("how it stands is read from its rows", () => {
    expect(surveyOf([])).toBeUndefined()
    expect(surveyOf(rows)).toEqual({ state: "started", began: 1000, at: 1000, by: "sv", ends: 1000 + 3_600_000 })
    expect(surveyOf([...rows, { kind: "survey", at: 9000, by: "sv", state: "failed", why: "it was stopped" }])).toEqual({ state: "failed", began: 1000, at: 9000, by: "sv", ends: 1000 + 3_600_000, why: "it was stopped" })
  })

  const written = [
    "Here is the survey.", "",
    "## What is established", "", "The smallest known side for 11 squares is **3.8770836** (Trump 1979). No lower side is published (read in [Friedman 2009](https://example.org/survey)).", "",
    "## Lines of work", "", "Three lines.", "", "### Packings built by hand", "", "Began with Trump 1979. Friedman 2009 collects them.", "",
    "### Computer search", "", "Gensane and Ryckelynck 2005 anneal and reach Trump's side.", "", "### Proofs of bounds", "", "No work could be read.", "",
    "## Open in the literature", "", "- Whether 3.8770836 is optimal.", "- Whether a packing with other tilts exists.", "",
    "## 4. Looked for and not found:", "", "Machine learning on this problem.", "", "## Could not be read", "", "Stromquist 2003: the address answered 403.", "",
    "## Sources", "", "| Work | Year |", "|---|---|", "| Trump | 1979 |",
  ].join("\n")
  test("the survey as written is read by its headings, and a text with none of them stands whole", () => {
    expect(surveyParts(written)).toEqual({
      established: "The smallest known side for 11 squares is **3.8770836** (Trump 1979). No lower side is published (read in [Friedman 2009](https://example.org/survey)).",
      linesSaid: "Three lines.",
      lines: [
        { title: "Packings built by hand", text: "Began with Trump 1979. Friedman 2009 collects them." },
        { title: "Computer search", text: "Gensane and Ryckelynck 2005 anneal and reach Trump's side." },
        { title: "Proofs of bounds", text: "No work could be read." },
      ],
      open: "- Whether 3.8770836 is optimal.\n- Whether a packing with other tilts exists.",
      notFound: "Machine learning on this problem.", unread: "Stromquist 2003: the address answered 403.",
      more: [{ title: "Sources", text: "| Work | Year |\n|---|---|\n| Trump | 1979 |" }],
    })
    expect(surveyParts("The best known is 3.8771.\n\n**Methods**\n\nAnnealing.")).toEqual({ lines: [], more: [], whole: "The best known is 3.8771.\n\n**Methods**\n\nAnnealing." })
    expect(surveyParts("  \n")).toEqual({ lines: [], more: [] })
    // the lines of work named in bold words and not as headings are lines all the same, and a heading inside a line is words of that line
    expect(surveyParts("## Lines of work\n\n**By hand**\n\nOne.\n\n**By computer:**\n\nTwo.\n\n## Open in the literature\n\nThree.").lines).toEqual([{ title: "By hand", text: "One." }, { title: "By computer", text: "Two." }])
    expect(surveyParts("## Lines of work\n\n### By hand\n\nOne.\n\n**Its limits**\n\nTwo.\n\n#### Later\n\nThree.\n\n### By computer\n\nFour.").lines).toEqual([{ title: "By hand", text: "One.\n\nIts limits\n\nTwo.\n\nLater\n\nThree." }, { title: "By computer", text: "Four." }])
    // a heading inside a part is words of that part, and a part written twice is read once, whole
    expect(surveyParts("# What is established\n\nOne.\n\n### In the plane\n\nTwo.\n\n# What is established\n\nThree.").established).toBe("One.\n\nIn the plane\n\nTwo.\n\nThree.")
    // a line that began in bold says with which words, also behind the point of a list
    expect(plainRows("**Optimality.** Proved in 2026.\n\n\n- **Trump 1979** found it.\n  - under it\nPlain **later** bold.")).toEqual([{ t: "Optimality. Proved in 2026.", label: "Optimality." }, { t: "" }, { t: "· Trump 1979 found it.", label: "Trump 1979" }, { t: "  · under it" }, { t: "Plain later bold." }])
    // marks of markdown are taken out for the page, a list keeps its points, a table its cells
    expect(plainOf("The **best** is `3.87` ([Friedman 2009](https://example.org/a_(b))), *as read*.\n\n\n- one\n  * two\n| Work | Year |\n|---|---|\n| Trump | 1979 |")).toBe("The best is 3.87 (Friedman 2009), as read.\n\n· one\n  · two\nWork  ·  Year\nTrump  ·  1979")
    // one line of work under two ways of writing its name
    expect([sameLine("Search by computer", "Computer search"), sameLine("Packings built by hand", "packings built by  hand."), sameLine("Bounds and proofs", "Proofs of bounds"), sameLine("Search by computer", "Search by hand"), sameLine("", "")]).toEqual([true, true, true, false, true])
  })

  describe("the Prior work page", () => {
    const now = new Date(2026, 11, 12, 14, 30).getTime(), at = (m: number) => new Date(2026, 11, 12, 14, m).getTime()
    const u = (p: string) => `https://example.org/${p}`
    const day: PriorRow[] = [
      { kind: "survey", at: at(0), by: "sv", lead: "ld", state: "started", ends: at(60) },
      { kind: "search", at: at(1), by: "sv", query: "packing unit squares", found: [{ title: "Survey", url: u("survey") }, { title: "Table", url: u("table") }, { title: "Blog", url: u("blog") }] },
      { kind: "page", at: at(2), by: "sv", url: u("survey"), title: "Packing unit squares in squares: a survey", chars: 5000, file: "pages/survey.txt" },
      { kind: "note", at: at(3), by: "sv", url: u("survey"), authors: "Friedman", year: 2009, what: "survey", line: "Packings built by hand", does: "Collects the best known packing for every count.", relates: "Continues the lists of Gardner.", claim: "Side 3.8771 for n = 11.", score: 3.8771 },
      { kind: "note", at: at(4), by: "sv", url: u("trump"), title: "Eleven squares", authors: "Trump", year: 1979, what: "packing", line: "packings built by hand", does: "The packing with six squares straight and five tilted.", score: 3.877084 },
      { kind: "page", at: at(4), by: "sv", url: u("table"), title: "Table", chars: 900, file: "pages/table.txt" },
      { kind: "note", at: at(5), by: "sv", url: u("anneal"), title: "Packing by annealing", authors: "Gensane and Ryckelynck", year: 2005, what: "paper", line: "Search by computer", does: "Annealing over billiards moves.", relates: "Reaches Trump's side and no lower." },
      { kind: "note", at: at(6), by: "p1", url: u("code"), title: "squarepack", what: "code", does: "Annealing with rigid blocks.", replayed: "Ran here: 3.8812." },
    ]
    const ended: PriorRow[] = [...day, { kind: "survey", at: at(19), by: "sv", state: "ended", file: ".roguescientist-research/prior-work/survey.md" }]
    const whoOf = (id: string) => ({ sv: "the survey", p1: "anneal-gaps" })[id]
    const text = (rows: PriorRow[], width: number, f: Partial<Parameters<typeof priorView>[2]> = {}) => priorView(rows, width, { now, lowerIsBetter: true, whoOf, ...f }).lines.map(l => l.parts.map(p => p.t).join("").trimEnd())
    test("the head says how the survey stands and what the record holds, the works and their lines first", () => {
      expect(surveyLine([], { now })).toEqual({ t: "No literature survey has been asked for. The agent that leads asks for one when it judges it needs it.", tone: "muted" })
      expect(surveyLine([], { now, canSearch: false }).t).toBe("No literature survey is started here: no signed-in service can carry a search of the web.")
      expect(surveyLine(day, { now })).toEqual({ t: "The literature survey is at work since 14:00 and is ended by 15:00 at the latest.", tone: "run" })
      expect(surveyLine(ended, { now }).t).toBe("The literature survey ended at 14:19 after 19 minutes and went to the agent.")
      expect(surveyLine([...day, { kind: "survey", at: at(19), by: "sv", state: "failed", why: "it was stopped before it finished." }], { now }).t).toBe("The literature survey ended at 14:19 after 19 minutes and brought no survey: it was stopped before it finished.")
      // its hour is over and the record has no end of it
      expect(surveyLine(day, { now: at(75) }).t).toBe("The literature survey began at 14:00 and the record has no end of it: Rogue Scientist was closed while it was at work.")
      expect(countsLine(day)).toBe("4 works noted in 2 lines of work · 2 pages read · 1 search · 6 sources found")
      expect(countsLine([])).toBe("The record of prior work holds nothing yet.")
      expect(bestLine(day, { now, lowerIsBetter: true, ownBest: 4 })).toBe("From the notes: the best a noted work claims on the measure is 3.877084 (Trump 1979), as its source says and not run here. The best of this work is 4.")
      expect(bestLine(day, { now, lowerIsBetter: true })).toContain("This work has no score yet.")
      expect(bestLine(day, { now })).toBe("")
    })
    test("while the survey is at work the lines of work fill from its notes, each work by who wrote it and when", () => {
      expect(text(day, 100)).toEqual([
        "What is established",
        "  From the notes: the best a noted work claims on the measure is 3.877084 (Trump 1979), as its",
        "  source says and not run here. This work has no score yet.",
        "",
        "Lines of work                                                                                  works",
        "▾ Packings built by hand                                                                           2",
        "    Trump 1979     The packing with six squares straight and five tilted.",
        "    Friedman 2009  Collects the best known packing for every count.",
        "▾ Search by computer                                                                               1",
        "    Gensane and Ryckelynck 2005  Annealing over billiards moves.",
        "▾ No line of work named                                                                            1",
        "    squarepack  Annealing with rigid blocks." + " ".repeat(48) + "run here",
        "",
        "▸ All works by year (4)",
        "▸ Searches (1)",
        "▸ Pages read with no note (1)",
        "▸ Found by a search and not opened (1)",
      ])
      expect(text([day[0]!], 100)).toEqual(["Lines of work", "  The works the survey reads are listed here by line of work as it notes them."])
      expect(text([], 80)).toEqual(["Lines of work", "  No work is noted in the record."])
    })
    test("the survey as written gives the page its parts, and each line of work its words above its works", () => {
      expect(pageLines(sourcesOf(ended).filter(x => x.note), written).map(l => [l.name, l.said, l.works.map(workName)])).toEqual([
        ["Packings built by hand", "Began with Trump 1979. Friedman 2009 collects them.", ["Trump 1979", "Friedman 2009"]],
        ["Search by computer", "Gensane and Ryckelynck 2005 anneal and reach Trump's side.", ["Gensane and Ryckelynck 2005"]],
        ["Proofs of bounds", "No work could be read.", []],
        ["", undefined, ["squarepack"]],
      ])
      expect(text(ended, 100, { survey: written, ownBest: 3.8812 })).toEqual([
        "What is established",
        "  The smallest known side for 11 squares is 3.8770836 (Trump 1979). No lower side is published",
        "  (read in Friedman 2009).",
        "  From the notes: the best a noted work claims on the measure is 3.877084 (Trump 1979), as its",
        "  source says and not run here. The best of this work is 3.8812.",
        "",
        "Lines of work                                                                                  works",
        "  Three lines.",
        "▾ Packings built by hand                                                                           2",
        "    Began with Trump 1979. Friedman 2009 collects them.",
        "    Trump 1979     The packing with six squares straight and five tilted.",
        "    Friedman 2009  Collects the best known packing for every count.",
        "▾ Search by computer                                                                               1",
        "    Gensane and Ryckelynck 2005 anneal and reach Trump's side.",
        "    Gensane and Ryckelynck 2005  Annealing over billiards moves.",
        "▾ Proofs of bounds                                                                                 0",
        "    No work could be read.",
        "    No work is noted under this name.",
        "▾ No line of work named                                                                            1",
        "    squarepack  Annealing with rigid blocks." + " ".repeat(48) + "run here",
        "",
        "Open in the literature",
        "  · Whether 3.8770836 is optimal.",
        "  · Whether a packing with other tilts exists.",
        "",
        "Looked for and not found",
        "  Machine learning on this problem.",
        "",
        "Could not be read",
        "  Stromquist 2003: the address answered 403.",
        "",
        "Sources",
        "  Work  ·  Year",
        "  Trump  ·  1979",
        "",
        "▸ All works by year (4)",
        "▸ Searches (1)",
        "▸ Pages read with no note (1)",
        "▸ Found by a search and not opened (1)",
      ])
      // a line named in small letters begins with a capital on the page
      expect(text([{ kind: "note", at: at(1), url: u("a"), authors: "Roth", year: 1978, line: "lower bounds and proofs", does: "A bound." }], 60)[1]).toBe("▾ Lower bounds and proofs" + " ".repeat(34) + "1")
      // a text with none of the headings is shown whole, under the lines of work the notes give
      const whole = text(ended, 100, { survey: "The best known is 3.8771." })
      expect(whole.slice(whole.indexOf("The survey as it was written"), whole.indexOf("The survey as it was written") + 2)).toEqual(["The survey as it was written", "  The best known is 3.8771."])
    })
    test("a long part of the survey is its first paragraph until a click, and words a line began with in bold are set apart", () => {
      const long = ["## What is established", "", "**The best known.** The side is 3.877 (Trump 1979, read).", "", ...Array.from({ length: 12 }, (_, i) => `- **Fact ${i + 1}** holds.`), "  - under the last", "", "## Lines of work", "", "### Packings built by hand", "", "Short."].join("\n")
      expect(FOLD_SAID).toEqual({ shown: 6, from: 9 })
      const shut = priorView(ended, 100, { now, whoOf, survey: long })
      expect(shut.lines.slice(0, 3).map(l => [l.parts.map(p => p.t).join(""), l.click])).toEqual([["What is established", undefined], ["  The best known. The side is 3.877 (Trump 1979, read).", "more:established"], ["  ▸ 14 more lines", "more:established"]])
      expect(shut.lines[1]!.parts).toEqual([{ t: "  ", tone: "text" }, { t: "The best known.", tone: "bold" }, { t: " The side is 3.877 (Trump 1979, read).", tone: "text" }])
      const open = priorView(ended, 100, { now, whoOf, survey: long, flipped: new Set(["more:established"]) }).lines.map(l => l.parts.map(p => p.t).join(""))
      expect(open.slice(1, 4)).toEqual(["  The best known. The side is 3.877 (Trump 1979, read).", "", "  · Fact 1 holds."])
      // a point under a point keeps its place, and the opened part can be shut again
      expect(open.slice(14, 17)).toEqual(["  · Fact 12 holds.", "    · under the last", "  ▾ fewer lines"])
      // a short part is whole and takes no click
      expect(shut.lines.find(l => l.parts.some(p => p.t.includes("Short.")))!.click).toBeUndefined()
    })
    test("a click shuts a line of work, opens a work to all the record has of it, and opens a list", () => {
      const view = priorView(ended, 100, { now, lowerIsBetter: true, whoOf, survey: written })
      const clicks = (v: typeof view) => [...new Set(v.lines.map(l => l.click).filter(Boolean))]
      expect(clicks(view)).toEqual(["line:packings built by hand", `work:${u("trump")}`, `work:${u("survey")}`, "line:search by computer", `work:${u("anneal")}`, "line:said proofs of bounds", "line:", `work:${u("code")}`, "list:works", "list:searches", "list:unnoted", "list:unopened"])
      expect(view.order).toEqual([u("trump"), u("survey"), u("anneal"), u("code")])
      // a line that is shut is one row: its name, its works by name, how many; its works are no longer moved through
      const shut = priorView(ended, 100, { now, lowerIsBetter: true, whoOf, survey: written, flipped: new Set(["line:packings built by hand"]) })
      expect(shut.lines.map(l => l.parts.map(p => p.t).join("")).filter(t => t.startsWith("▸ Pack"))).toEqual(["▸ Packings built by hand  Trump 1979, Friedman 2009" + " ".repeat(48) + "2"])
      expect(shut.order).toEqual([u("anneal"), u("code")])
      const open = text(ended, 100, { survey: written, open: u("survey") })
      expect(open.slice(open.indexOf("    Friedman 2009  Collects the best known packing for every count."), open.findIndex(t => t.startsWith("▾ Search by computer")))).toEqual([
        "    Friedman 2009  Collects the best known packing for every count.",
        "      Packing unit squares in squares: a survey",
        "      Friedman · 2009 · survey",
        "      Collects the best known packing for every count.",
        "      Beside other works: Continues the lists of Gardner.",
        "      Claims: Side 3.8771 for n = 11.",
        "      https://example.org/survey",
        "      Noted 14:03 by the survey: what the note says is that agent's reading and was not checked.",
        "      Read 14:02 by the survey: 5,000 characters of text, kept at pages/survey.txt",
        "      Found by 1 search, first 14:01.",
      ])
      const code = text(ended, 100, { open: u("code") })
      expect(code.slice(code.findIndex(t => t.startsWith("    squarepack")) + 1, code.findIndex(t => t.startsWith("    squarepack")) + 8)).toEqual([
        "      squarepack", "      code", "      Annealing with rigid blocks.", "      Run here: Ran here: 3.8812.", "      https://example.org/code",
        "      Noted 14:06 by anneal-gaps: what the note says is that agent's reading and was not checked.", "      Not opened by any agent: the record holds no page of this address.",
      ])
      // the lists of the record, each opened: every work by its year, the searches, the pages no note was written of, what no agent opened
      const lists = text(ended, 100, { flipped: new Set(["list:works", "list:searches", "list:unnoted", "list:unopened"]) })
      expect(lists.slice(lists.indexOf("▾ All works by year (4)"))).toEqual([
        "▾ All works by year (4)",
        "  1979  Trump                     Eleven squares                             packings built by hand",
        "  2005  Gensane and Ryckelynck    Packing by annealing                       Search by computer",
        "  2009  Friedman                  Packing unit squares in squares: a survey  Packings built by hand",
        "        example.org               squarepack",
        "▾ Searches (1)",
        "  14:01  packing unit squares" + " ".repeat(38) + "3 results · the survey",
        "▾ Pages read with no note (1)",
        "  Table" + " ".repeat(82) + "example.org",
        "▾ Found by a search and not opened (1)",
        "  Blog" + " ".repeat(83) + "example.org",
      ])
    })
    test("every row keeps its width, with everything open, at every size and with wide characters", () => {
      // a title in characters two columns wide is padded by the columns it takes: one such row was 23 columns too wide (a live run, 2026-12-12)
      const wide: PriorRow[] = [...ended,
        { kind: "search", at: at(20), query: "증명", found: [{ title: "AI가 도운 증명, 11개 정사각형 최적 배열의 수학적 검증을 통과하다", url: u("ko") }] },
        { kind: "note", at: at(21), by: "sv", url: u("ko2"), title: "AI가 도운 증명, 11개 정사각형 최적 배열의 수학적 검증을 통과하다", authors: "정사각형 최적 배열의 수학적 검증", year: 2026, line: "증명과 수학적 검증을 통과하다 정사각형 최적 배열", does: "정사각형 최적 배열의 수학적 검증을 통과하다 ".repeat(6) },
      ]
      const all = new Set(["list:works", "list:searches", "list:unnoted", "list:unopened"])
      for (const width of [166, 106, 76, 40]) for (const open of [u("survey"), u("ko2")]) for (const flipped of [all, new Set([...all, "line:packings built by hand", "line:search by computer", "line:"])]) {
        const view = priorView(wide, width, { now, lowerIsBetter: true, whoOf, survey: written, open, flipped })
        for (const line of view.lines) expect(Bun.stringWidth(line.parts.map(p => p.t).join(""))).toBeLessThanOrEqual(width)
        expect(new Set(view.lines.map(l => l.key)).size).toBe(view.lines.length)
      }
    })
  })
})
