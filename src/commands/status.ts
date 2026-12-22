import type { CommandModule } from 'yargs'
import { join } from 'path'
import { readdir } from 'fs/promises'
import pc from 'picocolors'
import { logger } from '../utils/logger'
import { readConfig, getSddConfig, getAnnotateConfig, type DotAiConfig } from '../core/config'
import { resolveTool } from '../core/registry'
import { planLinks, verifyLinkPlan } from '../core/link-planner'
import { pathExists, normalizeRelPath } from '../utils/fs'
import { listFeatures } from '../core/sdd-scaffold'
import { probeBridge } from '../annotate/process'
import { PROTOCOL, getAnnotatePort } from '../annotate/paths'
import { withProject, type GlobalFlags } from '../utils/command'

interface StatusArgs extends GlobalFlags {
  tool?: string
  recursive?: boolean
}

interface ToolStatusInfo {
  id: string
  name: string
  status: 'linked' | 'broken' | 'partial' | 'skip'
  links: { target: string; source: string; status: string; strategy?: string; message?: string }[]
}

async function computeProjectStatus(
  projectRoot: string,
  config: DotAiConfig,
  onlyTool?: string
): Promise<{ results: ToolStatusInfo[]; brokenCount: number }> {
  const mode = config.linkMode || 'auto'
  const toolIds = onlyTool ? [onlyTool] : config.tools
  const plan = planLinks(projectRoot, config, toolIds)
  const verified = await verifyLinkPlan(plan, { mode })
  const verifiedByTarget = new Map(verified.map((v) => [v.link.relTarget, v]))
  const isGlobal = Boolean(config.global)

  const results: ToolStatusInfo[] = []

  for (const toolId of toolIds) {
    const tool = resolveTool(toolId, config.customTools)
    if (!tool) {
      results.push({ id: toolId, name: toolId, status: 'skip', links: [] })
      continue
    }

    const linkState = config.links[toolId]
    if (!linkState || (!linkState.linked && !onlyTool)) {
      results.push({
        id: tool.id,
        name: tool.name,
        status: 'skip',
        links: [{ target: '', source: '', status: 'not linked' }],
      })
      continue
    }

    const toolLinks = isGlobal && tool.globalLinks ? tool.globalLinks : tool.links
    const linkResults: ToolStatusInfo['links'] = []
    let hasValid = false
    let hasBroken = false

    for (const link of toolLinks) {
      const check = verifiedByTarget.get(link.target)
      if (!check) continue

      switch (check.status.status) {
        case 'valid':
          linkResults.push({
            target: link.target,
            source: check.link.relSource,
            status: '✓',
            strategy: check.status.strategy,
          })
          hasValid = true
          break
        case 'broken':
          linkResults.push({
            target: link.target,
            source: check.link.relSource,
            status: '✗ broken',
            message: check.status.message,
          })
          hasBroken = true
          break
        case 'wrong-target':
          linkResults.push({
            target: link.target,
            source: check.link.relSource,
            status: '✗ wrong target',
            message: check.status.message,
          })
          hasBroken = true
          break
        case 'stale-copy':
          linkResults.push({
            target: link.target,
            source: check.link.relSource,
            status: '~ stale copy',
            strategy: 'copy',
            message: check.status.message,
          })
          hasBroken = true
          break
        case 'not-symlink':
          linkResults.push({
            target: link.target,
            source: check.link.relSource,
            status: '~ real file',
            message: 'Not a link',
          })
          hasBroken = true
          break
        case 'missing':
          if (check.sourceExists) {
            linkResults.push({
              target: link.target,
              source: check.link.relSource,
              status: '✗ missing',
              message: 'Link not created',
            })
            hasBroken = true
          }
          break
      }
    }

    let toolStatus: ToolStatusInfo['status']
    if (hasBroken && hasValid) toolStatus = 'partial'
    else if (hasBroken) toolStatus = 'broken'
    else if (hasValid) toolStatus = 'linked'
    else toolStatus = 'skip'

    results.push({ id: tool.id, name: tool.name, status: toolStatus, links: linkResults })
  }

  const brokenCount = results.filter((r) => r.status === 'broken' || r.status === 'partial').length
  return { results, brokenCount }
}

async function discoverMonorepoPackages(projectRoot: string, config: DotAiConfig): Promise<string[]> {
  const pkgPaths = new Set<string>(config.packages || [])

  // Also scan common workspace directories up to depth 2
  const workspaceDirs = ['apps', 'packages', 'services', 'libs']
  for (const ws of workspaceDirs) {
    const wsPath = join(projectRoot, ws)
    if (!(await pathExists(wsPath))) continue
    try {
      const entries = await readdir(wsPath, { withFileTypes: true })
      for (const entry of entries) {
        if (!entry.isDirectory()) continue
        const candidate = join(wsPath, entry.name)
        if (await pathExists(join(candidate, '.dotai.json'))) {
          pkgPaths.add(normalizeRelPath(projectRoot, candidate))
        }
      }
    } catch {
      // Ignore unreadable dirs
    }
  }

  return Array.from(pkgPaths).sort()
}

export const statusCommand: CommandModule<{}, StatusArgs> = {
  command: 'status',
  describe: 'Show the current state of all links (supports --recursive for monorepos)',
  builder: (yargs) =>
    yargs
      .option('tool', {
        type: 'string',
        description: 'Show status for one tool only',
      })
      .option('recursive', {
        alias: 'r',
        type: 'boolean',
        description: 'Include all nested monorepo packages with .dotai.json',
      }),

  handler: withProject<StatusArgs>('Status', async ({ projectRoot, config, aiPath }, argv) => {
    const rootStatus = await computeProjectStatus(projectRoot, config, argv.tool)

    if (argv.recursive) {
      const pkgRelPaths = await discoverMonorepoPackages(projectRoot, config)
      const packages: { package: string; tools: ToolStatusInfo[]; brokenCount: number }[] = [
        { package: '.', tools: rootStatus.results, brokenCount: rootStatus.brokenCount },
      ]

      for (const rel of pkgRelPaths) {
        const pkgRoot = join(projectRoot, rel)
        const pkgCfg = await readConfig(pkgRoot)
        if (!pkgCfg) continue
        const st = await computeProjectStatus(pkgRoot, pkgCfg, argv.tool)
        packages.push({ package: rel, tools: st.results, brokenCount: st.brokenCount })
      }

      const totalBroken = packages.reduce((sum, p) => sum + p.brokenCount, 0)

      if (argv.json) {
        console.log(JSON.stringify(packages, null, 2))
        if (totalBroken > 0) process.exit(1)
        return
      }

      logger.title('dotai status --recursive')
      logger.newline()

      for (const pkg of packages) {
        const pkgIcon = pkg.brokenCount === 0 ? pc.green('✓') : pc.red('✗')
        const linked = pkg.tools.filter((t) => t.status === 'linked').length
        logger.plain(
          `${pkgIcon} ${pc.bold(pkg.package.padEnd(24))} ${linked}/${pkg.tools.length} tool(s) healthy`
        )
        for (const t of pkg.tools) {
          if (t.status !== 'linked') {
            logger.dim(`    ${t.name}: ${t.status}`)
          }
        }
      }

      logger.newline()
      logger.dim(`${packages.length} package(s) checked`)
      if (totalBroken > 0) process.exit(1)
      return
    }

    const { results, brokenCount } = rootStatus

    if (argv.json) {
      console.log(JSON.stringify(results, null, 2))
      if (brokenCount > 0) process.exit(1)
      return
    }

    logger.title(config.global ? 'dotai status (global)' : 'dotai status')
    logger.newline()

    let linkedCount = 0
    let skippedCount = 0

    for (const tool of results) {
      const statusIcon =
        tool.status === 'linked'
          ? pc.green('✓ linked')
          : tool.status === 'broken'
            ? pc.red('✗ broken')
            : tool.status === 'partial'
              ? pc.yellow('~ partial')
              : pc.gray('— skip')

      logger.plain(`${pc.bold(tool.name.padEnd(18))} ${statusIcon}`)

      for (const link of tool.links) {
        if (link.target) {
          const badge =
            link.strategy && link.strategy !== 'symlink' && link.strategy !== 'junction'
              ? ` (${link.strategy})`
              : ''
          const arrow = `${link.target.padEnd(40)} → ${link.source}${badge}`
          if (link.status === '✓') {
            logger.dim(`  ${arrow}`)
          } else {
            logger.plain(`  ${pc.yellow(link.status)} ${arrow}`)
            if (link.message) {
              logger.dim(`    ↳ ${link.message}`)
            }
          }
        } else {
          logger.dim(`  ${link.status}`)
        }
      }

      if (tool.status === 'linked') linkedCount++
      else if (tool.status === 'skip') skippedCount++

      logger.newline()
    }

    logger.dim(`${linkedCount} linked  ${brokenCount} broken  ${skippedCount} skipped`)

    if (brokenCount > 0) {
      logger.newline()
      logger.dim('Run `dotai doctor --fix` or `dotai sync` to repair broken links.')
    }

    if (config.packages && config.packages.length > 0) {
      logger.newline()
      logger.dim(`Monorepo packages (${config.packages.length}): ${config.packages.join(', ')} — run \`dotai status --recursive\``)
    }

    // SDD Toolkit status
    logger.newline()
    const sddConfig = getSddConfig(config)
    const sddPath = join(aiPath, 'sdd')

    if (sddConfig.enabled && (await pathExists(sddPath))) {
      const features = await listFeatures(sddPath)
      logger.plain(`${pc.bold('SDD Toolkit'.padEnd(18))} ${pc.green('✓ initialized')}`)
      logger.dim(`  ${features.length} feature(s)`)
    } else if (await pathExists(sddPath)) {
      logger.plain(`${pc.bold('SDD Toolkit'.padEnd(18))} ${pc.yellow('~ directory exists (not in config)')}`)
    } else {
      logger.plain(`${pc.bold('SDD Toolkit'.padEnd(18))} ${pc.gray('— not initialized')}`)
      logger.dim('  Run `dotai sdd init` to set up Spec-Driven Development')
    }

    // UI Annotate status
    const annotateConfig = getAnnotateConfig(config)
    if (annotateConfig.enabled) {
      const port = getAnnotatePort()
      const probed = await probeBridge(port)
      if (probed && probed.protocol === PROTOCOL) {
        const names = (probed.listening || []).map((s) => s.name)
        logger.plain(`${pc.bold('UI Annotate'.padEnd(18))} ${pc.green('✓ bridge running')}`)
        logger.dim(
          `  sessions: ${names.length > 0 ? names.join(', ') : 'none'}  queued: ${probed.queued}  working: ${probed.working.length}`
        )
      } else {
        logger.plain(`${pc.bold('UI Annotate'.padEnd(18))} ${pc.cyan('○ enabled (bridge idle)')}`)
        logger.dim('  Run `/ui-annotate` in your agent to connect Chrome')
      }
    }

    if (brokenCount > 0) {
      process.exit(1)
    }
  }),
}
