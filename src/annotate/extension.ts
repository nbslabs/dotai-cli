import { cp, mkdir, readdir, readFile, rm } from 'fs/promises'
import { existsSync } from 'fs'
import { join, relative } from 'path'
import { getBundledExtensionDir } from './paths'

async function readTreeBuffers(rootDir: string): Promise<Map<string, Buffer>> {
  const out = new Map<string, Buffer>()
  if (!existsSync(rootDir)) return out

  const walk = async (dir: string): Promise<void> => {
    const entries = await readdir(dir, { withFileTypes: true })
    entries.sort((a, b) => a.name.localeCompare(b.name))
    for (const entry of entries) {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) {
        await walk(full)
      } else if (entry.isFile()) {
        const rel = relative(rootDir, full).replace(/\\/g, '/')
        out.set(rel, await readFile(full))
      }
    }
  }

  await walk(rootDir)
  return out
}

function treesEqual(a: Map<string, Buffer>, b: Map<string, Buffer>): boolean {
  if (a.size !== b.size) return false
  for (const [k, bufA] of a) {
    const bufB = b.get(k)
    if (!bufB || !bufA.equals(bufB)) return false
  }
  return true
}

export async function isExtensionUpToDate(home: string): Promise<boolean> {
  const src = getBundledExtensionDir()
  const dst = join(home, 'extension')
  if (!existsSync(dst)) return false
  const [srcTree, dstTree] = await Promise.all([readTreeBuffers(src), readTreeBuffers(dst)])
  return treesEqual(srcTree, dstTree)
}

/**
 * Copy the bundled Chrome MV3 extension to `<home>/extension` when missing or changed.
 */
export async function installExtension(
  home: string
): Promise<{ dir: string; changed: boolean }> {
  const src = getBundledExtensionDir()
  const dst = join(home, 'extension')

  const [srcTree, dstTree] = await Promise.all([readTreeBuffers(src), readTreeBuffers(dst)])
  if (treesEqual(srcTree, dstTree)) {
    return { dir: dst, changed: false }
  }

  await rm(dst, { recursive: true, force: true })
  await mkdir(dst, { recursive: true })
  await cp(src, dst, { recursive: true, force: true })
  return { dir: dst, changed: true }
}
