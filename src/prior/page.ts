/**
 * Opening a page of the web and reading it as text. This is plain code and no model: every agent can open a page,
 * whatever its service can do by itself.
 *
 * Only the web is opened: an address with http or https, and not one on this computer or inside a private network.
 * Every hop of a redirect is checked the same way. A name that the network resolves to a private address is not
 * caught here: the name is read as written and is not looked up.
 */
import { lookup } from "node:dns/promises"
import { isIP } from "node:net"
import type { Link } from "./store"

export interface Page {
  /** The address asked for. */
  url: string
  /** The address that answered, after redirects. */
  landed: string
  title: string
  /** The page as text. Empty for what is no text (a PDF, a picture): `bytes` holds it then. */
  text: string
  /** What the server called it ("text/html"). */
  type: string
  /** The links of the page, in their order, each address once. */
  links: Link[]
  /** What was sent, where it is no text. */
  bytes?: Uint8Array
  /** The page was larger than is read at once and ends here. */
  cut?: boolean
}

/** The most of one page that is read: a guard against an endless answer, said in the result when it is met. */
export const MOST_BYTES = 8_000_000
/** How long one address may take to answer. */
export const PAGE_MS = 30_000
const HOPS = 10
const AGENT = "RogueScientist/0.1 (research agent; opens one page at a time)"

/** An address on this computer or inside a private network: no part of the web. */
export function privateHost(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "")
  if (!h || h === "localhost" || /\.(?:localhost|local|internal|lan|home\.arpa)$/.test(h)) return true
  const v4 = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(h)
  if (v4) {
    const a = Number(v4[1]), b = Number(v4[2])
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224
  }
  if (h.includes(":")) return h === "::" || h === "::1" || /^f[cd]/.test(h) || /^fe[89ab]/.test(h) || h.startsWith("::ffff:") || h.startsWith("64:ff9b:")
  return false
}

/** The address as one that may be opened, or the reason it is not. */
export function webAddress(given: unknown): URL {
  if (typeof given !== "string" || !given.trim()) throw new Error("An address is required, for example https://arxiv.org/abs/1706.03762")
  let url: URL
  try { url = new URL(given.trim()) } catch { throw new Error(`${given} is not an address. An address begins with https:// or http://`) }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error(`${given} is not an address of the web: only http and https are opened`)
  if (privateHost(url.hostname)) throw new Error(`${url.hostname} is on this computer or inside a private network, and only the web is opened`)
  if (url.username || url.password) throw new Error("An address with a name and password in it is not opened")
  return url
}

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "\u2013", mdash: "\u2014", hellip: "…", copy: "©", reg: "®", trade: "™", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", laquo: "«", raquo: "»", middot: "·", bull: "•", times: "×", minus: "−", deg: "°", plusmn: "±", le: "≤", ge: "≥", ne: "≠", rarr: "→", larr: "←", alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ε", lambda: "λ", mu: "μ", pi: "π", sigma: "σ", theta: "θ" }
/** The characters an HTML text names in place of writing them ("&amp;", "&#8212;"). */
export function entities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (whole, name: string) => {
    if (name[0] !== "#") return NAMED[name] ?? NAMED[name.toLowerCase()] ?? whole
    const code = name[1] === "x" || name[1] === "X" ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10)
    try { return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : whole } catch { return whole }
  })
}

// marks put into the page while it is rewritten, and read out of the text afterwards
const LINK = "\u0001", TO = "\u0002", END = "\u0003", PRE = "\u0004", ERP = "\u0005"
const GONE = new Set(["script", "style", "noscript", "svg", "template", "iframe", "head", "nav", "canvas", "object", "embed", "dialog"])
const BLOCK = new Set(["p", "div", "section", "article", "main", "header", "footer", "aside", "tr", "table", "ul", "ol", "dl", "dt", "dd", "blockquote", "br", "hr", "figure", "figcaption", "details", "summary", "address", "form", "fieldset"])
const lines = (text: string) => text.replace(/[ \t\f\v ]+/g, " ").split("\n").map(l => l.trim()).join("\n").replace(/\n{3,}/g, "\n\n")

/**
 * A page of HTML as text: what a reader would see, without scripts, styles, menus and what is marked hidden.
 * Headings keep a mark of their rank, list entries a dash, and text that is set as written (code) stays as written.
 * The links are taken out as a list, each with its words, so that the text itself stays short.
 */
export async function pageText(html: string, base: string): Promise<{ title: string; text: string; links: Link[] }> {
  const title = lines(entities(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? "")).replace(/\n+/g, " ").trim()
  const out = await new HTMLRewriter()
    .on("*", { element(el) {
      const tag = el.tagName.toLowerCase()
      if (GONE.has(tag) || el.hasAttribute("hidden") || el.getAttribute("aria-hidden") === "true") { el.remove(); return }
      const href = tag === "a" ? el.getAttribute("href") : null
      if (href) { el.before(LINK); el.after(TO + href + END, { html: true }) }
      if (/^h[1-6]$/.test(tag)) { el.before(`\n\n${"#".repeat(Number(tag[1]))} `); el.after("\n\n") }
      else if (tag === "li") el.before("\n- ")
      else if (tag === "pre") { el.before("\n" + PRE); el.after(ERP + "\n") }
      else if (tag === "td" || tag === "th") el.after(" \t")
      else if (BLOCK.has(tag)) { el.before("\n"); el.after("\n") }
      el.removeAndKeepContent()
    } })
    .onDocument({ comments(c) { c.remove() }, doctype(d) { (d as unknown as { remove?: () => void }).remove?.() } })
    .transform(new Response(html)).text()
  const links: Link[] = [], seen = new Set<string>()
  const read = out.replace(new RegExp(`${LINK}([^${LINK}${TO}${END}]*)${TO}([^${END}]*)${END}`, "g"), (_, words: string, href: string) => {
    let url = ""
    try { const u = new URL(entities(href).trim(), base); if (u.protocol === "http:" || u.protocol === "https:") { u.hash = ""; url = u.href } } catch { /* no address */ }
    const said = lines(entities(words)).replace(/\n+/g, " ").trim()
    if (url && url !== base.replace(/#.*$/, "") && !seen.has(url)) { seen.add(url); links.push({ title: said, url }) }
    return words
  }).replace(new RegExp(`[${LINK}${TO}${END}]`, "g"), "")
  // text set as written keeps its spaces and line breaks; the rest is put in order
  const text = read.split(PRE).map((part, i) => {
    if (!i) return lines(entities(part))
    const [code = "", rest = ""] = part.split(ERP)
    return entities(code).replace(/\s+$/, "") + "\n" + lines(entities(rest))
  }).join("\n").replace(new RegExp(ERP, "g"), "").replace(/\n{3,}/g, "\n\n").trim()
  return { title, text, links }
}

/** The body of an answer up to the most that is read, and whether it ended there. */
async function bodyOf(res: Response): Promise<{ bytes: Uint8Array; cut: boolean }> {
  const reader = res.body?.getReader()
  if (!reader) return { bytes: new Uint8Array(), cut: false }
  const parts: Uint8Array[] = []
  let size = 0, cut = false
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    if (size + value.length > MOST_BYTES) { parts.push(value.subarray(0, MOST_BYTES - size)); size = MOST_BYTES; cut = true; await reader.cancel().catch(() => {}); break }
    parts.push(value); size += value.length
  }
  const bytes = new Uint8Array(size)
  let at = 0
  for (const p of parts) { bytes.set(p, at); at += p.length }
  return { bytes, cut }
}

const TEXTUAL = /^(?:text\/|application\/(?:json|xml|xhtml\+xml|javascript|x-ndjson|ld\+json|rss\+xml|atom\+xml|x-yaml|x-tex|x-bibtex))/i

export type HostResolver = (host: string) => Promise<Array<{ address: string }>>
const defaultResolve: HostResolver = host => lookup(host, { all: true })

async function assertPublicHost(url: URL, resolveHost: HostResolver) {
  const host = url.hostname.replace(/^\[|\]$/g, "")
  if (isIP(host)) return // literal IP was already checked by webAddress/privateHost
  let records: Array<{ address: string }>
  try { records = await resolveHost(host) } catch { return } // offline/unresolvable handled by fetch
  for (const r of records) {
    if (privateHost(r.address)) throw new Error(`${url.hostname} resolves to an address on this computer or inside a private network (${r.address}), and only the web is opened`)
  }
}

/** Opens one address of the web and reads it. Throws with what the address or its server said where it cannot be read. */
export async function openPage(given: unknown, signal: AbortSignal, resolveHost: HostResolver = defaultResolve): Promise<Page> {
  let url = webAddress(given)
  const asked = url.href
  for (let hop = 0; ; hop++) {
    await assertPublicHost(url, resolveHost)
    let res: Response
    try {
      res = await fetch(url.href, { redirect: "manual", signal: AbortSignal.any([signal, AbortSignal.timeout(PAGE_MS)]),
        headers: { "user-agent": AGENT, accept: "text/html,application/xhtml+xml,text/plain;q=0.9,application/json;q=0.9,*/*;q=0.5", "accept-language": "en" } })
    } catch (err) {
      if (signal.aborted) throw err
      const e = err as Error
      throw new Error(e.name === "TimeoutError" ? `${url.host} did not answer within ${PAGE_MS / 1000} seconds` : `${url.host} could not be reached: ${e.message}`)
    }
    if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
      await res.body?.cancel().catch(() => {})
      if (hop >= HOPS) throw new Error(`${asked} was sent on ${HOPS} times and still gave no page`)
      let next: URL
      try { next = webAddress(new URL(res.headers.get("location")!, url).href) } catch (err) { throw new Error(`${url.href} sends on to an address that is not opened: ${(err as Error).message}`) }
      url = next
      continue
    }
    if (!res.ok) {
      const said = lines(await res.text().catch(() => "")).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 200)
      throw new Error(`${url.host} answered HTTP ${res.status}${res.statusText ? ` ${res.statusText}` : ""}${said ? `: ${said}` : ""}`)
    }
    const type = (res.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase() || "unknown"
    const charset = /charset=["']?([\w-]+)/i.exec(res.headers.get("content-type") ?? "")?.[1]
    const { bytes, cut } = await bodyOf(res)
    const page = { url: asked, landed: url.href, type, ...(cut ? { cut } : {}) }
    const html = type === "text/html" || type === "application/xhtml+xml"
    // a server that names no kind, or a wrong one, is read by how its answer begins
    const looksText = !bytes.subarray(0, 2000).includes(0)
    if (!html && !TEXTUAL.test(type) && !(type === "unknown" && looksText)) return { ...page, title: "", text: "", links: [], bytes }
    let raw: string
    // the letters are read as the server names them; a name that is not known is read as UTF-8
    try { raw = new TextDecoder((charset ?? "utf-8") as ConstructorParameters<typeof TextDecoder>[0]).decode(bytes) } catch { raw = new TextDecoder().decode(bytes) }
    if (html || (type === "unknown" && /^\s*<(?:!doctype|html)/i.test(raw))) return { ...page, ...(await pageText(raw, url.href)) }
    return { ...page, title: "", text: raw.replace(/\r\n?/g, "\n").trim(), links: [] }
  }
}
