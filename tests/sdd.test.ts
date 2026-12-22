import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, rm, readFile, writeFile, mkdir } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import {
  scaffoldSdd,
  createFeature,
  validateFeatureName,
  listFeatures,
  detectFeaturePhase,
  parseEvaluationVerdict,
  archiveFeature,
  migrateV1Feature,
  SDD_SKILLS,
} from '../src/core/sdd-scaffold'
import {
  readFeatureState,
  writeFeatureState,
  recordGateApproval,
  validateSddFeature,
} from '../src/core/sdd-state'
import { pathExists } from '../src/utils/fs'

describe('sdd v2', () => {
  let tmpDir: string
  let aiDir: string
  let aiPath: string

  beforeEach(async () => {
    tmpDir = await mkdtemp(join(tmpdir(), 'dotai-test-sdd-'))
    aiDir = '.ai'
    aiPath = join(tmpDir, aiDir)
    await mkdir(aiPath, { recursive: true })
    await mkdir(join(aiPath, 'commands'), { recursive: true })
    await mkdir(join(aiPath, 'commands-gemini'), { recursive: true })
    await mkdir(join(aiPath, 'prompts'), { recursive: true })
    await mkdir(join(aiPath, 'workflows'), { recursive: true })
    await mkdir(join(aiPath, 'skills'), { recursive: true })
    await writeFile(join(aiPath, 'AI.md'), '# AI Instructions — TestProject\n\n## Project Overview\n')
  })

  afterEach(async () => {
    await rm(tmpDir, { recursive: true, force: true })
  })

  describe('scaffoldSdd', () => {
    it('creates 5 focused v2 skill files and 1 /sdd router command per enabled tool', async () => {
      await scaffoldSdd(tmpDir, aiDir, { tools: ['claude', 'gemini'] })

      expect(SDD_SKILLS).toHaveLength(5)
      for (const skill of SDD_SKILLS) {
        const skillPath = join(aiPath, 'skills', skill.dirName, 'SKILL.md')
        expect(await pathExists(skillPath)).toBe(true)
      }

      // Single /sdd router for enabled tools only
      expect(await pathExists(join(aiPath, 'commands', 'sdd.md'))).toBe(true)
      expect(await pathExists(join(aiPath, 'commands-gemini', 'sdd.toml'))).toBe(true)
      expect(await pathExists(join(aiPath, 'prompts', 'sdd.prompt.md'))).toBe(false)
      expect(await pathExists(join(aiPath, 'workflows', 'sdd.md'))).toBe(false)
    })

    it('generates optional thin legacy aliases when legacyAliases is true', async () => {
      await scaffoldSdd(tmpDir, aiDir, { tools: ['claude'], legacyAliases: true })
      expect(await pathExists(join(aiPath, 'commands', 'sdd.md'))).toBe(true)
      expect(await pathExists(join(aiPath, 'commands', 'sdd-specify.md'))).toBe(true)
      expect(await pathExists(join(aiPath, 'commands', 'sdd-implement.md'))).toBe(true)
    })

    it('respects dryRun without writing files', async () => {
      const result = await scaffoldSdd(tmpDir, aiDir, { dryRun: true })
      expect(result.createdFiles.length).toBeGreaterThan(8)
      expect(await pathExists(join(aiPath, 'sdd'))).toBe(false)
    })

    it('restores only missing skills when onlySkills is true', async () => {
      await scaffoldSdd(tmpDir, aiDir, { tools: ['claude'] })
      const edited = join(aiPath, 'skills', 'sdd-review-skill', 'SKILL.md')
      const deleted = join(aiPath, 'skills', 'sdd-build-skill', 'SKILL.md')
      await writeFile(edited, '# Custom review skill')
      await rm(deleted)

      await scaffoldSdd(tmpDir, aiDir, { onlySkills: true, force: false })
      expect(await readFile(edited, 'utf-8')).toBe('# Custom review skill')
      expect(await pathExists(deleted)).toBe(true)
    })

    it('appends SDD block to AI.md without duplicating', async () => {
      await scaffoldSdd(tmpDir, aiDir, {})
      await scaffoldSdd(tmpDir, aiDir, { force: true })

      const content = await readFile(join(aiPath, 'AI.md'), 'utf-8')
      const matches = content.match(/## SDD Toolkit/g)
      expect(matches?.length).toBe(1)
    })
  })

  describe('createFeature, tracks, state.json & approvals', () => {
    it('creates v2 feature with state.json and respects track option', async () => {
      await scaffoldSdd(tmpDir, aiDir, {})
      const sddPath = join(aiPath, 'sdd')
      await createFeature(sddPath, 'quick-fix', aiDir, { track: 'quick' })

      const state = await readFeatureState(join(sddPath, 'quick-fix'))
      expect(state).not.toBeNull()
      expect(state!.version).toBe(2)
      expect(state!.track).toBe('quick')
      expect(state!.phase).toBe('specify')
      expect(state!.approvals.spec.approved).toBe(false)
    })

    it('enforces spec/plan/review gates and advances phases on approval', async () => {
      await scaffoldSdd(tmpDir, aiDir, {})
      const sddPath = join(aiPath, 'sdd')
      await createFeature(sddPath, 'user-auth', aiDir, { track: 'standard' })
      const fp = join(sddPath, 'user-auth')

      // Write real spec.md with REQ-001 -> awaits spec gate
      await writeFile(join(fp, 'spec.md'), '# Spec\n\n- REQ-001: Users can log in\n')
      let info = await detectFeaturePhase(fp)
      expect(info.awaitingGate).toBe('spec')
      expect(info.phaseId).toBe('specify')

      // Approve spec -> advances to plan
      const state = (await readFeatureState(fp))!
      recordGateApproval(state, 'spec', 'alice')
      await writeFeatureState(fp, state)

      info = await detectFeaturePhase(fp)
      expect(info.awaitingGate).toBeUndefined()
      expect(info.phaseId).toBe('plan')

      // Write design + task -> awaits plan gate
      await writeFile(join(fp, 'design.md'), '# Design\n')
      await writeFile(
        join(fp, 'tasks', '01_login.md'),
        '---\nid: T01\ncovers: [REQ-001]\ndepends_on: []\nstatus: pending\n---\n\n## Acceptance Criteria\n- Works\n\n## Tests\n- auth.test.ts\n'
      )
      info = await detectFeaturePhase(fp)
      expect(info.awaitingGate).toBe('plan')

      // Approve plan -> advances to build
      recordGateApproval(state, 'plan', 'alice')
      await writeFeatureState(fp, state)
      info = await detectFeaturePhase(fp)
      expect(info.phaseId).toBe('build')

      // Mark task passing -> advances to review
      await writeFile(
        join(fp, 'tasks', '01_login.md'),
        '---\nid: T01\ncovers: [REQ-001]\ndepends_on: []\nstatus: done\nverdict: pass\ncommit: abc1234\n---\n\n## Acceptance Criteria\n- Works\n\n## Tests\n- auth.test.ts\n'
      )
      info = await detectFeaturePhase(fp)
      expect(info.allPassed).toBe(true)
      expect(info.phaseId).toBe('review')

      // Write code-review.md -> awaits review gate -> approve -> close -> .synced -> closed
      await writeFile(join(fp, 'code-review.md'), '# Review\n')
      info = await detectFeaturePhase(fp)
      expect(info.awaitingGate).toBe('review')

      recordGateApproval(state, 'review', 'alice')
      await writeFeatureState(fp, state)
      info = await detectFeaturePhase(fp)
      expect(info.phaseId).toBe('close')

      await writeFile(join(fp, '.synced'), new Date().toISOString())
      info = await detectFeaturePhase(fp)
      expect(info.phaseId).toBe('closed')
      expect(info.hasSynced).toBe(true)
    })

    it('archives features and lists active vs archived separately', async () => {
      await scaffoldSdd(tmpDir, aiDir, {})
      const sddPath = join(aiPath, 'sdd')
      await createFeature(sddPath, 'feat-a', aiDir)
      await createFeature(sddPath, 'feat-b', aiDir)

      await archiveFeature(sddPath, 'feat-a')
      expect(await listFeatures(sddPath)).toEqual(['feat-b'])
      expect(await listFeatures(sddPath, { archived: true })).toEqual(['feat-a'])
    })
  })

  describe('validateSddFeature', () => {
    it('passes when all REQs are covered, tasks have criteria+tests, and DAG is acyclic', async () => {
      await scaffoldSdd(tmpDir, aiDir, {})
      const sddPath = join(aiPath, 'sdd')
      await createFeature(sddPath, 'payments', aiDir)
      const fp = join(sddPath, 'payments')

      await writeFile(join(fp, 'spec.md'), '# Spec\n- REQ-001: Charge card\n- REQ-002: Refund\n')
      await writeFile(
        join(fp, 'tasks', '01_charge.md'),
        '---\nid: T01\ncovers: [REQ-001]\ndepends_on: []\n---\n## Acceptance Criteria\n- Charges\n## Tests\n- charge.test.ts\n'
      )
      await writeFile(
        join(fp, 'tasks', '02_refund.md'),
        '---\nid: T02\ncovers: [REQ-002]\ndepends_on: [T01]\n---\n## Acceptance Criteria\n- Refunds\n## Tests\n- refund.test.ts\n'
      )

      const res = await validateSddFeature(fp, 'payments')
      expect(res.valid).toBe(true)
      expect(res.issues).toHaveLength(0)
    })

    it('detects uncovered requirements, missing tests, and circular dependencies', async () => {
      await scaffoldSdd(tmpDir, aiDir, {})
      const sddPath = join(aiPath, 'sdd')
      await createFeature(sddPath, 'broken', aiDir)
      const fp = join(sddPath, 'broken')

      await writeFile(join(fp, 'spec.md'), '# Spec\n- REQ-001: A\n- REQ-002: B\n')
      await writeFile(
        join(fp, 'tasks', '01_a.md'),
        '---\nid: T01\ncovers: [REQ-001]\ndepends_on: [T02]\n---\n## Acceptance Criteria\n- ok\n'
      )
      await writeFile(
        join(fp, 'tasks', '02_b.md'),
        '---\nid: T02\ncovers: []\ndepends_on: [T01]\n---\n## Acceptance Criteria\n- ok\n## Tests\n- b.test.ts\n'
      )

      const res = await validateSddFeature(fp, 'broken')
      expect(res.valid).toBe(false)
      const codes = res.issues.map((i) => i.code)
      expect(codes).toContain('uncovered-requirement')
      expect(codes).toContain('missing-tests')
      expect(codes).toContain('dependency-cycle')
    })
  })

  describe('migrateV1Feature', () => {
    it('merges legacy 8-phase artifacts into single-file v2 task + spec.md + state.json', async () => {
      const fp = join(aiPath, 'sdd', 'legacy-feat')
      await mkdir(join(fp, 'tasks'), { recursive: true })
      await mkdir(join(fp, 'plans'), { recursive: true })
      await mkdir(join(fp, 'evaluation'), { recursive: true })
      await writeFile(join(fp, 'idea.md'), '# Idea')
      await writeFile(join(fp, 'requirements.md'), '# Requirements\n\n## Functional Requirements\n1. REQ-001: Do X\n')
      await writeFile(join(fp, 'tasks', '01_setup.task.md'), '# Task 1\nDo setup')
      await writeFile(join(fp, 'plans', '01_setup.plan.md'), 'Step 1: create file')
      await writeFile(join(fp, 'evaluation', '01_setup.evaluation.md'), '- File exists')
      await writeFile(join(fp, 'evaluation', '01_setup.result.md'), '---\nverdict: pass\n---\nPASS')

      const res = await migrateV1Feature(fp, 'legacy-feat')
      expect(res.migratedTasks).toBe(1)
      expect(res.createdSpec).toBe(true)
      expect(res.createdState).toBe(true)

      expect(await pathExists(join(fp, 'spec.md'))).toBe(true)
      expect(await pathExists(join(fp, 'state.json'))).toBe(true)
      expect(await pathExists(join(fp, 'tasks', '01_setup.md'))).toBe(true)
      expect(await pathExists(join(fp, '_legacy', 'plans'))).toBe(true)

      const merged = await readFile(join(fp, 'tasks', '01_setup.md'), 'utf-8')
      expect(merged).toContain('verdict: pass')
      expect(merged).toContain('Step 1: create file')
      expect(merged).toContain('## Acceptance Criteria')
    })
  })

  describe('validateFeatureName & parseEvaluationVerdict', () => {
    it('validates kebab-case feature names', () => {
      expect(validateFeatureName('my-feature')).toBeNull()
      expect(validateFeatureName('')).not.toBeNull()
      expect(validateFeatureName('_archive')).not.toBeNull()
      expect(validateFeatureName('MyFeature')).not.toBeNull()
    })

    it('prefers YAML frontmatter verdict over body text', () => {
      expect(parseEvaluationVerdict('---\nverdict: fail\n---\n# Did not pass\n')).toBe('fail')
      expect(parseEvaluationVerdict('---\nverdict: pass\n---\nAll checks green.')).toBe('pass')
      expect(parseEvaluationVerdict('# Result\n\n## Overall Verdict: PASS')).toBe('pass')
    })
  })
})
