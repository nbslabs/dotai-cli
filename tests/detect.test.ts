import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, rm, mkdir, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import { detectProjectStack, renderDetectedAiMd } from '../src/core/detect'
import { getTemplateContent } from '../src/core/scaffold'

describe('detectProjectStack', () => {
  let tmpDir: string

  beforeEach(async () => {
    tmpDir = await mkdtemp(join(tmpdir(), 'dotai-test-detect-'))
  })

  afterEach(async () => {
    await rm(tmpDir, { recursive: true, force: true })
  })

  it('detects TypeScript, pnpm, frameworks, scripts, directories, and .gitignore patterns', async () => {
    await writeFile(
      join(tmpDir, 'package.json'),
      JSON.stringify({
        name: 'web-app',
        dependencies: { next: '^15.0.0', react: '^19.0.0' },
        devDependencies: { typescript: '^5.8.0', vitest: '^3.0.0' },
        scripts: { dev: 'next dev', build: 'next build', test: 'vitest run', lint: 'eslint .' },
      })
    )
    await writeFile(join(tmpDir, 'pnpm-lock.yaml'), 'lockfileVersion: 9.0\n')
    await writeFile(join(tmpDir, '.gitignore'), 'coverage/\n.next/\n# comment\n.claude/\n')
    await mkdir(join(tmpDir, 'src'))
    await mkdir(join(tmpDir, 'tests'))

    const stack = await detectProjectStack(tmpDir)
    expect(stack.packageManager).toBe('pnpm')
    expect(stack.languages[0]).toContain('TypeScript')
    expect(stack.frameworks.some((f) => f.includes('Next.js'))).toBe(true)
    expect(stack.testRunners.some((t) => t.includes('Vitest'))).toBe(true)
    expect(stack.commands.some((c) => c.command === 'pnpm test')).toBe(true)
    expect(stack.directories.some((d) => d.dir === 'src/')).toBe(true)
    expect(stack.extraIgnorePatterns).toContain('coverage/')
    expect(stack.extraIgnorePatterns).not.toContain('.claude/')

    const baseAiMd = getTemplateContent('AI.md', { projectName: 'web-app', projectDescription: '' })
    const enriched = renderDetectedAiMd(baseAiMd, stack)
    expect(enriched).toContain('Next.js')
    expect(enriched).toContain('`pnpm test`')
    expect(enriched).toContain('src/')
  })

  it('detects Go and Rust stacks', async () => {
    await writeFile(join(tmpDir, 'go.mod'), 'module example.com/app\n\ngo 1.23\nrequire github.com/gin-gonic/gin v1.10.0\n')
    await writeFile(join(tmpDir, 'Cargo.toml'), '[package]\nname = "demo"\n[dependencies]\ntokio = "1"\n')

    const stack = await detectProjectStack(tmpDir)
    expect(stack.languages).toContain('Go 1.23')
    expect(stack.languages).toContain('Rust')
    expect(stack.frameworks).toContain('Gin')
    expect(stack.frameworks).toContain('Tokio')
  })
})
