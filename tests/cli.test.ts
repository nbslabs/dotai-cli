import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { mkdtemp, rm, mkdir, readFile, writeFile, unlink } from 'fs/promises'
import { execFile } from 'child_process'
import { promisify } from 'util'
import { tmpdir } from 'os'
import { join, resolve } from 'path'
import { existsSync } from 'fs'
import { pathExists } from '../src/utils/fs'

const execFileAsync = promisify(execFile)
const CLI_PATH = resolve(__dirname, '..', 'dist', 'index.js')

async function runCli(
  args: string[],
  cwd: string
): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, [CLI_PATH, ...args], {
      cwd,
      env: { ...process.env, DOTAI_NO_UPDATE_CHECK: '1', NO_COLOR: '1' },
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

describe('CLI integration (dist/index.js)', () => {
  let tmpDir: string

  beforeAll(() => {
    if (!existsSync(CLI_PATH)) {
      throw new Error('dist/index.js not built — run `npm run build` before CLI integration tests')
    }
  })

  beforeEach(async () => {
    tmpDir = await mkdtemp(join(tmpdir(), 'dotai-test-cli-'))
    await mkdir(join(tmpDir, '.git'))
  })

  afterEach(async () => {
    await rm(tmpDir, { recursive: true, force: true })
  })

  it('shows friendly summary when invoked with no arguments', async () => {
    const res = await runCli(['--json'], tmpDir)
    expect(res.exitCode).toBe(0)
    const parsed = JSON.parse(res.stdout)
    expect(parsed.initialized).toBe(false)
    expect(parsed.nextStep).toBe('dotai init')
  })

  it('init --yes --dry-run creates no files', async () => {
    const res = await runCli(['init', '--yes', '--dry-run'], tmpDir)
    expect(res.exitCode).toBe(0)
    expect(await pathExists(join(tmpDir, '.ai'))).toBe(false)
    expect(await pathExists(join(tmpDir, '.dotai.json'))).toBe(false)
  })

  it('init --yes --no-link scaffolds without creating links', async () => {
    const res = await runCli(['init', '--yes', '--no-link'], tmpDir)
    expect(res.exitCode).toBe(0)
    expect(await pathExists(join(tmpDir, '.ai', 'AI.md'))).toBe(true)
    expect(await pathExists(join(tmpDir, 'CLAUDE.md'))).toBe(false)
  })

  it('init --yes produces valid JSON settings, healthy links, and passes doctor + status', async () => {
    const initRes = await runCli(['init', '--yes'], tmpDir)
    expect(initRes.exitCode).toBe(0)

    // Verify all generated settings files are valid JSON
    for (const f of ['claude.json', 'claude-mcp.json', 'gemini.json', 'copilot-mcp.json']) {
      const raw = await readFile(join(tmpDir, '.ai', 'settings', f), 'utf-8')
      expect(() => JSON.parse(raw)).not.toThrow()
    }

    // Status works from nested subdirectory too!
    const nested = join(tmpDir, 'src', 'deep')
    await mkdir(nested, { recursive: true })
    const statusRes = await runCli(['status', '--json'], nested)
    expect(statusRes.exitCode).toBe(0)
    const statusJson = JSON.parse(statusRes.stdout)
    expect(statusJson.every((t: { status: string }) => t.status === 'linked')).toBe(true)

    // Doctor --json outputs clean parseable JSON and exits 0
    const docRes = await runCli(['doctor', '--json'], tmpDir)
    expect(docRes.exitCode).toBe(0)
    expect(JSON.parse(docRes.stdout)).toEqual([])
  })

  it('doctor exits 1 when a link is missing and fixes it with --fix', async () => {
    await runCli(['init', '--yes', '--tools', 'claude'], tmpDir)
    await unlink(join(tmpDir, 'CLAUDE.md'))

    const failDoc = await runCli(['doctor', '--json'], tmpDir)
    expect(failDoc.exitCode).toBe(1)
    const issues = JSON.parse(failDoc.stdout)
    expect(issues.some((i: { type: string }) => i.type === 'missing-symlink')).toBe(true)

    const fixDoc = await runCli(['doctor', '--fix'], tmpDir)
    expect(fixDoc.exitCode).toBe(0)
    expect(await pathExists(join(tmpDir, 'CLAUDE.md'))).toBe(true)
  })

  it('remove gemini preserves GEMINI.md when antigravity is still configured', async () => {
    await runCli(['init', '--yes', '--tools', 'gemini,antigravity'], tmpDir)
    expect(await pathExists(join(tmpDir, 'GEMINI.md'))).toBe(true)

    const rmRes = await runCli(['remove', 'gemini'], tmpDir)
    expect(rmRes.exitCode).toBe(0)
    expect(await pathExists(join(tmpDir, 'GEMINI.md'))).toBe(true)
  })

  it('mcp add supports passthrough `--`, env placeholders, list --json, and remove', async () => {
    await runCli(['init', '--yes', '--tools', 'claude,copilot'], tmpDir)

    const addRes = await runCli(
      ['mcp', 'add', 'demo', '-e', 'MY_API_KEY', '--', 'node', '-e', 'console.log(1)'],
      tmpDir
    )
    expect(addRes.exitCode).toBe(0)

    const claudeMcp = JSON.parse(await readFile(join(tmpDir, '.ai', 'settings', 'claude-mcp.json'), 'utf-8'))
    expect(claudeMcp.mcpServers.demo.command).toBe('node')
    expect(claudeMcp.mcpServers.demo.args).toEqual(['-e', 'console.log(1)'])
    expect(claudeMcp.mcpServers.demo.env.MY_API_KEY).toBe('${MY_API_KEY}')

    const copilotMcp = JSON.parse(await readFile(join(tmpDir, '.ai', 'settings', 'copilot-mcp.json'), 'utf-8'))
    expect(copilotMcp.servers.demo.command).toBe('node')

    const listRes = await runCli(['mcp', 'list', '--json'], tmpDir)
    expect(listRes.exitCode).toBe(0)
    const servers = JSON.parse(listRes.stdout)
    expect(servers.some((s: { name: string }) => s.name === 'demo')).toBe(true)

    const rmRes = await runCli(['mcp', 'remove', 'demo'], tmpDir)
    expect(rmRes.exitCode).toBe(0)
  })

  it('rejects path traversal names in cmd add and rule add', async () => {
    await runCli(['init', '--yes', '--tools', 'claude'], tmpDir)

    const cmdRes = await runCli(['cmd', 'add', '../escaped'], tmpDir)
    expect(cmdRes.exitCode).toBe(1)

    const ruleRes = await runCli(['rule', 'add', '../escaped'], tmpDir)
    expect(ruleRes.exitCode).toBe(1)
  })

  it('stats --json reports context token estimates', async () => {
    await runCli(['init', '--yes', '--tools', 'claude'], tmpDir)

    const statsRes = await runCli(['stats', '--json'], tmpDir)
    expect(statsRes.exitCode).toBe(0)
    const stats = JSON.parse(statsRes.stdout)
    expect(stats.alwaysLoadedTokens).toBeGreaterThan(0)
    expect(stats.alwaysLoadedTokens).toBeLessThan(2000)
  })

  it('config set aiDir safely relocates directory and keeps links valid', async () => {
    await runCli(['init', '--yes', '--tools', 'claude'], tmpDir)

    const setRes = await runCli(['config', 'set', 'aiDir', '.custom-ai'], tmpDir)
    expect(setRes.exitCode).toBe(0)
    expect(await pathExists(join(tmpDir, '.custom-ai', 'AI.md'))).toBe(true)
    expect(await pathExists(join(tmpDir, '.ai'))).toBe(false)

    const statusRes = await runCli(['status', '--json'], tmpDir)
    expect(statusRes.exitCode).toBe(0)
  })

  it('sdd v2 init, new, approve, validate, next, and archive work end-to-end', async () => {
    await runCli(['init', '--yes', '--tools', 'claude'], tmpDir)

    const initRes = await runCli(['sdd', 'init'], tmpDir)
    expect(initRes.exitCode).toBe(0)
    expect(await pathExists(join(tmpDir, '.ai', 'commands', 'sdd.md'))).toBe(true)

    const newRes = await runCli(['sdd', 'new', 'auth-flow', '--track', 'standard'], tmpDir)
    expect(newRes.exitCode).toBe(0)

    const nextRes = await runCli(['sdd', 'next', 'auth-flow', '--json'], tmpDir)
    expect(nextRes.exitCode).toBe(0)
    const next = JSON.parse(nextRes.stdout)
    expect(next.feature).toBe('auth-flow')
    expect(next.next.agentPhase).toBe('specify')

    // Write spec.md with REQ-001 -> next should ask for human gate approval
    const { writeFile } = await import('fs/promises')
    await writeFile(join(tmpDir, '.ai', 'sdd', 'auth-flow', 'spec.md'), '# Spec\n- REQ-001: Login\n')
    const gateNext = JSON.parse((await runCli(['sdd', 'next', 'auth-flow', '--json'], tmpDir)).stdout)
    expect(gateNext.awaitingGate).toBe('spec')
    expect(gateNext.next.command).toBe('dotai sdd approve auth-flow spec')

    // Approve gate -> moves to plan
    const approveRes = await runCli(['sdd', 'approve', 'auth-flow', 'spec', '--json'], tmpDir)
    expect(approveRes.exitCode).toBe(0)
    expect(JSON.parse(approveRes.stdout).nextPhase).toBe('plan')

    // Validate passes
    const valRes = await runCli(['sdd', 'validate', 'auth-flow', '--json'], tmpDir)
    expect(valRes.exitCode).toBe(0)

    // Archive and verify list --archived
    expect((await runCli(['sdd', 'archive', 'auth-flow'], tmpDir)).exitCode).toBe(0)
    const archivedList = JSON.parse((await runCli(['sdd', 'list', '--archived', '--json'], tmpDir)).stdout)
    expect(archivedList.map((f: { name: string }) => f.name)).toEqual(['auth-flow'])
  })

  it('sdd v2 works standalone without dotai init (including from nested subdirs)', async () => {
    const initRes = await runCli(['sdd', 'init', '--tools', 'claude,gemini'], tmpDir)
    expect(initRes.exitCode).toBe(0)

    // No .dotai.json or AI.md created
    expect(existsSync(join(tmpDir, '.dotai.json'))).toBe(false)
    expect(existsSync(join(tmpDir, '.ai', 'AI.md'))).toBe(false)

    // Native skills + /sdd router installed for selected tools, referencing native skill dir
    expect(existsSync(join(tmpDir, '.claude', 'skills', 'sdd-specify-skill', 'SKILL.md'))).toBe(true)
    expect(existsSync(join(tmpDir, '.gemini', 'skills', 'sdd-specify-skill', 'SKILL.md'))).toBe(true)
    const claudeRouter = await readFile(join(tmpDir, '.claude', 'commands', 'sdd.md'), 'utf-8')
    expect(claudeRouter).toContain('.claude/skills/sdd-specify-skill/SKILL.md')
    const geminiRouter = await readFile(join(tmpDir, '.gemini', 'commands', 'sdd.toml'), 'utf-8')
    expect(geminiRouter).toContain('.gemini/skills/sdd-specify-skill/SKILL.md')

    // Create feature, run status from a nested subdirectory, approve, validate, next, archive
    expect((await runCli(['sdd', 'new', 'checkout-flow'], tmpDir)).exitCode).toBe(0)
    const nested = join(tmpDir, 'src', 'app')
    await mkdir(nested, { recursive: true })

    const overview = JSON.parse((await runCli(['sdd', 'status', '--json'], nested)).stdout)
    expect(overview.standalone).toBe(true)
    expect(overview.missingSkills).toBe(0)
    expect(overview.features).toHaveLength(1)

    await writeFile(
      join(tmpDir, '.ai', 'sdd', 'checkout-flow', 'spec.md'),
      '# Spec\n- REQ-001: Complete checkout\n'
    )
    const nextBefore = JSON.parse((await runCli(['sdd', 'next', 'checkout-flow', '--json'], nested)).stdout)
    expect(nextBefore.awaitingGate).toBe('spec')

    const approveRes = await runCli(['sdd', 'approve', 'checkout-flow', 'spec', '--json'], nested)
    expect(approveRes.exitCode).toBe(0)
    expect(JSON.parse(approveRes.stdout).nextPhase).toBe('plan')

    expect((await runCli(['sdd', 'validate', 'checkout-flow', '--json'], nested)).exitCode).toBe(0)
    expect((await runCli(['sdd', 'archive', 'checkout-flow'], nested)).exitCode).toBe(0)
    const archived = JSON.parse((await runCli(['sdd', 'list', '--archived', '--json'], tmpDir)).stdout)
    expect(archived.map((f: { name: string }) => f.name)).toEqual(['checkout-flow'])
  })
})
