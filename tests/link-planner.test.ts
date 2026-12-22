import { describe, it, expect } from 'vitest'
import { planLinks, planSafeUnlinks } from '../src/core/link-planner'

describe('link-planner', () => {
  const projectRoot = '/tmp/demo-project'

  it('deduplicates shared targets and tracks all owners', () => {
    const plan = planLinks(projectRoot, {
      aiDir: '.ai',
      tools: ['gemini', 'antigravity'],
    })

    const geminiMd = plan.filter((l) => l.relTarget === 'GEMINI.md')
    expect(geminiMd).toHaveLength(1)
    expect(geminiMd[0].owners).toEqual(['gemini', 'antigravity'])

    const settings = plan.filter((l) => l.relTarget === '.gemini/settings.json')
    expect(settings).toHaveLength(1)
    expect(settings[0].owners).toEqual(['gemini', 'antigravity'])
  })

  it('protects shared targets when removing only one owning tool', () => {
    const safe = planSafeUnlinks(
      projectRoot,
      { aiDir: '.ai', tools: ['gemini', 'antigravity'] },
      ['gemini']
    )

    const targets = safe.map((l) => l.relTarget)
    // Shared with antigravity -> MUST NOT be unlinked
    expect(targets).not.toContain('GEMINI.md')
    expect(targets).not.toContain('.gemini/settings.json')
    expect(targets).not.toContain('.gemini/knowledge')
    // Unique to gemini -> safe to unlink
    expect(targets).toContain('.gemini/commands')
    expect(targets).toContain('.geminiignore')
  })

  it('unlinks shared targets once no remaining tool owns them', () => {
    const safe = planSafeUnlinks(
      projectRoot,
      { aiDir: '.ai', tools: ['gemini', 'antigravity'] },
      ['gemini', 'antigravity']
    )

    const targets = safe.map((l) => l.relTarget)
    expect(targets).toContain('GEMINI.md')
    expect(targets).toContain('.gemini/settings.json')
  })
})
