import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, rm, readFile, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import { scaffoldAiDir, updateGitignore, getTemplateContent } from '../src/core/scaffold'
import { readManifest } from '../src/core/manifest'
import { pathExists } from '../src/utils/fs'

describe('scaffold', () => {
  let tmpDir: string

  beforeEach(async () => {
    tmpDir = await mkdtemp(join(tmpdir(), 'dotai-test-scaffold-'))
  })

  afterEach(async () => {
    await rm(tmpDir, { recursive: true, force: true })
  })

  describe('scaffoldAiDir', () => {
    it('creates .ai/ directory structure and hash manifest', async () => {
      await scaffoldAiDir(tmpDir, {
        projectName: 'TestProject',
        projectDescription: 'A test project',
        aiDir: '.ai',
        tools: ['claude', 'gemini'],
      })

      const aiPath = join(tmpDir, '.ai')
      expect(await pathExists(aiPath)).toBe(true)
      expect(await pathExists(join(aiPath, 'AI.md'))).toBe(true)
      expect(await pathExists(join(aiPath, 'rules', 'general.md'))).toBe(true)
      expect(await pathExists(join(aiPath, 'rules', 'security.md'))).toBe(true)

      const manifest = await readManifest(aiPath)
      expect(manifest).not.toBeNull()
      expect(manifest!.files['AI.md']).toBeTruthy()
    })

    it('writes nothing when dryRun is true', async () => {
      const files = await scaffoldAiDir(tmpDir, {
        projectName: 'DryProject',
        projectDescription: '',
        aiDir: '.ai',
        tools: ['claude', 'gemini'],
        dryRun: true,
      })

      expect(files.length).toBeGreaterThan(0)
      expect(await pathExists(join(tmpDir, '.ai'))).toBe(false)
    })

    it('produces valid portable JSON for all settings templates even with Windows paths', async () => {
      const winVars = {
        projectName: 'WinProj',
        projectDescription: '',
        projectRoot: 'C:\\Users\\Developer\\AppData\\Local\\project',
      }

      for (const tpl of [
        'settings-claude.json',
        'settings-claude-mcp.json',
        'settings-gemini.json',
        'settings-copilot-mcp.json',
      ]) {
        const raw = getTemplateContent(tpl, winVars)
        const parsed = JSON.parse(raw)
        expect(parsed).toBeTypeOf('object')
        // No hardcoded local Windows paths leaked into committed templates
        expect(raw).not.toContain('C:\\Users')
      }

      const geminiMcp = JSON.parse(getTemplateContent('settings-gemini.json', winVars))
      expect(geminiMcp.mcpServers['dotai-knowledge'].args).toContain('@nbslabs/dotai')

      const copilotMcp = JSON.parse(getTemplateContent('settings-copilot-mcp.json', winVars))
      expect(copilotMcp.servers['dotai-knowledge'].args).toContain('@nbslabs/dotai')
    })

    it('uses valid top-level TOML schema for Gemini /learn command', () => {
      const toml = getTemplateContent('learn.toml', { projectName: 'P', projectDescription: '' })
      expect(toml).toMatch(/^description\s*=/m)
      expect(toml).toMatch(/^prompt\s*=/m)
      expect(toml).not.toContain('[command.instructions]')
    })

    it('substitutes project name in templates', async () => {
      await scaffoldAiDir(tmpDir, {
        projectName: 'MyApp',
        projectDescription: 'My awesome app',
        aiDir: '.ai',
        tools: ['claude'],
      })

      const content = await readFile(join(tmpDir, '.ai', 'AI.md'), 'utf-8')
      expect(content).toContain('MyApp')
      expect(content).toContain('My awesome app')
    })

    it('does not overwrite existing files', async () => {
      await scaffoldAiDir(tmpDir, {
        projectName: 'First',
        projectDescription: '',
        aiDir: '.ai',
        tools: ['claude'],
      })

      await scaffoldAiDir(tmpDir, {
        projectName: 'Second',
        projectDescription: '',
        aiDir: '.ai',
        tools: ['claude'],
      })

      const content = await readFile(join(tmpDir, '.ai', 'AI.md'), 'utf-8')
      expect(content).toContain('First')
    })

    it('creates all subdirectories', async () => {
      await scaffoldAiDir(tmpDir, {
        projectName: 'TestProject',
        projectDescription: '',
        aiDir: '.ai',
        tools: ['claude', 'gemini', 'copilot', 'antigravity'],
      })

      expect(await pathExists(join(tmpDir, '.ai', 'rules'))).toBe(true)
      expect(await pathExists(join(tmpDir, '.ai', 'commands'))).toBe(true)
      expect(await pathExists(join(tmpDir, '.ai', 'skills'))).toBe(true)
      expect(await pathExists(join(tmpDir, '.ai', 'settings'))).toBe(true)
      expect(await pathExists(join(tmpDir, '.ai', 'ignore'))).toBe(true)
    })

    it('returns list of created files', async () => {
      const files = await scaffoldAiDir(tmpDir, {
        projectName: 'TestProject',
        projectDescription: '',
        aiDir: '.ai',
        tools: ['claude'],
      })

      expect(files.length).toBeGreaterThan(0)
      expect(files.some((f) => f.includes('AI.md'))).toBe(true)
    })
  })

  describe('updateGitignore', () => {
    it('creates .gitignore if not exists', async () => {
      const count = await updateGitignore(tmpDir, ['.claude/', 'CLAUDE.md'])
      expect(count).toBe(2)

      const content = await readFile(join(tmpDir, '.gitignore'), 'utf-8')
      expect(content).toContain('.claude/')
      expect(content).toContain('CLAUDE.md')
    })

    it('appends to existing .gitignore', async () => {
      await writeFile(join(tmpDir, '.gitignore'), 'node_modules/\n')

      const count = await updateGitignore(tmpDir, ['.claude/'])
      expect(count).toBe(1)

      const content = await readFile(join(tmpDir, '.gitignore'), 'utf-8')
      expect(content).toContain('node_modules/')
      expect(content).toContain('.claude/')
    })

    it('does not duplicate entries', async () => {
      await writeFile(join(tmpDir, '.gitignore'), '.claude/\n')

      const count = await updateGitignore(tmpDir, ['.claude/'])
      expect(count).toBe(0)
    })

    it('returns 0 for empty entries', async () => {
      const count = await updateGitignore(tmpDir, [])
      expect(count).toBe(0)
    })
  })
})
