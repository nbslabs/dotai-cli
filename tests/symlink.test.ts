import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, rm, writeFile, readlink, lstat, mkdir, readFile } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import { createSymlink, removeSymlink, verifySymlink, isSymlink, getSymlinkTarget } from '../src/core/symlink'

describe('symlink', () => {
  let tmpDir: string

  beforeEach(async () => {
    tmpDir = await mkdtemp(join(tmpdir(), 'dotai-test-symlink-'))
  })

  afterEach(async () => {
    await rm(tmpDir, { recursive: true, force: true })
  })

  describe('createSymlink', () => {
    it('links a file (symlink or Windows hardlink fallback)', async () => {
      const source = join(tmpDir, 'source.txt')
      const target = join(tmpDir, 'target.txt')
      await writeFile(source, 'hello')

      const result = await createSymlink(source, target)
      expect(result.status).toBe('created')
      expect(['symlink', 'hardlink', 'copy']).toContain(result.strategy)

      const content = await readFile(target, 'utf-8')
      expect(content).toBe('hello')

      // Edits to source reflect in target when symlink or hardlink
      if (result.strategy === 'symlink' || result.strategy === 'hardlink') {
        await writeFile(source, 'updated')
        expect(await readFile(target, 'utf-8')).toBe('updated')
      }
    })

    it('creates a directory symlink / junction', async () => {
      const sourceDir = join(tmpDir, 'source-dir')
      const targetDir = join(tmpDir, 'target-dir')
      await mkdir(sourceDir)
      await writeFile(join(sourceDir, 'test.txt'), 'hello')

      const result = await createSymlink(sourceDir, targetDir)
      expect(result.status).toBe('created')

      const stat = await lstat(targetDir)
      expect(stat.isSymbolicLink()).toBe(true)
    })

    it('detects already-linked files', async () => {
      const source = join(tmpDir, 'source.txt')
      const target = join(tmpDir, 'target.txt')
      await writeFile(source, 'hello')

      await createSymlink(source, target)
      const result = await createSymlink(source, target)
      expect(result.status).toBe('already-linked')
    })

    it('skips when real file exists and no force', async () => {
      const source = join(tmpDir, 'source.txt')
      const target = join(tmpDir, 'target.txt')
      await writeFile(source, 'source content')
      await writeFile(target, 'existing content')

      const result = await createSymlink(source, target, { force: false })
      expect(result.status).toBe('skipped')

      const content = await readFile(target, 'utf-8')
      expect(content).toBe('existing content')
    })

    it('backs up and replaces with force', async () => {
      const source = join(tmpDir, 'source.txt')
      const target = join(tmpDir, 'target.txt')
      await writeFile(source, 'source content')
      await writeFile(target, 'existing content')

      const result = await createSymlink(source, target, { force: true, backup: true })
      expect(result.status).toBe('backed-up-and-created')

      const backup = await readFile(`${target}.dotai.bak`, 'utf-8')
      expect(backup).toBe('existing content')

      const content = await readFile(target, 'utf-8')
      expect(content).toBe('source content')
    })

    it('creates parent directories', async () => {
      const source = join(tmpDir, 'source.txt')
      const target = join(tmpDir, 'deep', 'nested', 'target.txt')
      await writeFile(source, 'hello')

      const result = await createSymlink(source, target)
      expect(result.status).toBe('created')
    })

    it('supports dry run', async () => {
      const source = join(tmpDir, 'source.txt')
      const target = join(tmpDir, 'target.txt')
      await writeFile(source, 'hello')

      const result = await createSymlink(source, target, { dryRun: true })
      expect(result.status).toBe('dry-run')

      const exists = await lstat(target).catch(() => null)
      expect(exists).toBeNull()
    })

    it('supports explicit copy mode and detects stale copies', async () => {
      const source = join(tmpDir, 'source.txt')
      const target = join(tmpDir, 'target.txt')
      await writeFile(source, 'v1')

      const created = await createSymlink(source, target, { mode: 'copy' })
      expect(created.status).toBe('created')
      expect(created.strategy).toBe('copy')

      const verifiedOk = await verifySymlink(target, source, { mode: 'copy' })
      expect(verifiedOk.status).toBe('valid')

      await writeFile(source, 'v2')
      const verifiedStale = await verifySymlink(target, source, { mode: 'copy' })
      expect(verifiedStale.status).toBe('stale-copy')
    })

    it('uses relative paths for symlinks when symlink strategy is active', async () => {
      const source = join(tmpDir, 'ai', 'file.txt')
      const target = join(tmpDir, 'link.txt')
      await mkdir(join(tmpDir, 'ai'))
      await writeFile(source, 'hello')

      const res = await createSymlink(source, target)
      expect(res.status).toBe('created')
      if (res.strategy === 'symlink') {
        const linkTarget = await readlink(target)
        expect(linkTarget).toBe(join('ai', 'file.txt'))
      }
    })
  })

  describe('removeSymlink', () => {
    it('removes a link and returns status removed', async () => {
      const source = join(tmpDir, 'source.txt')
      const target = join(tmpDir, 'target.txt')
      await writeFile(source, 'hello')
      await createSymlink(source, target)

      const result = await removeSymlink(target, { expectedSource: source })
      expect(result.status).toBe('removed')

      const exists = await lstat(target).catch(() => null)
      expect(exists).toBeNull()
    })

    it('skips non-managed real files', async () => {
      const target = join(tmpDir, 'real-file.txt')
      await writeFile(target, 'hello')

      const result = await removeSymlink(target)
      expect(result.status).toBe('skipped')

      const content = await readFile(target, 'utf-8')
      expect(content).toBe('hello')
    })

    it('restores backup if exists', async () => {
      const source = join(tmpDir, 'source.txt')
      const target = join(tmpDir, 'target.txt')
      await writeFile(source, 'source content')
      await writeFile(target, 'original content')

      await createSymlink(source, target, { force: true, backup: true })
      const res = await removeSymlink(target, { restore: true, expectedSource: source })
      expect(res.status).toBe('removed')

      const content = await readFile(target, 'utf-8')
      expect(content).toBe('original content')
    })
  })

  describe('verifySymlink', () => {
    it('returns valid for correct link', async () => {
      const source = join(tmpDir, 'source.txt')
      const target = join(tmpDir, 'target.txt')
      await writeFile(source, 'hello')
      await createSymlink(source, target)

      const status = await verifySymlink(target, source)
      expect(status.status).toBe('valid')
    })

    it('returns missing for non-existent path', async () => {
      const target = join(tmpDir, 'nonexistent')
      const source = join(tmpDir, 'source')

      const status = await verifySymlink(target, source)
      expect(status.status).toBe('missing')
    })

    it('returns not-symlink for unrelated real files', async () => {
      const target = join(tmpDir, 'real-file.txt')
      const source = join(tmpDir, 'source.txt')
      await writeFile(source, 'source')
      await writeFile(target, 'hello')

      const status = await verifySymlink(target, source)
      expect(status.status).toBe('not-symlink')
    })
  })

  describe('isSymlink & getSymlinkTarget', () => {
    it('returns true and target for directory symlink/junction', async () => {
      const sourceDir = join(tmpDir, 'src-dir')
      const targetDir = join(tmpDir, 'tgt-dir')
      await mkdir(sourceDir)
      await createSymlink(sourceDir, targetDir)

      expect(await isSymlink(targetDir)).toBe(true)
      expect(await getSymlinkTarget(targetDir)).toBeTruthy()
    })

    it('returns false and null for regular files', async () => {
      const file = join(tmpDir, 'file.txt')
      await writeFile(file, 'hello')

      expect(await isSymlink(file)).toBe(false)
      expect(await getSymlinkTarget(file)).toBeNull()
    })

    it('returns false for non-existent paths', async () => {
      expect(await isSymlink(join(tmpDir, 'nope'))).toBe(false)
    })
  })
})
