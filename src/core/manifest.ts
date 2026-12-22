import { join } from 'path'
import { pathExists, readJsonFile, writeJsonFile, readTextFile, sha256 } from '../utils/fs'
import { VERSION } from '../version'

const MANIFEST_FILE = '.dotai-manifest.json'

export interface DotAiManifest {
  version: string
  files: Record<string, string> // relPath (forward slashes, relative to .ai/) -> sha256
}

export function getManifestPath(aiPath: string): string {
  return join(aiPath, MANIFEST_FILE)
}

export async function readManifest(aiPath: string): Promise<DotAiManifest | null> {
  const p = getManifestPath(aiPath)
  if (!(await pathExists(p))) return null
  try {
    return await readJsonFile<DotAiManifest>(p)
  } catch {
    return null
  }
}

export async function writeManifest(aiPath: string, manifest: DotAiManifest): Promise<void> {
  manifest.version = VERSION
  await writeJsonFile(getManifestPath(aiPath), manifest)
}

export function createEmptyManifest(): DotAiManifest {
  return { version: VERSION, files: {} }
}

export function recordManifestEntry(manifest: DotAiManifest, relPath: string, content: string): void {
  const key = relPath.replace(/\\/g, '/')
  manifest.files[key] = sha256(content)
}

/**
 * Returns true if the on-disk file matches the SHA-256 recorded in the manifest
 * (meaning the user has never modified it since dotai generated it).
 */
export async function isUnmodifiedByUser(
  filePath: string,
  relPath: string,
  manifest: DotAiManifest | null
): Promise<boolean> {
  if (!manifest) return false
  const key = relPath.replace(/\\/g, '/')
  const recorded = manifest.files[key]
  if (!recorded) return false
  try {
    const content = await readTextFile(filePath)
    return sha256(content) === recorded
  } catch {
    return false
  }
}
