import { createHash } from "node:crypto"
import { createReadStream, readdirSync } from "node:fs"
import { join } from "node:path"

export async function fileDigest(file: string) {
  const digest = createHash("sha256")
  for await (const bytes of createReadStream(file)) digest.update(bytes)
  return digest.digest("hex")
}

export async function inputManifest(root: string) {
  const files: Record<string, string> = Object.create(null)
  async function walk(prefix: string) {
    for (const entry of readdirSync(join(root, prefix), { withFileTypes: true })) {
      const path = join(prefix, entry.name)
      if (entry.isDirectory()) await walk(path)
      else if (entry.isFile()) files[path] = await fileDigest(join(root, path))
    }
  }
  await walk("")
  return files
}
