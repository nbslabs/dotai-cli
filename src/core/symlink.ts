import { symlink, unlink, lstat, readlink, rename, rm, link as fsLink, copyFile, cp, readFile, writeFile } from 'fs/promises'
import { relative, dirname, resolve, basename, extname } from 'path'
import { isWindows } from './platform'
import { ensureDir, pathExists, isSymbolicLink as checkIsSymlink, isSameFile, sha256 } from '../utils/fs'

export type LinkMode = 'auto' | 'symlink' | 'copy'
export type LinkStrategyUsed = 'symlink' | 'junction' | 'hardlink' | 'copy'

export const MANAGED_COPY_HEADER_RE = /^<!-- managed by dotai — edit [^\n]+ -->\r?\n/

export interface SymlinkOptions {
  force?: boolean
  backup?: boolean
  dryRun?: boolean
  mode?: LinkMode
  relSourceLabel?: string
}

export interface RemoveOptions {
  restore?: boolean
  dryRun?: boolean
  expectedSource?: string
  mode?: LinkMode
}

export interface SymlinkResult {
  source: string
  target: string
  status: 'created' | 'already-linked' | 'skipped' | 'backed-up-and-created' | 'removed' | 'error' | 'dry-run'
  strategy?: LinkStrategyUsed
  message?: string
}

export type SymlinkVerifyStatus = 'valid' | 'broken' | 'wrong-target' | 'not-symlink' | 'missing' | 'stale-copy'

export interface SymlinkStatus {
  target: string
  expectedSource: string
  status: SymlinkVerifyStatus
  strategy?: LinkStrategyUsed
  actualTarget?: string
  message?: string
}

function stripManagedHeader(content: string): string {
  return content.replace(MANAGED_COPY_HEADER_RE, '')
}

export async function isManagedCopyFile(filePath: string): Promise<boolean> {
  try {
    const s = await lstat(filePath)
    if (!s.isFile()) return false
    const content = await readFile(filePath, 'utf-8')
    return MANAGED_COPY_HEADER_RE.test(content)
  } catch {
    return false
  }
}

async function writeManagedCopy(source: string, target: string, relSourceLabel?: string): Promise<void> {
  const isDir = await detectIsDir(source)
  if (isDir) {
    await cp(source, target, { recursive: true, force: true })
    return
  }

  if (extname(source).toLowerCase() === '.md') {
    const label = relSourceLabel || computeRelativePath(source, target).replace(/\\/g, '/')
    const raw = await readFile(source, 'utf-8')
    const body = stripManagedHeader(raw)
    await writeFile(target, `<!-- managed by dotai — edit ${label} -->\n${body}`, 'utf-8')
  } else {
    await copyFile(source, target)
  }
}

/**
 * Create a link from target -> source, using relative paths for portability.
 * On Windows without Developer Mode, automatically falls back from file symlink
 * to NTFS hardlink (same volume, zero drift) or managed copy when mode === 'auto'.
 */
export async function createSymlink(
  source: string,
  target: string,
  opts: SymlinkOptions = {}
): Promise<SymlinkResult> {
  const { force = false, backup = true, dryRun = false, mode = 'auto', relSourceLabel } = opts

  if (dryRun) {
    return { source, target, status: 'dry-run', message: `Would link ${target} → ${source}` }
  }

  try {
    const targetLinkExists = await checkIsSymlink(target)
    const targetExists = await pathExists(target)

    if (targetLinkExists) {
      const currentTarget = await readlink(target)
      const expectedRelative = computeRelativePath(source, target)
      const sameTarget =
        currentTarget === expectedRelative ||
        resolve(dirname(target), currentTarget) === resolve(source)

      if (sameTarget && mode !== 'copy') {
        const isDir = await detectIsDir(source)
        return {
          source,
          target,
          status: 'already-linked',
          strategy: isWindows() && isDir ? 'junction' : 'symlink',
          message: 'Already correctly linked',
        }
      }

      if (!force) {
        return {
          source,
          target,
          status: 'skipped',
          message: `Symlink exists but points to ${currentTarget} instead of ${expectedRelative}`,
        }
      }

      await unlink(target)
    } else if (targetExists) {
      if (mode !== 'copy' && (await isSameFile(source, target))) {
        return {
          source,
          target,
          status: 'already-linked',
          strategy: 'hardlink',
          message: 'Already linked (hardlink)',
        }
      }

      const managedCopy = await isManagedCopyFile(target)
      if ((mode === 'copy' || managedCopy) && (await filesIdentical(source, target))) {
        return {
          source,
          target,
          status: 'already-linked',
          strategy: 'copy',
          message: 'Already synced (copy)',
        }
      }

      // Managed copy that became stale can be refreshed cleanly in copy mode even without --force
      if (managedCopy && mode === 'copy') {
        await writeManagedCopy(source, target, relSourceLabel)
        return {
          source,
          target,
          status: 'created',
          strategy: 'copy',
          message: 'Updated managed copy',
        }
      }

      if (!force) {
        return {
          source,
          target,
          status: 'skipped',
          message: `Real file/directory exists at ${target}. Use --force to overwrite.`,
        }
      }

      if (backup) {
        const backupPath = `${target}.dotai.bak`
        await rename(target, backupPath)
        const strategy = await createLinkFs(source, target, mode, relSourceLabel)
        return {
          source,
          target,
          status: 'backed-up-and-created',
          strategy,
          message: `Backed up to ${backupPath} and linked`,
        }
      } else {
        const s = await lstat(target)
        if (s.isDirectory()) {
          await rm(target, { recursive: true, force: true })
        } else {
          await unlink(target)
        }
      }
    }

    await ensureDir(dirname(target))
    const strategy = await createLinkFs(source, target, mode, relSourceLabel)

    return { source, target, status: 'created', strategy, message: 'Linked successfully' }
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err)
    return { source, target, status: 'error', message }
  }
}

/**
 * Remove a symlink (or hardlink/managed copy), optionally restoring backup.
 */
export async function removeSymlink(
  target: string,
  opts: RemoveOptions = {}
): Promise<SymlinkResult> {
  const { restore = true, dryRun = false, expectedSource, mode = 'auto' } = opts

  if (dryRun) {
    return { source: expectedSource || '', target, status: 'dry-run', message: `Would unlink ${target}` }
  }

  try {
    const isLink = await checkIsSymlink(target)
    const isHardlink = !isLink && expectedSource ? await isSameFile(target, expectedSource) : false
    const hasManagedHeader = !isLink && !isHardlink ? await isManagedCopyFile(target) : false
    const isManagedCopy =
      hasManagedHeader ||
      (!isLink &&
        !isHardlink &&
        mode === 'copy' &&
        expectedSource &&
        (await pathExists(target)) &&
        (await filesIdentical(expectedSource, target)))

    if (!isLink && !isHardlink && !isManagedCopy) {
      return {
        source: '',
        target,
        status: 'skipped',
        message: 'Not a dotai-managed link, skipping',
      }
    }

    let linkTarget = expectedSource || ''
    if (isLink) {
      linkTarget = await readlink(target)
      await unlink(target)
    } else {
      const s = await lstat(target)
      if (s.isDirectory()) {
        await rm(target, { recursive: true, force: true })
      } else {
        await unlink(target)
      }
    }

    const backupPath = `${target}.dotai.bak`
    if (restore && (await pathExists(backupPath))) {
      await rename(backupPath, target)
      return {
        source: linkTarget,
        target,
        status: 'removed',
        message: 'Unlinked and restored backup',
      }
    }

    return {
      source: linkTarget,
      target,
      status: 'removed',
      message: 'Unlinked successfully',
    }
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err)
    return { source: '', target, status: 'error', message }
  }
}

/**
 * Verify a link points to the expected source (supports symlinks, junctions, hardlinks, managed copies).
 */
export async function verifySymlink(
  target: string,
  expectedSource: string,
  opts: { mode?: LinkMode } = {}
): Promise<SymlinkStatus> {
  const exists = await pathExists(target)
  const isLink = await checkIsSymlink(target)

  if (!isLink && !exists) {
    return { target, expectedSource, status: 'missing', message: 'Path does not exist' }
  }

  if (!isLink) {
    if (await isSameFile(target, expectedSource)) {
      return { target, expectedSource, status: 'valid', strategy: 'hardlink' }
    }

    const managedCopy = await isManagedCopyFile(target)
    if (opts.mode === 'copy' || managedCopy) {
      const isDir = await detectIsDir(expectedSource)
      if (isDir) {
        return { target, expectedSource, status: 'valid', strategy: 'copy' }
      }
      if (await filesIdentical(expectedSource, target)) {
        return { target, expectedSource, status: 'valid', strategy: 'copy' }
      }
      return {
        target,
        expectedSource,
        status: 'stale-copy',
        strategy: 'copy',
        message: 'Copied file is out of sync with source',
      }
    }

    return { target, expectedSource, status: 'not-symlink', message: 'Path exists but is not a link' }
  }

  const actualTarget = await readlink(target)
  const expectedRelative = computeRelativePath(expectedSource, target)

  const resolvedActual = resolve(dirname(target), actualTarget)
  const resolvedExpected = resolve(expectedSource)

  if (resolvedActual === resolvedExpected || actualTarget === expectedRelative) {
    const sourceExists = await pathExists(resolvedActual)
    if (!sourceExists) {
      return {
        target,
        expectedSource,
        status: 'broken',
        actualTarget,
        message: 'Symlink target does not exist',
      }
    }
    const isDir = await detectIsDir(resolvedExpected)
    return {
      target,
      expectedSource,
      status: 'valid',
      strategy: isWindows() && isDir ? 'junction' : 'symlink',
      actualTarget,
    }
  }

  return {
    target,
    expectedSource,
    status: 'wrong-target',
    actualTarget,
    message: `Points to ${actualTarget} instead of ${expectedRelative}`,
  }
}

export async function isSymlink(path: string): Promise<boolean> {
  return checkIsSymlink(path)
}

export async function getSymlinkTarget(path: string): Promise<string | null> {
  try {
    return await readlink(path)
  } catch {
    return null
  }
}

function computeRelativePath(source: string, target: string): string {
  const targetDir = dirname(target)
  return relative(targetDir, source)
}

async function detectIsDir(source: string): Promise<boolean> {
  try {
    const s = await lstat(source)
    return s.isDirectory()
  } catch {
    const name = basename(source)
    return !name.includes('.')
  }
}

async function filesIdentical(a: string, b: string): Promise<boolean> {
  try {
    const [sa, sb] = await Promise.all([lstat(a), lstat(b)])
    if (!sa.isFile() || !sb.isFile()) return false
    const [ca, cb] = await Promise.all([readFile(a, 'utf-8'), readFile(b, 'utf-8')])
    return sha256(stripManagedHeader(ca)) === sha256(stripManagedHeader(cb))
  } catch {
    return false
  }
}

function isPermissionError(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException | null)?.code
  return code === 'EPERM' || code === 'EACCES'
}

async function createLinkFs(
  source: string,
  target: string,
  mode: LinkMode,
  relSourceLabel?: string
): Promise<LinkStrategyUsed> {
  const isDir = await detectIsDir(source)

  if (mode === 'copy') {
    await writeManagedCopy(source, target, relSourceLabel)
    return 'copy'
  }

  const relPath = computeRelativePath(source, target)

  if (isDir) {
    try {
      if (isWindows()) {
        await symlink(resolve(source), target, 'junction')
        return 'junction'
      } else {
        await symlink(relPath, target)
        return 'symlink'
      }
    } catch (err) {
      if (mode === 'auto' && isPermissionError(err)) {
        await cp(source, target, { recursive: true, force: true })
        return 'copy'
      }
      throw err
    }
  }

  try {
    await symlink(relPath, target)
    return 'symlink'
  } catch (err) {
    if (mode !== 'auto' || !isPermissionError(err)) {
      throw err
    }
    try {
      await fsLink(resolve(source), target)
      return 'hardlink'
    } catch {
      await writeManagedCopy(source, target, relSourceLabel)
      return 'copy'
    }
  }
}
