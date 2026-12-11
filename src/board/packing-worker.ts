import { comparePackings, type PackingPair } from "./packing-comparison"

declare const self: { onmessage: (event: MessageEvent<PackingPair>) => void }

self.onmessage = (event: MessageEvent<PackingPair>) => {
  try { postMessage({ comparison: comparePackings(event.data.before, event.data.after) }) }
  catch (error) { postMessage({ error: error instanceof Error ? error.message : String(error) }) }
}
