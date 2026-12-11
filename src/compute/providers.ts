import { colabProvider } from "./colab"
import { kaggleProvider } from "./kaggle"
import { hfProvider } from "./hf"
import { localProvider } from "./local"
import type { ComputeProvider } from "./types"

export const providers = new Map<string, ComputeProvider>(
  [localProvider, colabProvider, kaggleProvider, hfProvider].map(provider => [provider.id, provider]),
)
