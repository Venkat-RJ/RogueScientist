/**
 * How much of this computer is in use right now: the share of all its processors that was busy since the last look,
 * and the memory that is held. Read for the Compute pane's two bars. It starts nothing that outlives the watch.
 */
import { cpus, freemem, totalmem } from "node:os"
import { readFile } from "node:fs/promises"

export interface MachineUsage {
  /** 0 to 1: how busy all processors together were since the last look. */
  cpu: number
  memoryUsed: number
  memoryTotal: number
}

/**
 * Memory in use, as the system's own monitor counts it. What the system calls free leaves out what it holds only as
 * a cache and gives back at once, so "total minus free" reads nearly full on a computer with room to spare.
 */
async function memoryUsed(): Promise<number> {
  const rough = totalmem() - freemem()
  try {
    if (process.platform === "darwin") {
      const out = await new Response(Bun.spawn(["/usr/bin/vm_stat"], { stdout: "pipe", stderr: "ignore", stdin: "ignore" }).stdout).text()
      const page = Number(/page size of (\d+) bytes/.exec(out)?.[1] ?? 16384)
      const pages = (name: string) => Number(new RegExp(name + ":\\s+(\\d+)").exec(out)?.[1] ?? 0)
      const used = (pages("Pages active") + pages("Pages wired down") + pages("Pages occupied by compressor")) * page
      return used > 0 ? used : rough
    }
    if (process.platform === "linux") {
      const text = await readFile("/proc/meminfo", "utf8")
      const kb = (name: string) => Number(new RegExp("^" + name + ":\\s+(\\d+) kB", "m").exec(text)?.[1])
      const total = kb("MemTotal"), open = kb("MemAvailable")
      if (total > 0 && open >= 0) return (total - open) * 1024
    }
  } catch { /* the rough count stands */ }
  return rough
}

type Times = ReturnType<typeof cpus>[number]["times"]
/** The share of all processors that was busy between two looks. */
function busyShare(was: Times[], now: Times[]): number {
  let busy = 0, all = 0
  for (const [i, t] of now.entries()) {
    const before = was[i] ?? t
    const worked = (t.user - before.user) + (t.sys - before.sys) + (t.nice - before.nice) + (t.irq - before.irq)
    busy += worked
    all += worked + (t.idle - before.idle)
  }
  return all > 0 ? busy / all : 0
}

/** The usage now, read once: the processors are watched for `overMs`, since with no time gone by there is nothing to count. */
export async function readUsage(overMs = 300): Promise<MachineUsage> {
  const was = cpus().map(core => core.times)
  const [used] = await Promise.all([memoryUsed(), new Promise(r => setTimeout(r, overMs))])
  return { cpu: busyShare(was, cpus().map(core => core.times)), memoryUsed: used, memoryTotal: totalmem() }
}

/** Reads the usage now and then every `everyMs`, until the returned function is called. */
export function watchUsage(onUsage: (usage: MachineUsage) => void, everyMs = 2000): () => void {
  let last = cpus().map(core => core.times), stopped = false, reading = false
  const read = async () => {
    if (reading) return
    reading = true
    try {
      const now = cpus().map(core => core.times), cpu = busyShare(last, now)
      last = now
      const used = await memoryUsed()
      if (!stopped) onUsage({ cpu, memoryUsed: used, memoryTotal: totalmem() })
    } finally { reading = false }
  }
  // the first reading is taken a moment after the start: with no time gone by there is nothing to count, and it
  // would say that the processors are idle
  const first = setTimeout(() => void read(), 400)
  const timer = setInterval(() => void read(), everyMs)
  // a watch alone does not keep Rogue Scientist from ending
  first.unref?.(); timer.unref?.()
  return () => { stopped = true; clearTimeout(first); clearInterval(timer) }
}
