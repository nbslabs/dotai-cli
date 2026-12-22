import type { CommandModule } from 'yargs'
import { join } from 'path'
import { readdir } from 'fs/promises'
import pc from 'picocolors'
import { logger } from '../utils/logger'
import { planLinks, verifyLinkPlan } from '../core/link-planner'
import { compileProject } from '../core/compiler'
import { listFeatures } from '../core/sdd-scaffold'
import { validateSddFeature } from '../core/sdd-state'
import { getDenyList } from '../annotate/store'
import { getAnnotateHome } from '../annotate/paths'
import { pathExists, readTextFile } from '../utils/fs'
import { withProject, type GlobalFlags } from '../utils/command'

interface CheckArgs extends GlobalFlags {
  budget?: number
  'build-check'?: boolean
}

interface CheckFailure {
  category: 'links' | 'build' | 'json' | 'secrets' | 'budget' | 'sdd' | 'annotate'
  message: string
  fix?: string
}

const SECRET_PREFIXES = ['sk-', 'ghp_', 'gho_', 'github_pat_', 'glpat-', 'xoxb-', 'xoxp-', 'AKIA', 'AIza']
const SECRET_KEY_RE = /(TOKEN|SECRET|API_KEY|PASSWORD|PRIVATE_KEY|ACCESS_KEY)/i

function isSuspiciousSecret(key: string, value: string): boolean {
  if (!value || value.startsWith('${') || value.startsWith('$')) return false
  if (SECRET_PREFIXES.some((p) => value.startsWith(p))) return true
  if (SECRET_KEY_RE.test(key) && value.length >= 12) return true
  return false
}

export const checkCommand: CommandModule<{}, CheckArgs> = {
  command: 'check',
  describe: 'CI & pre-commit drift check (links, compiled files, JSON, secrets, token budget)',
  builder: (yargs) =>
    yargs
      .option('budget', {
        type: 'number',
        default: 4000,
        description: 'Maximum always-loaded context token budget (0 to disable)',
      })
      .option('build-check', {
        type: 'boolean',
        default: true,
        description: 'Verify compiled command/rule outputs are up to date (use --no-build-check to skip)',
      }),

  handler: withProject<CheckArgs>('Check', async ({ projectRoot, config, aiDir, aiPath }, argv) => {
    const budget = argv.budget ?? 4000
    const runBuildCheck = argv['build-check'] !== false
    const failures: CheckFailure[] = []

    // 1. Link integrity
    const plan = planLinks(projectRoot, config)
    const verified = await verifyLinkPlan(plan, { mode: config.linkMode || 'auto' })
    for (const { link, status, sourceExists } of verified) {
      if (!link.required && !sourceExists) continue
      if (status.status !== 'valid') {
        failures.push({
          category: 'links',
          message: `${link.relTarget} → ${link.relSource} (${status.status}${status.message ? `: ${status.message}` : ''})`,
          fix: 'Run `dotai sync` or `dotai doctor --fix`',
        })
      }
    }

    // 2. Compiled outputs drift
    if (runBuildCheck) {
      const compiled = await compileProject(aiPath, config.tools, { check: true })
      for (const entry of compiled.entries) {
        if (entry.status === 'stale') {
          failures.push({
            category: 'build',
            message: `${aiDir}/${entry.target} is missing or stale (source: ${entry.source})`,
            fix: 'Run `dotai build`',
          })
        }
      }
    }

    // 3. Settings JSON validity & 4. Literal secret scan
    const settingsDir = join(aiPath, 'settings')
    if (await pathExists(settingsDir)) {
      const entries = (await readdir(settingsDir)).filter((e) => e.endsWith('.json'))
      for (const file of entries) {
        const rel = `${aiDir}/settings/${file}`
        const raw = await readTextFile(join(settingsDir, file))
        let parsed: Record<string, unknown>
        try {
          parsed = JSON.parse(raw) as Record<string, unknown>
        } catch (err) {
          failures.push({
            category: 'json',
            message: `${rel} is invalid JSON: ${err instanceof Error ? err.message : String(err)}`,
            fix: `Fix JSON syntax in ${rel}`,
          })
          continue
        }

        for (const rootKey of ['mcpServers', 'servers']) {
          const servers = parsed[rootKey]
          if (!servers || typeof servers !== 'object') continue
          for (const [serverName, cfg] of Object.entries(servers as Record<string, { env?: Record<string, string> }>)) {
            if (!cfg?.env || typeof cfg.env !== 'object') continue
            for (const [envKey, envVal] of Object.entries(cfg.env)) {
              if (typeof envVal === 'string' && isSuspiciousSecret(envKey, envVal)) {
                failures.push({
                  category: 'secrets',
                  message: `Possible literal secret in ${rel} (${serverName}.env.${envKey})`,
                  fix: `Replace with "\${${envKey}}" placeholder`,
                })
              }
            }
          }
        }
      }
    }

    // 5. Always-loaded token budget
    let alwaysTokens = 0
    const aiMdPath = join(aiPath, 'AI.md')
    if (await pathExists(aiMdPath)) {
      alwaysTokens += Math.ceil((await readTextFile(aiMdPath)).length / 4)
    }
    const rulesDir = join(aiPath, 'rules')
    if (await pathExists(rulesDir)) {
      const ruleFiles = (await readdir(rulesDir)).filter((f) => f.endsWith('.md'))
      for (const rf of ruleFiles) {
        const content = await readTextFile(join(rulesDir, rf))
        if (/alwaysApply:\s*true/i.test(content)) {
          alwaysTokens += Math.ceil(content.length / 4)
        }
      }
    }
    if (budget > 0 && alwaysTokens > budget) {
      failures.push({
        category: 'budget',
        message: `Always-loaded context (~${alwaysTokens} tokens) exceeds budget (${budget})`,
        fix: 'Trim AI.md or move rules to alwaysApply: false (run `dotai stats`)',
      })
    }

    // 6. SDD feature validation (when SDD is enabled)
    if (config.sdd?.enabled) {
      const sddPath = join(aiPath, 'sdd')
      const features = await listFeatures(sddPath)
      for (const name of features) {
        const validation = await validateSddFeature(join(sddPath, name), name)
        for (const issue of validation.issues) {
          if (issue.severity === 'error') {
            failures.push({
              category: 'sdd',
              message: `SDD '${name}': [${issue.code}] ${issue.message}`,
              fix: `Run \`dotai sdd validate ${name}\``,
            })
          }
        }
      }
    }

    // 7. UI Annotate rebuild config validation (when enabled)
    let annotateDenyEmpty = false
    if (config.annotate?.enabled) {
      const rebuild = config.annotate.rebuild
      if (rebuild !== undefined) {
        if (!Array.isArray(rebuild)) {
          failures.push({
            category: 'annotate',
            message: '.dotai.json annotate.rebuild must be an array of commands',
            fix: 'Set annotate.rebuild to an array of strings or { run, name?, cwd? } objects',
          })
        } else {
          rebuild.forEach((step, idx) => {
            const okStep =
              typeof step === 'string'
                ? step.trim().length > 0
                : Boolean(step && typeof step === 'object' && typeof step.run === 'string' && step.run.trim())
            if (!okStep) {
              failures.push({
                category: 'annotate',
                message: `.dotai.json annotate.rebuild[${idx}] is not a valid command`,
                fix: 'Use a non-empty string or { "run": "..." } object',
              })
            }
          })
        }
      }
      const deny = await getDenyList(getAnnotateHome())
      annotateDenyEmpty = deny.length === 0
    }

    const ok = failures.length === 0

    if (argv.json) {
      console.log(JSON.stringify({ ok, alwaysLoadedTokens: alwaysTokens, budget, failures }, null, 2))
      if (!ok) process.exit(1)
      return
    }

    logger.title('dotai check')
    logger.newline()

    if (ok) {
      logger.success('Links:   all valid')
      if (runBuildCheck) logger.success('Build:   all compiled files up to date')
      logger.success('Config:  valid JSON, no leaked secrets')
      if (budget > 0) logger.success(`Context: ~${alwaysTokens} / ${budget} tokens`)
      if (annotateDenyEmpty) {
        logger.dim('Tip: UI Annotate deny list is empty — add production hosts to ~/.ui-annotate/config.json')
      }
      logger.newline()
      logger.success('All checks passed!')
      return
    }

    for (const f of failures) {
      logger.error(`[${f.category}] ${f.message}`)
      if (f.fix) logger.dim(`    Fix: ${f.fix}`)
    }
    logger.newline()
    logger.error(`${failures.length} check(s) failed.`)
    process.exit(1)
  }),
}
