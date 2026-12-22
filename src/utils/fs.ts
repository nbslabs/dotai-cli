import { access, mkdir, readFile, writeFile, lstat, stat, readdir, constants } from 'fs/promises'
import { createHash } from 'crypto'
import { dirname, join, relative } from 'path'

export async function fileExists(filePath: string): Promise<boolean> {
  try {
    const s = await lstat(filePath)
    return s.isFile() || s.isSymbolicLink()
  } catch {
    return false
  }
}

export async function dirExists(dirPath: string): Promise<boolean> {
  try {
    const s = await lstat(dirPath)
    return s.isDirectory()
  } catch {
    return false
  }
}

export async function pathExists(p: string): Promise<boolean> {
  try {
    await access(p, constants.F_OK)
    return true
  } catch {
    // Also check via lstat for broken symlinks
    try {
      await lstat(p)
      return true
    } catch {
      return false
    }
  }
}

export async function ensureDir(dirPath: string): Promise<void> {
  await mkdir(dirPath, { recursive: true })
}

export async function readJsonFile<T = unknown>(filePath: string): Promise<T> {
  const content = await readFile(filePath, 'utf-8')
  return JSON.parse(content) as T
}

export async function writeJsonFile(filePath: string, data: unknown): Promise<void> {
  await ensureDir(dirname(filePath))
  await writeFile(filePath, JSON.stringify(data, null, 2) + '\n', 'utf-8')
}

export async function readTextFile(filePath: string): Promise<string> {
  return readFile(filePath, 'utf-8')
}

export async function writeTextFile(filePath: string, content: string): Promise<void> {
  await ensureDir(dirname(filePath))
  await writeFile(filePath, content, 'utf-8')
}

export async function isSymbolicLink(filePath: string): Promise<boolean> {
  try {
    const s = await lstat(filePath)
    return s.isSymbolicLink()
  } catch {
    return false
  }
}

/**
 * Returns true if both paths are non-symlink files sharing the exact same inode (hardlink).
 */
export async function isSameFile(a: string, b: string): Promise<boolean> {
  try {
    const [la, lb] = await Promise.all([lstat(a), lstat(b)])
    if (la.isSymbolicLink() || lb.isSymbolicLink()) return false
    if (!la.isFile() || !lb.isFile()) return false
    const [sa, sb] = await Promise.all([stat(a), stat(b)])
    return sa.ino !== 0 && sa.ino === sb.ino && sa.dev === sb.dev && sa.nlink > 1
  } catch {
    return false
  }
}

/**
 * Compute SHA-256 hex digest of UTF-8 content (normalized line endings).
 */
export function sha256(content: string): string {
  return createHash('sha256').update(content.replace(/\r\n/g, '\n'), 'utf-8').digest('hex')
}

/**
 * Compute a display-friendly relative path with forward slashes on all platforms.
 */
export function normalizeRelPath(from: string, to: string): string {
  return relative(from, to).replace(/\\/g, '/')
}

/**
 * Recursively count all files in a directory.
 */
export async function countFiles(dirPath: string): Promise<number> {
  let count = 0
  try {
    const entries = await readdir(dirPath, { withFileTypes: true })
    for (const entry of entries) {
      if (entry.isDirectory()) {
        count += await countFiles(join(dirPath, entry.name))
      } else {
        count++
      }
    }
  } catch {
    // Directory doesn't exist or can't be read
  }
  return count
}
