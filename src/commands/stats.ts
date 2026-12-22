import type { CommandModule } from 'yargs'
import { join } from 'path'
import { readdir } from 'fs/promises'
import pc from 'picocolors'
import { logger } from '../utils/logger'
import { pathExists, readTextFile } from '../utils/fs'
import { withProject, type GlobalFlags } from '../utils/command'

interface StatsArgs extends GlobalFlags {
  budget?: number
}

interface ContextFileStat {
  file: string
  category: 'instructions' | 'always-rule' | 'on-demand-rule'
  chars: number
  lines: number
  estimatedTokens: number
}

function estimateTokens(text: string): number {
  // ~4 chars per token is a standard rough rule-of-thumb for English/code markdown
  return Math.ceil(text.length / 4)
}

export const statsCommand: CommandModule<{}, StatsArgs> = {
  command: 'stats',
  describe: 'Show estimated context token footprint for always-loaded AI files',
  builder: (yargs) =>
    yargs.option('budget', {
      type: 'number',
      default: 4000,
      description: 'Warn if always-loaded estimated tokens exceed this threshold',
    }),

  handler: withProject<StatsArgs>('Stats', async ({ aiDir, aiPath }, argv) => {
    const budget = Number(argv.budget) || 4000
    const files: ContextFileStat[] = []

    const aiMdPath = join(aiPath, 'AI.md')
    if (await pathExists(aiMdPath)) {
      const content = await readTextFile(aiMdPath)
      files.push({
        file: `${aiDir}/AI.md`,
        category: 'instructions',
        chars: content.length,
        lines: content.split('\n').length,
        estimatedTokens: estimateTokens(content),
      })
    }

    const rulesDir = join(aiPath, 'rules')
    if (await pathExists(rulesDir)) {
      const entries = (await readdir(rulesDir)).filter((e) => e.endsWith('.md')).sort()
      for (const entry of entries) {
        const content = await readTextFile(join(rulesDir, entry))
        const isAlways = /alwaysApply:\s*true/i.test(content)
        files.push({
          file: `${aiDir}/rules/${entry}`,
          category: isAlways ? 'always-rule' : 'on-demand-rule',
          chars: content.length,
          lines: content.split('\n').length,
          estimatedTokens: estimateTokens(content),
        })
      }
    }

    const alwaysLoaded = files.filter((f) => f.category !== 'on-demand-rule')
    const onDemand = files.filter((f) => f.category === 'on-demand-rule')
    const alwaysTokens = alwaysLoaded.reduce((sum, f) => sum + f.estimatedTokens, 0)
    const onDemandTokens = onDemand.reduce((sum, f) => sum + f.estimatedTokens, 0)
    const overBudget = alwaysTokens > budget

    if (argv.json) {
      console.log(
        JSON.stringify(
          {
            alwaysLoadedTokens: alwaysTokens,
            onDemandTokens,
            budget,
            overBudget,
            files,
          },
          null,
          2
        )
      )
      return
    }

    logger.title('dotai context stats')
    logger.newline()

    logger.plain(pc.bold('Always loaded (every session):'))
    for (const f of alwaysLoaded) {
      logger.plain(
        `  ${f.file.padEnd(36)} ${String(f.estimatedTokens).padStart(6)} tokens  ${pc.dim(`(${f.lines} lines, ${f.chars} chars)`)}`
      )
    }

    if (onDemand.length > 0) {
      logger.newline()
      logger.plain(pc.bold('On-demand rules (loaded when relevant):'))
      for (const f of onDemand) {
        logger.dim(
          `  ${f.file.padEnd(36)} ${String(f.estimatedTokens).padStart(6)} tokens  (${f.lines} lines)`
        )
      }
    }

    logger.newline()
    const totalColor = overBudget ? pc.yellow : pc.green
    logger.plain(
      `Always-loaded total: ${totalColor(`~${alwaysTokens} tokens`)} ${pc.dim(`(budget: ${budget})`)}`
    )

    if (overBudget) {
      logger.warn(
        `Always-loaded context exceeds ${budget} tokens. Consider moving specialized rules to \`alwaysApply: false\` or skills.`
      )
    }
  }),
}
