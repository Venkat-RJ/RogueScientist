import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs"

// Exercise the CLI adapter protocol without accessing a Google account.
const [configFlag, configFile, command, ...args] = process.argv.slice(2)
if (configFlag !== "--config" || !configFile) process.exit(2)
const scenario = JSON.parse(readFileSync(configFile + ".scenario", "utf8"))
appendFileSync(configFile + ".calls", JSON.stringify([command, ...args]) + "\n")

switch (command) {
  case "usage":
    if (scenario.disconnected) {
      console.error("To authorize colab-cli, visit this URL in any browser: https://example.com/secret")
      process.exit(1)
    }
    {
      // the account's rate is what its machines use: a machine held adds the scenario's rate
      const held = existsSync(configFile)
      if (held && scenario.usageFailsHeld) { console.error("[colab] Error: the usage request failed."); process.exit(1) }
      console.log(`Current balance: ${scenario.balance ?? "3.14"} compute units\nUsage rate: ${(held ? Number(scenario.rate ?? 0) : 0).toFixed(2)}/hr\nActive assignments: ${held ? 1 : 0}`)
    }
    break
  case "sessions":
    if (existsSync(configFile)) console.log(`[${readFileSync(configFile, "utf8")}] roguescientist-test-vm | Hardware: T4 | Shape: Standard | Variant: GPU`)
    else if ((scenario.orphanOnNew || scenario.unavailable === "late") && existsSync(configFile + ".orphan")) console.log("[?] orphan-vm | Hardware: T4 | Shape: Standard | Variant: GPU")
    else if (scenario.external) console.log("[?] external-vm | Hardware: CPU | Shape: Standard | Variant: DEFAULT")
    else console.log("[colab] No active sessions found on server.")
    break
  case "new":
    if (scenario.unavailable) {
      // no machine of this kind to give, as Colab's command says it after its own retries
      if (scenario.unavailable === "late") writeFileSync(configFile + ".orphan", "")
      console.error(`[colab] Creating session '${args[1]}'...\n[colab] Backend returned HTTP 503 while allocating T4. Otherwise, capacity for this runtime may be temporarily unavailable; wait and retry, try another accelerator, or check \`colab sessions\`.`)
      process.exit(1)
    }
    if (scenario.orphanOnNew) {
      writeFileSync(configFile + ".orphan", "")
      process.exit(1)
    }
    writeFileSync(configFile, args[1]!)
    console.log("[colab] Session READY.")
    break
  case "stop":
    if (!scenario.releaseUnconfirmed) rmSync(configFile)
    console.log("[colab] Session terminated.")
    break
  case "exec": {
    const script = readFileSync(args[args.indexOf("--file") + 1]!, "utf8")
    const payload = JSON.parse(Buffer.from(/_payload = json.loads\(base64.b64decode\('([^']+)'\)\)/.exec(script)![1]!, "base64").toString())
    appendFileSync(configFile + ".calls", JSON.stringify([payload.action]) + "\n")
    // the machine was given back: its name is no longer known to the command
    if (scenario.gone && payload.action !== "hardware") { console.error("[colab] Session 'roguescientist-test' not found."); process.exit(1) }
    switch (payload.action) {
      case "hardware":
        console.log('ROGUESCIENTIST_COMPUTE_REPLY {"cpuCount":2,"gpuName":"fixture GPU"}')
        break
      case "poll": {
        const log = payload.logOffset ? "" : Buffer.from("epoch 1\n").toString("base64")
        const metrics = payload.metricsOffset ? "" : Buffer.from('{"accuracy":0.75}\n').toString("base64")
        const status = scenario.remoteStatus ?? "completed"
        console.log("ROGUESCIENTIST_COMPUTE_REPLY " + JSON.stringify({
          status, ...(status === "completed" && !scenario.noExitCode ? { exitCode: 0 } : {}),
          log: { data: log, more: false }, metrics: { data: metrics, more: false },
        }))
        break
      }
      case "manifest":
        console.log("ROGUESCIENTIST_COMPUTE_REPLY " + JSON.stringify([{
          path: "model.bin", remotePath: "artifacts/model.bin", size: 4,
          sha256: new Bun.CryptoHasher("sha256").update("data").digest("hex"),
        }]))
        break
      case "launch":
        if (scenario.ambiguousLaunch) process.exit(1)
        console.log("ROGUESCIENTIST_COMPUTE_REPLY {}")
        break
      default:
        console.log("ROGUESCIENTIST_COMPUTE_REPLY {}")
    }
    break
  }
  case "upload":
    if (!existsSync(args[2]!)) process.exit(3)
    break
  case "download":
    writeFileSync(args[3]!, scenario.badDownload ? "badd" : "data")
    break
  default:
    process.exit(2)
}
