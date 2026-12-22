import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { mkdtemp, rm, mkdir, writeFile, readFile } from 'fs/promises'
import { execFile } from 'child_process'
import { promisify } from 'util'
import { tmpdir } from 'os'
import { join, resolve } from 'path'
import { existsSync } from 'fs'
import { pathExists } from '../src/utils/fs'
import { KnowledgeMcpServer } from '../src/core/knowledge/mcp'

const execFileAsync = promisify(execFile)
const CLI_PATH = resolve(__dirname, '..', 'dist', 'index.js')

async function runCli(
  args: string[],
  cwd: string,
  extraEnv?: Record<string, string>
): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, [CLI_PATH, ...args], {
      cwd,
      env: { ...process.env, DOTAI_NO_UPDATE_CHECK: '1', NO_COLOR: '1', ...extraEnv },
    })
    return { stdout, stderr, exitCode: 0 }
  } catch (err: unknown) {
    const e = err as { stdout?: string; stderr?: string; code?: number }
    return {
      stdout: e.stdout || '',
      stderr: e.stderr || '',
      exitCode: typeof e.code === 'number' ? e.code : 1,
    }
  }
}

describe('Section 4 features end-to-end', () => {
  let tmpDir: string

  beforeAll(() => {
    if (!existsSync(CLI_PATH)) {
      throw new Error('dist/index.js not built — run `npm run build` first')
    }
  })

  beforeEach(async () => {
    tmpDir = await mkdtemp(join(tmpdir(), 'dotai-test-v4-'))
    await mkdir(join(tmpDir, '.git'))
  })

  afterEach(async () => {
    await rm(tmpDir, { recursive: true, force: true })
  })

  it('4.1 copy mode writes managed header, detects stale copy, and sync refreshes it', async () => {
    const initRes = await runCli(['init', '--yes', '--tools', 'claude', '--mode', 'copy'], tmpDir)
    expect(initRes.exitCode).toBe(0)

    const claudeMd = await readFile(join(tmpDir, 'CLAUDE.md'), 'utf-8')
    expect(claudeMd).toMatch(/^<!-- managed by dotai — edit \.ai\/AI\.md -->/)

    expect((await runCli(['status', '--json'], tmpDir)).exitCode).toBe(0)

    // Edit source -> CLAUDE.md copy is now stale
    await writeFile(join(tmpDir, '.ai', 'AI.md'), '# Updated AI instructions\n')
    const staleStatus = await runCli(['status', '--json'], tmpDir)
    expect(staleStatus.exitCode).toBe(1)

    // Sync refreshes managed copy
    expect((await runCli(['sync'], tmpDir)).exitCode).toBe(0)
    const refreshed = await readFile(join(tmpDir, 'CLAUDE.md'), 'utf-8')
    expect(refreshed).toContain('# Updated AI instructions')
    expect((await runCli(['status', '--json'], tmpDir)).exitCode).toBe(0)
  })

  it('4.2 dotai build compiles canonical commands & rules and --check catches drift', async () => {
    await runCli(['init', '--yes', '--tools', 'claude,gemini,copilot,antigravity'], tmpDir)

    await writeFile(
      join(tmpDir, '.ai', 'commands', 'release.md'),
      '---\ndescription: Cut a release\nargs: "<semver>"\n---\nRelease $ARGUMENTS now.\n'
    )

    const drift = await runCli(['build', '--check', '--json'], tmpDir)
    expect(drift.exitCode).toBe(1)

    const built = await runCli(['build'], tmpDir)
    expect(built.exitCode).toBe(0)
    expect(await pathExists(join(tmpDir, '.ai', 'commands-gemini', 'release.toml'))).toBe(true)
    expect(await pathExists(join(tmpDir, '.ai', 'prompts', 'release.prompt.md'))).toBe(true)
    expect(await pathExists(join(tmpDir, '.ai', 'workflows', 'release.md'))).toBe(true)
    expect(await pathExists(join(tmpDir, '.ai', 'instructions', 'general.instructions.md'))).toBe(true)

    const clean = await runCli(['build', '--check'], tmpDir)
    expect(clean.exitCode).toBe(0)
  })

  it('4.3 dotai check detects secrets & budget violations, and hooks install/status/remove work', async () => {
    await runCli(['init', '--yes', '--tools', 'claude'], tmpDir)
    expect((await runCli(['check', '--json'], tmpDir)).exitCode).toBe(0)

    // Budget fail
    const budgetFail = await runCli(['check', '--budget', '10', '--json'], tmpDir)
    expect(budgetFail.exitCode).toBe(1)
    expect(JSON.parse(budgetFail.stdout).failures.some((f: { category: string }) => f.category === 'budget')).toBe(true)

    // Literal secret fail
    await writeFile(
      join(tmpDir, '.ai', 'settings', 'claude-mcp.json'),
      JSON.stringify({ mcpServers: { s: { command: 'node', env: { OPENAI_API_KEY: 'sk-1234567890abcdef' } } } })
    )
    const secretFail = await runCli(['check', '--json'], tmpDir)
    expect(secretFail.exitCode).toBe(1)
    expect(JSON.parse(secretFail.stdout).failures.some((f: { category: string }) => f.category === 'secrets')).toBe(true)

    // Hooks install / status / remove
    expect((await runCli(['hooks', 'install'], tmpDir)).exitCode).toBe(0)
    const hookStatus = JSON.parse((await runCli(['hooks', 'status', '--json'], tmpDir)).stdout)
    expect(hookStatus['post-checkout']).toBe(true)
    expect(hookStatus['post-merge']).toBe(true)

    expect((await runCli(['hooks', 'remove'], tmpDir)).exitCode).toBe(0)
    const afterRm = JSON.parse((await runCli(['hooks', 'status', '--json'], tmpDir)).stdout)
    expect(afterRm['post-checkout']).toBe(false)
  })

  it('4.5 init --detect pre-fills AI.md and enriches .aiignore', async () => {
    await writeFile(
      join(tmpDir, 'package.json'),
      JSON.stringify({
        name: 'detected-app',
        devDependencies: { typescript: '^5.8.0', vitest: '^2.0.0' },
        scripts: { build: 'tsup', test: 'vitest run' },
      })
    )
    await writeFile(join(tmpDir, '.gitignore'), 'coverage/\n.cache/\n')
    await mkdir(join(tmpDir, 'src'))

    const res = await runCli(['init', '--yes', '--detect', '--tools', 'claude'], tmpDir)
    expect(res.exitCode).toBe(0)

    const aiMd = await readFile(join(tmpDir, '.ai', 'AI.md'), 'utf-8')
    expect(aiMd).toContain('TypeScript')
    expect(aiMd).toContain('`npm test`')

    const aiignore = await readFile(join(tmpDir, '.ai', 'ignore', '.aiignore'), 'utf-8')
    expect(aiignore).toContain('coverage/')
  })

  it('4.6 pack export/add/sync and skill add --from work with local packs', async () => {
    // Project A creates custom rule + skill and exports a pack
    const projA = join(tmpDir, 'proj-a')
    const packDir = join(tmpDir, 'shared-pack')
    const projB = join(tmpDir, 'proj-b')
    await mkdir(join(projA, '.git'), { recursive: true })
    await mkdir(join(projB, '.git'), { recursive: true })

    await runCli(['init', '--yes', '--tools', 'claude'], projA)
    await runCli(['rule', 'add', 'org-style', '--always'], projA)
    await runCli(['skill', 'add', 'org-review', '-d', 'Org review checklist'], projA)
    expect((await runCli(['pack', 'export', packDir], projA)).exitCode).toBe(0)
    expect(await pathExists(join(packDir, 'dotai-pack.json'))).toBe(true)

    // Project B consumes pack and installs a single skill via --from
    await runCli(['init', '--yes', '--tools', 'claude'], projB)
    expect((await runCli(['pack', 'add', packDir], projB)).exitCode).toBe(0)
    expect(await pathExists(join(projB, '.ai', 'rules', 'org-style.md'))).toBe(true)
    expect(await pathExists(join(projB, '.ai', 'skills', 'org-review', 'SKILL.md'))).toBe(true)

    const skillFromRes = await runCli(
      ['skill', 'add', 'copied-skill', '--from', join(packDir, 'skills', 'org-review')],
      projB
    )
    expect(skillFromRes.exitCode).toBe(0)
    expect(await pathExists(join(projB, '.ai', 'skills', 'copied-skill', 'SKILL.md'))).toBe(true)
  })

  it('4.7 dotai import migrates Cursor .mdc, Gemini .toml, and Copilot prompts/instructions', async () => {
    await runCli(['init', '--yes', '--tools', 'claude,gemini,copilot', '--no-link'], tmpDir)

    await mkdir(join(tmpDir, '.cursor', 'rules'), { recursive: true })
    await writeFile(
      join(tmpDir, '.cursor', 'rules', 'sql.mdc'),
      '---\ndescription: SQL safety\nglobs: "db/**"\nalwaysApply: false\n---\nUse parameterized queries.\n'
    )
    await mkdir(join(tmpDir, '.gemini', 'commands'), { recursive: true })
    await writeFile(
      join(tmpDir, '.gemini', 'commands', 'migrate.toml'),
      'description = "Run DB migration"\nprompt = """\nMigrate {{args}}\n"""\n'
    )

    const res = await runCli(['import', '--json'], tmpDir)
    expect(res.exitCode).toBe(0)
    const data = JSON.parse(res.stdout)
    expect(data.imported.length).toBeGreaterThanOrEqual(2)
    expect(await pathExists(join(tmpDir, '.ai', 'rules', 'sql.md'))).toBe(true)
    expect(await pathExists(join(tmpDir, '.ai', 'commands', 'migrate.md'))).toBe(true)
    expect(await readFile(join(tmpDir, '.ai', 'commands', 'migrate.md'), 'utf-8')).toContain('$ARGUMENTS')
  })

  it('4.8 pluggable registry supports optional tools (cursor, codex) and customTools', async () => {
    await runCli(['init', '--yes', '--tools', 'claude,cursor,codex'], tmpDir)
    expect(await pathExists(join(tmpDir, 'AGENTS.md'))).toBe(true)

    const listAll = JSON.parse((await runCli(['list', '--all', '--json'], tmpDir)).stdout)
    expect(listAll.some((t: { id: string; optional: boolean }) => t.id === 'cursor' && t.optional)).toBe(true)
    expect(listAll.some((t: { id: string }) => t.id === 'codex')).toBe(true)
  })

  it('4.9 global mode (--global) initializes ~/.ai and links global paths', async () => {
    const fakeHome = join(tmpDir, 'fake-home')
    await mkdir(fakeHome)

    const res = await runCli(
      ['init', '--global', '--yes', '--tools', 'claude,codex'],
      tmpDir,
      { DOTAI_HOME: fakeHome }
    )
    expect(res.exitCode).toBe(0)
    expect(await pathExists(join(fakeHome, '.ai', 'AI.md'))).toBe(true)
    expect(await pathExists(join(fakeHome, '.claude', 'CLAUDE.md'))).toBe(true)
    expect(await pathExists(join(fakeHome, '.codex', 'AGENTS.md'))).toBe(true)

    const st = await runCli(['status', '--global', '--json'], tmpDir, { DOTAI_HOME: fakeHome })
    expect(st.exitCode).toBe(0)
  })

  it('4.10 monorepo init --package and status --recursive work across packages', async () => {
    await runCli(['init', '--yes', '--tools', 'claude'], tmpDir)
    const pkgRes = await runCli(['init', '--package', 'apps/web', '--yes', '--tools', 'claude'], tmpDir)
    expect(pkgRes.exitCode).toBe(0)
    expect(await pathExists(join(tmpDir, 'apps', 'web', '.ai', 'AI.md'))).toBe(true)
    expect(await pathExists(join(tmpDir, 'apps', 'web', 'CLAUDE.md'))).toBe(true)

    const rec = await runCli(['status', '--recursive', '--json'], tmpDir)
    expect(rec.exitCode).toBe(0)
    const packages = JSON.parse(rec.stdout)
    expect(packages.map((p: { package: string }) => p.package)).toEqual(['.', 'apps/web'])
  })

  it('4.11 knowledge lint, compact, ranked query, and paginated explore work', async () => {
    await runCli(['init', '--yes', '--tools', 'claude'], tmpDir)
    await runCli(['knowledge', 'init'], tmpDir)

    const gotchasPath = join(tmpDir, '.ai', 'knowledge', 'gotchas.md')
    await writeFile(
      gotchasPath,
      `# Gotchas\n\n### 2026-01-01 - by claude\nCheck \`src/does-not-exist.ts\` carefully.\n\n### 2026-01-02 - by gemini\nCheck \`src/does-not-exist.ts\` carefully.\n`
    )

    const lintRes = await runCli(['knowledge', 'lint', '--json'], tmpDir)
    expect(lintRes.exitCode).toBe(1)
    const lintJson = JSON.parse(lintRes.stdout)
    expect(lintJson.issues.some((i: { type: string }) => i.type === 'stale-path')).toBe(true)
    expect(lintJson.issues.some((i: { type: string }) => i.type === 'duplicate-entry')).toBe(true)

    const compactRes = await runCli(['knowledge', 'compact', '--json'], tmpDir)
    expect(compactRes.exitCode).toBe(0)
    expect(JSON.parse(compactRes.stdout).totalRemoved).toBe(1)

    // MCP ranked query & paginated explore
    await mkdir(join(tmpDir, 'src'), { recursive: true })
    await writeFile(join(tmpDir, 'src', 'a.ts'), 'export const a = 1\n')
    await writeFile(join(tmpDir, 'src', 'b.ts'), 'export const b = 2\n')
    await writeFile(join(tmpDir, 'src', 'c.ts'), 'export const c = 3\n')

    const server = new KnowledgeMcpServer(join(tmpDir, '.ai', 'knowledge'), tmpDir, '.ai')
    const page1 = await server.handleRequest({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'knowledge_explore', arguments: { path: 'src', maxFiles: 2, offset: 0 } },
    })
    const p1Text = (page1?.result as { content: { text: string }[] }).content[0].text
    expect(p1Text).toContain('src/a.ts')
    expect(p1Text).toContain('offset: 2')

    const page2 = await server.handleRequest({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name: 'knowledge_explore', arguments: { path: 'src', maxFiles: 2, offset: 2 } },
    })
    const p2Text = (page2?.result as { content: { text: string }[] }).content[0].text
    expect(p2Text).toContain('src/c.ts')
    expect(p2Text).toContain('end of results')
  })

  it('4.12 dotai eject materializes standalone copies and removes .dotai.json', async () => {
    await runCli(['init', '--yes', '--tools', 'claude', '--mode', 'copy'], tmpDir)
    const ejectRes = await runCli(['eject', '--yes', '--json'], tmpDir)
    expect(ejectRes.exitCode).toBe(0)

    expect(await pathExists(join(tmpDir, '.dotai.json'))).toBe(false)
    expect(await pathExists(join(tmpDir, 'CLAUDE.md'))).toBe(true)
    // Managed header stripped so ejected file is clean
    const content = await readFile(join(tmpDir, 'CLAUDE.md'), 'utf-8')
    expect(content).not.toContain('managed by dotai')
    // .ai/ preserved unless --remove-ai
    expect(await pathExists(join(tmpDir, '.ai'))).toBe(true)
  })

  it('4.13 dotai doctor --env --json reports environment diagnostics', async () => {
    const res = await runCli(['doctor', '--env', '--json'], tmpDir)
    expect(res.exitCode).toBe(0)
    const parsed = JSON.parse(res.stdout)
    expect(Array.isArray(parsed.env)).toBe(true)
    expect(parsed.env.some((c: { name: string }) => c.name === 'node')).toBe(true)
  })
})
