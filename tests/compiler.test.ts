import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, rm, mkdir, writeFile, readFile } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import { compileProject, parseFrontmatter } from '../src/core/compiler'
import { pathExists } from '../src/utils/fs'

describe('compiler (dotai build)', () => {
  let tmpDir: string
  let aiPath: string

  beforeEach(async () => {
    tmpDir = await mkdtemp(join(tmpdir(), 'dotai-test-compiler-'))
    aiPath = join(tmpDir, '.ai')
    await mkdir(join(aiPath, 'commands'), { recursive: true })
    await mkdir(join(aiPath, 'rules'), { recursive: true })
  })

  afterEach(async () => {
    await rm(tmpDir, { recursive: true, force: true })
  })

  it('parses frontmatter strings, booleans, and inline arrays', () => {
    const parsed = parseFrontmatter(
      '---\ndescription: "Deploy app"\nalwaysApply: true\ntools: [claude, gemini]\n---\nBody text\n'
    )
    expect(parsed.meta.description).toBe('Deploy app')
    expect(parsed.meta.alwaysApply).toBe(true)
    expect(parsed.meta.tools).toEqual(['claude', 'gemini'])
    expect(parsed.body.trim()).toBe('Body text')
  })

  it('compiles canonical command to Gemini TOML, Copilot prompt, and Antigravity workflow', async () => {
    await writeFile(
      join(aiPath, 'commands', 'ship.md'),
      `---
description: Ship a release
args: "<env>"
---

Run tests and deploy to $ARGUMENTS.
`
    )

    const tools = ['claude', 'gemini', 'copilot', 'antigravity']
    const checkBefore = await compileProject(aiPath, tools, { check: true })
    expect(checkBefore.staleCount).toBe(3)

    const built = await compileProject(aiPath, tools)
    expect(built.changedCount).toBe(3)

    const gemini = await readFile(join(aiPath, 'commands-gemini', 'ship.toml'), 'utf-8')
    expect(gemini).toContain('description = "Ship a release"')
    expect(gemini).toContain('{{args}}')

    const copilot = await readFile(join(aiPath, 'prompts', 'ship.prompt.md'), 'utf-8')
    expect(copilot).toContain('mode: agent')
    expect(copilot).toContain('${input:args:<env>}')

    const workflow = await readFile(join(aiPath, 'workflows', 'ship.md'), 'utf-8')
    expect(workflow).toContain('$ARGUMENTS')

    const checkAfter = await compileProject(aiPath, tools, { check: true })
    expect(checkAfter.staleCount).toBe(0)
  })

  it('honors optional tools filter in command frontmatter', async () => {
    await writeFile(
      join(aiPath, 'commands', 'only-gemini.md'),
      `---
description: Gemini only
tools: [claude, gemini]
---
Hello {{args}}
`
    )

    await compileProject(aiPath, ['claude', 'gemini', 'copilot', 'antigravity'])
    expect(await pathExists(join(aiPath, 'commands-gemini', 'only-gemini.toml'))).toBe(true)
    expect(await pathExists(join(aiPath, 'prompts', 'only-gemini.prompt.md'))).toBe(false)
    expect(await pathExists(join(aiPath, 'workflows', 'only-gemini.md'))).toBe(false)
  })

  it('compiles rules into Copilot instructions and Cursor .mdc rules', async () => {
    await writeFile(
      join(aiPath, 'rules', 'api.md'),
      `---
description: REST API rules
globs: "src/api/**"
alwaysApply: false
---
Always return JSON errors.
`
    )
    await writeFile(
      join(aiPath, 'rules', 'global.md'),
      `---
description: Always on rule
alwaysApply: true
---
No console.log in production.
`
    )

    await compileProject(aiPath, ['copilot', 'cursor'])

    const copilotApi = await readFile(join(aiPath, 'instructions', 'api.instructions.md'), 'utf-8')
    expect(copilotApi).toContain('applyTo: "src/api/**"')

    const copilotGlobal = await readFile(join(aiPath, 'instructions', 'global.instructions.md'), 'utf-8')
    expect(copilotGlobal).toContain('applyTo: "**"')

    const cursorApi = await readFile(join(aiPath, 'rules-cursor', 'api.mdc'), 'utf-8')
    expect(cursorApi).toContain('globs: "src/api/**"')
    expect(cursorApi).toContain('alwaysApply: false')
  })

  it('preserves hand-edited target files unless force is true', async () => {
    await mkdir(join(aiPath, 'commands-gemini'), { recursive: true })
    await writeFile(join(aiPath, 'commands', 'custom.md'), '---\ndescription: C\n---\nNew body')
    await writeFile(join(aiPath, 'commands-gemini', 'custom.toml'), 'description = "Hand written"\nprompt = "Keep me"\n')

    const res1 = await compileProject(aiPath, ['gemini'])
    expect(res1.entries[0].status).toBe('skipped-manual')
    expect(await readFile(join(aiPath, 'commands-gemini', 'custom.toml'), 'utf-8')).toContain('Keep me')

    const res2 = await compileProject(aiPath, ['gemini'], { force: true })
    expect(res2.entries[0].status).toBe('updated')
    expect(await readFile(join(aiPath, 'commands-gemini', 'custom.toml'), 'utf-8')).toContain('New body')
  })
})
