import { expect, spyOn, test } from "bun:test"
import { testRender } from "@opentui/react/test-utils"
import { act } from "react"
import { ActiveContext, AppContext, type App } from "../src/ui/context"
import { TerminalPane } from "../src/ui/other-panes"
import { closeShell, openShell } from "../src/ui/terminals"

test("Colab sign-in opens and copies the full URL without placing it or the code in PTY scrollback", async () => {
  const id = "test-colab-sign-in"
  const url = "https://accounts.google.com/o/oauth2/auth?client_id=public-test&state=" + "demo".repeat(180)
  const fakeAuth = `
    printf '%s\\n' '  https://accounts.google.com.invalid/o/oauth2/auth?state=invalid'
    printf '  %s' "$1"
    sleep .02
    printf '%s\\nEnter the authorization code: ' "$2"
    IFS= read -r input
    test "$input" = dummy-code && printf 'Received test input\\n'
  `
  const argv = ["/bin/sh", "-c", fakeAuth, "fake-colab", url.slice(0, -4), url.slice(-4)]
  const cwd = process.cwd()
  const app = { toast: () => {} } as unknown as App
  const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
  globals.IS_REACT_ACT_ENVIRONMENT = true
  let testUi!: Awaited<ReturnType<typeof testRender>>
  let restoreClipboard: (() => void) | undefined
  let restoreSpawn: (() => void) | undefined
  try {
    const opened: string[][] = []
    const browserCommand = process.platform === "darwin" ? ["/usr/bin/open", "-n", "-u", url] : ["xdg-open", url]
    const copied: Array<string | Blob> = []
    const spawn = Bun.spawn.bind(Bun)
    const stub = spyOn(Bun, "spawn").mockImplementation(((...args: Parameters<typeof Bun.spawn>) => {
      const [command, options] = args as unknown as [string[], { stdin?: Blob }]
      if (command[0] === "/usr/bin/open" || command[0] === "xdg-open") {
        opened.push(command)
      } else if (command[0] === "/usr/bin/pbcopy") {
        copied.push(options.stdin!)
      } else return spawn(...args)
      return { exited: Promise.resolve(0) }
    }) as typeof Bun.spawn)
    restoreSpawn = () => stub.mockRestore()
    await act(async () => {
      testUi = await testRender(<AppContext.Provider value={app}><ActiveContext.Provider value={true}>
        <TerminalPane termId={id} cwd={cwd} width={90} height={18} argv={argv} colabSignIn onExit={() => {}} />
      </ActiveContext.Provider></AppContext.Provider>, { width: 90, height: 18 })
    })
    const shell = openShell(id, cwd, 88, 16, argv, true)
    await act(async () => {
      for (let n = 0; n < 100 && !shell.colabAuth?.awaitingCode; n++) await Bun.sleep(10)
    })
    await testUi.renderOnce()
    expect(shell.colabAuth?.url).toBe(url)
    const screen = testUi.captureCharFrame()
    expect(screen).toContain("Open Google sign-in")
    expect(screen).toContain("Copy link")
    expect(screen).not.toContain("client_id=public-test")
    if (process.platform === "darwin") expect(screen).toContain("Paste code")

    const clipboard = spyOn(testUi.renderer, "copyToClipboardOSC52").mockImplementation(text => {
      copied.push(text)
      return true
    })
    restoreClipboard = () => clipboard.mockRestore()
    const click = async (label: string) => {
      const lines = screen.split("\n")
      const y = lines.findIndex(line => line.includes(label))
      await act(async () => { await testUi.mockMouse.click(lines[y]!.indexOf(label) + 1, y) })
    }
    const rows = screen.split("\n")
    const linkY = rows.findIndex(line => line.includes("Open Google sign-in"))
    const linkX = rows[linkY]!.indexOf("sign-in")
    await act(async () => {
      await testUi.mockMouse.pressDown(linkX, linkY)
      expect(opened).toEqual([browserCommand, browserCommand])
      await testUi.mockMouse.release(linkX, linkY)
      await testUi.mockMouse.doubleClick(linkX, linkY)
    })
    expect(opened).toEqual(Array(4).fill(browserCommand))
    expect(testUi.renderer.getSelection()?.getSelectedText() ?? "").toBe("")
    await click("Copy link")
    expect(await Promise.all(copied.map(text => typeof text === "string" ? text : text.text()))).toEqual([url])

    await act(async () => {
      await testUi.mockInput.pasteBracketedText(url)
      await testUi.mockInput.pressEnter()
    })
    await testUi.renderOnce()
    expect(testUi.captureCharFrame()).toContain("That is a link.")
    expect(shell.dead).toBeUndefined()
    await act(async () => {
      await testUi.mockInput.pasteBracketedText("dummy-code\n")
      await testUi.mockInput.pressEnter()
      expect(await Promise.race([shell.proc.exited, Bun.sleep(1000).then(() => "no exit")])).toBe(0)
    })
    await testUi.renderOnce()
    expect(testUi.captureCharFrame()).toContain("Google Colab is connected.")
    const output = Buffer.concat(shell.log).toString("utf8")
    expect(output).toContain("Received test input")
    expect(output).not.toContain("dummy-code")
    expect(output).not.toContain(url)
  } finally {
    restoreClipboard?.()
    restoreSpawn?.()
    if (testUi) act(() => testUi.renderer.destroy())
    closeShell(id)
  }
})

test("Hugging Face controls wait for a complete provider URL across PTY chunks", async () => {
  const { HubSignInLink, isHubSignIn } = await import("../src/ui/terminal-links")
  expect(isHubSignIn(["roguescientist","research","hf","connect"])).toBe(true)
  expect(isHubSignIn(["roguescientist","research","hf","hardware"])).toBe(false)
  const prompt = new HubSignInLink()
  const chunk = (s: string) => prompt.read(new TextEncoder().encode(s))
  chunk("    https://huggingface.co.example.test/activate\r\n")
  chunk("    https://huggingface.co@other.test/activate\r\n")
  chunk("    \x1b[36mhttps://huggingface.co/activate?user_")
  expect(prompt.url).toBeUndefined()
  chunk("code=ABCD-EFGH\x1b[0m\r\n")
  expect(prompt.url).toBe("https://huggingface.co/activate?user_code=ABCD-EFGH")
})

test("the official short device URL can arrive separately from its user code", async () => {
  const { HubSignInLink } = await import("../src/ui/terminal-links")
  const prompt = new HubSignInLink()
  prompt.read(Buffer.from("   https://hf.co/oauth/device\r\n"))
  expect(prompt.url).toBe("https://hf.co/oauth/device")
  prompt.read(Buffer.from("    And enter the code: FAKE-TEST\r\n"))
  expect(prompt.code).toBe("FAKE-TEST")
})
