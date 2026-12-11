import type { CliRenderer } from "@opentui/core"

export async function copyTerminalText(text: string, renderer: CliRenderer) {
  if (process.platform === "darwin") {
    const proc = Bun.spawn(["/usr/bin/pbcopy"], {stdin: new Blob([text]), stdout:"ignore", stderr:"ignore"})
    if (await proc.exited !== 0) throw new Error("Clipboard unavailable")
  } else if (!renderer.copyToClipboardOSC52(text)) throw new Error("Clipboard unavailable")
}

export async function openSignInUrl(url: string) {
  const argv = process.platform === "darwin" ? ["/usr/bin/open", "-n", "-u", url] : ["xdg-open", url]
  if (await Bun.spawn(argv, {stdin:"ignore", stdout:"ignore", stderr:"ignore"}).exited !== 0) throw new Error("Browser unavailable")
}

export class HubSignInLink {
  private partial = ""
  private decoder = new TextDecoder()
  url?: string
  code?: string

  read(data: Uint8Array) {
    if (this.url && this.code) return
    const lines = (this.partial + this.decoder.decode(data, {stream:true})).split("\n")
    this.partial = lines.pop()!.slice(-16384)
    for (const line of lines) {
      const value = Bun.stripANSI(line).trim()
      if (/^https:\/\/(?:huggingface\.co|hf\.co)\/[^\s\x00-\x1f\x7f]+$/u.test(value)) {
        this.url = value
      }
      const code = /^And enter the code:\s+([A-Za-z0-9-]{4,32})$/.exec(value)?.[1]
      if (code) this.code = code
    }
  }
}

export const isHubSignIn = (argv?: string[]) =>
  argv?.at(-3) === "research" && argv.at(-2) === "hf" && argv.at(-1) === "connect"
