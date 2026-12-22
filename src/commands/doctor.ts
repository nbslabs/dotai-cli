import type { CommandModule } from 'yargs'
import { join, basename, dirname } from 'path'
import { execFile } from 'child_process'
import { promisify } from 'util'
import { mkdtemp, writeFile, symlink, rm } from 'fs/promises'
import { tmpdir } from 'os'
import { logger } from '../utils/logger'
import { readConfig, findProjectRoot, getGlobalRoot, getSddConfig, getAnnotateConfig } from '../core/config'
import { resolveTool, getGitignoreEntries } from '../core/registry'
import { createSymlink } from '../core/symlink'
import { planLinks, verifyLinkPlan } from '../core/link-planner'
import { scaffoldAiDir, updateGitignore } from '../core/scaffold'
import { pathExists, dirExists, readTextFile } from '../utils/fs'
import { SDD_SKILLS, scaffoldSdd } from '../core/sdd-scaffold'
import { ANNOTATE_CMD_REL, ANNOTATE_SKILL_REL, enableAnnotateInProject } from '../annotate/project'
import { installExtension, isExtensionUpToDate } from '../annotate/extension'
import { detectLegacyPythonInstall, isPortOpen, probeBridge } from '../annotate/process'
import { PROTOCOL, getAnnotateHome, getAnnotatePort } from '../annotate/paths'
import { applyGlobalFlags, type GlobalFlags } from '../utils/command'

const execFileAsync = promisify(execFile)

interface DoctorArgs extends GlobalFlags {
  fix?: boolean
  tool?: string
  env?: boolean
}

interface EnvCheckItem {
  name: string
  status: 'ok' | 'warn' | 'info'
  detail: string
  fix?: string
}

async function runEnvDiagnostics(projectRoot: string): Promise<EnvCheckItem[]> {
  const checks: EnvCheckItem[] = []

  // 1. Node executable & version manager detection (nvm / fnm / volta / asdf)
  const nodePath = process.execPath
  const nodeDir = dirname(nodePath)
  const isVersionManager = /(\.nvm|\.fnm|\.volta|\.asdf|nvm4w|fnm_multishells)/i.test(nodePath)

  checks.push({
    name: 'node',
    status: isVersionManager ? 'warn' : 'ok',
    detail: `Node ${process.version} at ${nodePath}`,
    fix: isVersionManager
      ? `IDE-spawned MCP tools may not load shell profiles. If MCP fails to start, set "env": { "PATH": "${nodeDir}${process.platform === 'win32' ? ';' : ':'}..." } in your MCP config.`
      : undefined,
  })

  // 2. npx resolution
  try {
    const whichCmd = process.platform === 'win32' ? 'where' : 'which'
    const { stdout } = await execFileAsync(whichCmd, ['npx'])
    const first = stdout.trim().split(/\r?\n/)[0]
    checks.push({ name: 'npx', status: 'ok', detail: `Found at ${first}` })
  } catch {
    checks.push({
      name: 'npx',
      status: 'warn',
      detail: 'npx not found on PATH',
      fix: 'Ensure Node.js bin directory is on your system PATH',
    })
  }

  // 3. Windows file symlink capability (Developer Mode check)
  if (process.platform === 'win32') {
    const probeDir = await mkdtemp(join(tmpdir(), 'dotai-env-probe-'))
    try {
      const src = join(probeDir, 'a.txt')
      const dst = join(probeDir, 'b.txt')
      await writeFile(src, 'ok')
      await symlink('a.txt', dst)
      checks.push({
        name: 'windows-symlinks',
        status: 'ok',
        detail: 'Windows file symlinks supported (Developer Mode or elevated privileges active)',
      })
    } catch {
      checks.push({
        name: 'windows-symlinks',
        status: 'info',
        detail: 'Windows file symlinks require Developer Mode; dotai auto-mode uses NTFS hardlinks (zero drift) + junctions',
        fix: 'Optional: enable Windows Settings → System → For developers → Developer Mode for native file symlinks',
      })
    } finally {
      await rm(probeDir, { recursive: true, force: true }).catch(() => {})
    }
  }

  // 4. git core.symlinks
  if (await pathExists(join(projectRoot, '.git'))) {
    try {
      const { stdout } = await execFileAsync('git', ['config', '--get', 'core.symlinks'], {
        cwd: projectRoot,
      })
      const val = stdout.trim().toLowerCase()
      if (val === 'false') {
        checks.push({
          name: 'git-core-symlinks',
          status: 'warn',
          detail: 'git core.symlinks is false (committed symlinks would check out as plain text)',
          fix: 'Keep tool symlinks gitignored (dotai default) or run `git config core.symlinks true`',
        })
      } else {
        checks.push({ name: 'git-core-symlinks', status: 'ok', detail: `git core.symlinks = ${val || 'true'}` })
      }
    } catch {
      checks.push({ name: 'git-core-symlinks', status: 'ok', detail: 'git core.symlinks not overridden (default)' })
    }
  }

  // 5. UI Annotate bridge runtime
  checks.push({
    name: 'ui-annotate',
    status: 'ok',
    detail: `Built-in Node.js bridge (port ${getAnnotatePort()}, no Python required)`,
  })

  return checks
}

interface DiagnosticIssue {
  tool: string
  type: string
  severity: 'critical' | 'warning' | 'info'
  message: string
  fix?: string
  fixable: boolean
  fixed?: boolean
}

export const doctorCommand: CommandModule<{}, DoctorArgs> = {
  command: 'doctor',
  describe: 'Diagnose and optionally auto-fix all problems',
  builder: (yargs) =>
    yargs
      .option('fix', {
        type: 'boolean',
        description: 'Auto-fix all fixable issues',
      })
      .option('tool', {
        type: 'string',
        description: 'Run doctor for one tool only',
      })
      .option('env', {
        type: 'boolean',
        description: 'Run environment diagnostics (Node/nvm PATH, npx, Windows Developer Mode, git core.symlinks)',
      }),

  handler: async (argv) => {
    try {
      const startDir = applyGlobalFlags(argv)
      const projectRoot = argv.global ? getGlobalRoot() : (await findProjectRoot(startDir)) || startDir
      const autoFix = Boolean(argv.fix)
      const issues: DiagnosticIssue[] = []

      if (argv.env) {
        const envChecks = await runEnvDiagnostics(projectRoot)
        if (argv.json) {
          console.log(JSON.stringify({ env: envChecks }, null, 2))
          return
        }
        logger.title('dotai doctor --env')
        logger.newline()
        for (const c of envChecks) {
          if (c.status === 'ok') logger.success(`${c.name.padEnd(18)} ${c.detail}`)
          else if (c.status === 'warn') logger.warn(`${c.name.padEnd(18)} ${c.detail}`)
          else logger.info(`${c.name.padEnd(18)} ${c.detail}`)
          if (c.fix) logger.dim(`    Tip: ${c.fix}`)
        }
        return
      }

      logger.title('dotai doctor')
      logger.newline()

      const config = await readConfig(projectRoot)
      if (!config) {
        issues.push({
          tool: 'global',
          type: 'missing-config',
          severity: 'critical',
          message: '.dotai.json not found',
          fix: 'Run `dotai init` to initialize',
          fixable: false,
        })

        if (argv.json) {
          console.log(JSON.stringify(issues, null, 2))
        } else {
          logger.error('.dotai.json not found. Run `dotai init` to initialize.', 'quick-start')
        }
        process.exit(1)
      }

      const aiDir = config.aiDir || '.ai'
      const aiPath = join(projectRoot, aiDir)
      const mode = config.linkMode || 'auto'

      if (!(await dirExists(aiPath))) {
        const issue: DiagnosticIssue = {
          tool: 'global',
          type: 'missing-ai-dir',
          severity: 'critical',
          message: `${aiDir}/ directory not found`,
          fix: 'Run `dotai init` to recreate',
          fixable: true,
        }
        issues.push(issue)

        if (autoFix) {
          await scaffoldAiDir(projectRoot, {
            projectName: basename(projectRoot),
            projectDescription: '',
            aiDir,
            tools: config.tools,
          })
          issue.fixed = true
          logger.success(`Recreated ${aiDir}/ directory`)
        }
      }

      const toolIds = argv.tool ? [argv.tool] : config.tools

      for (const toolId of toolIds) {
        if (!resolveTool(toolId, config.customTools)) {
          issues.push({
            tool: toolId,
            type: 'stale-config',
            severity: 'warning',
            message: `Tool '${toolId}' in config but not in registry`,
            fixable: false,
          })
        }
      }

      // Deduplicated parallel verification across all targets
      const validToolIds = toolIds.filter((id) => Boolean(resolveTool(id, config.customTools)))
      const plan = planLinks(projectRoot, config, validToolIds)
      const verified = await verifyLinkPlan(plan, { mode })

      const toolHealthyMap = new Map<string, boolean>(validToolIds.map((id) => [id, true]))

      for (const { link, status, sourceExists } of verified) {
        const primaryOwner = link.owners.join(',')

        if (link.required && !sourceExists) {
          const issue: DiagnosticIssue = {
            tool: primaryOwner,
            type: 'missing-source',
            severity: 'warning',
            message: `${link.relSource} does not exist`,
            fix: 'Create from template',
            fixable: true,
          }
          issues.push(issue)
          for (const o of link.owners) toolHealthyMap.set(o, false)

          if (autoFix) {
            await scaffoldAiDir(projectRoot, {
              projectName: basename(projectRoot),
              projectDescription: '',
              aiDir,
              tools: link.owners,
            })
            issue.fixed = true
            logger.success(`Created ${link.relSource} from template`)
          }
          continue
        }

        if (!sourceExists) continue

        switch (status.status) {
          case 'valid':
            break
          case 'broken': {
            const issue: DiagnosticIssue = {
              tool: primaryOwner,
              type: 'broken-symlink',
              severity: 'warning',
              message: `${link.relTarget} → ${link.relSource} (target missing)`,
              fix: 'Re-create link',
              fixable: true,
            }
            issues.push(issue)
            for (const o of link.owners) toolHealthyMap.set(o, false)

            if (autoFix) {
              const res = await createSymlink(link.source, link.target, { force: true, mode })
              if (res.status === 'created' || res.status === 'backed-up-and-created') {
                issue.fixed = true
                logger.success(`Fixed ${link.relTarget}`)
              }
            }
            break
          }
          case 'wrong-target': {
            const issue: DiagnosticIssue = {
              tool: primaryOwner,
              type: 'wrong-symlink-target',
              severity: 'warning',
              message: `${link.relTarget} points to ${status.actualTarget} instead of ${link.relSource}`,
              fix: 'Re-create link with correct target',
              fixable: true,
            }
            issues.push(issue)
            for (const o of link.owners) toolHealthyMap.set(o, false)

            if (autoFix) {
              const res = await createSymlink(link.source, link.target, { force: true, mode })
              if (res.status === 'created' || res.status === 'backed-up-and-created') {
                issue.fixed = true
                logger.success(`Fixed ${link.relTarget}`)
              }
            }
            break
          }
          case 'stale-copy': {
            const issue: DiagnosticIssue = {
              tool: primaryOwner,
              type: 'stale-copy',
              severity: 'warning',
              message: `${link.relTarget} copy is out of sync with ${link.relSource}`,
              fix: 'Refresh copied file',
              fixable: true,
            }
            issues.push(issue)
            for (const o of link.owners) toolHealthyMap.set(o, false)

            if (autoFix) {
              const res = await createSymlink(link.source, link.target, { force: true, backup: false, mode })
              if (res.status === 'created' || res.status === 'already-linked') {
                issue.fixed = true
                logger.success(`Refreshed copy ${link.relTarget}`)
              }
            }
            break
          }
          case 'not-symlink': {
            const issue: DiagnosticIssue = {
              tool: primaryOwner,
              type: 'real-file-blocking',
              severity: 'warning',
              message: `${link.relTarget} is a real file/directory, not a link`,
              fix: 'Back up and replace with link',
              fixable: true,
            }
            issues.push(issue)
            for (const o of link.owners) toolHealthyMap.set(o, false)

            if (autoFix) {
              const res = await createSymlink(link.source, link.target, { force: true, backup: true, mode })
              if (res.status === 'backed-up-and-created' || res.status === 'created') {
                issue.fixed = true
                logger.success(`Backed up and linked ${link.relTarget}`)
              }
            }
            break
          }
          case 'missing': {
            const issue: DiagnosticIssue = {
              tool: primaryOwner,
              type: 'missing-symlink',
              severity: 'warning',
              message: `${link.relTarget} link not created`,
              fix: 'Create link',
              fixable: true,
            }
            issues.push(issue)
            for (const o of link.owners) toolHealthyMap.set(o, false)

            if (autoFix) {
              const res = await createSymlink(link.source, link.target, { mode })
              if (res.status === 'created' || res.status === 'already-linked') {
                issue.fixed = true
                logger.success(`Created ${link.relTarget}`)
              }
            }
            break
          }
        }
      }

      if (!autoFix && !argv.json) {
        for (const toolId of validToolIds) {
          if (toolHealthyMap.get(toolId)) {
            logger.success(`${toolId.padEnd(12)} All links healthy`)
          } else {
            const toolIssues = issues.filter((i) => i.tool.split(',').includes(toolId))
            logger.error(`${toolId.padEnd(12)} ${toolIssues.length} issue(s) found:`)
            for (const issue of toolIssues) {
              logger.plain(`    [${issue.type}] ${issue.message}`)
              if (issue.fix) logger.dim(`      Fix: ${issue.fix}`)
            }
          }
        }
      }

      // Check .gitignore (only if gitignore management is enabled)
      const gitignorePath = join(projectRoot, '.gitignore')
      if (config.gitignore !== false && (await pathExists(gitignorePath))) {
        const content = await readTextFile(gitignorePath)
        const lines = new Set(content.split('\n').map((l) => l.trim()))
        const expected = getGitignoreEntries(config.tools, config.customTools)
        const missing = expected.filter((e) => !lines.has(e))

        if (missing.length > 0) {
          const issue: DiagnosticIssue = {
            tool: 'global',
            type: 'gitignore-missing',
            severity: 'info',
            message: `${missing.length} entries missing from .gitignore: ${missing.join(', ')}`,
            fix: 'Add entries to .gitignore',
            fixable: true,
          }
          issues.push(issue)

          if (autoFix) {
            await updateGitignore(projectRoot, missing)
            issue.fixed = true
            logger.success(`Updated .gitignore (+${missing.length} entries)`)
          }
        }
      }

      // Check SDD Toolkit health
      const sddConfig = getSddConfig(config)
      const sddPath = join(aiPath, 'sdd')
      const sddDirExists = await pathExists(sddPath)

      if (sddConfig.enabled || sddDirExists) {
        let missingSkills = 0
        for (const skill of SDD_SKILLS) {
          const skillPath = join(aiPath, 'skills', skill.dirName, 'SKILL.md')
          if (!(await pathExists(skillPath))) {
            missingSkills++
            issues.push({
              tool: 'sdd',
              type: 'missing-skill',
              severity: 'warning',
              message: `SDD skill missing: skills/${skill.dirName}/SKILL.md`,
              fix: 'Restore missing skill file',
              fixable: true,
            })
          }
        }

        if (autoFix && missingSkills > 0) {
          // Restore ONLY missing skill files without overwriting customized skills
          await scaffoldSdd(projectRoot, aiDir, { onlySkills: true, force: false })
          for (const i of issues) {
            if (i.type === 'missing-skill') i.fixed = true
          }
          logger.success(`Restored ${missingSkills} missing SDD skill file(s)`)
        } else if (!autoFix && !argv.json) {
          if (missingSkills === 0 && sddDirExists) {
            logger.success('sdd'.padEnd(12) + ' All skill files present')
          } else if (missingSkills > 0) {
            logger.error('sdd'.padEnd(12) + ` ${missingSkills} skill file(s) missing`)
          }
        }

        const aiMdPath = join(aiPath, 'AI.md')
        if (await pathExists(aiMdPath)) {
          const aiMdContent = await readTextFile(aiMdPath)
          if (!aiMdContent.includes('## SDD Toolkit')) {
            issues.push({
              tool: 'sdd',
              type: 'ai-md-missing-sdd',
              severity: 'warning',
              message: 'AI.md is missing the SDD Toolkit instruction block',
              fix: 'Run `dotai sdd init --force` to add it',
              fixable: false,
            })
          }
        }

        if (sddConfig.enabled && !sddDirExists) {
          issues.push({
            tool: 'sdd',
            type: 'sdd-config-dir-mismatch',
            severity: 'warning',
            message: `SDD is enabled in config but ${aiDir}/sdd/ directory is missing`,
            fix: 'Run `dotai sdd init` to recreate',
            fixable: false,
          })
        }
      }

      // Check UI Annotate health (when enabled)
      const annotateCfg = getAnnotateConfig(config)
      if (annotateCfg.enabled) {
        const home = getAnnotateHome()
        const port = getAnnotatePort()
        const hasSkill = await pathExists(join(aiPath, ANNOTATE_SKILL_REL))
        const hasCmd = await pathExists(join(aiPath, ANNOTATE_CMD_REL))
        let annotateOk = true

        if (!hasSkill || !hasCmd) {
          annotateOk = false
          const issue: DiagnosticIssue = {
            tool: 'annotate',
            type: 'annotate-missing-files',
            severity: 'warning',
            message: 'UI Annotate skill or /ui-annotate command file is missing',
            fix: 'Restore via `dotai annotate --force`',
            fixable: true,
          }
          issues.push(issue)
          if (autoFix) {
            await enableAnnotateInProject(projectRoot, config)
            issue.fixed = true
            logger.success('Restored UI Annotate skill & command')
          }
        }

        const extUpToDate = await isExtensionUpToDate(home)
        if (!extUpToDate) {
          annotateOk = false
          const issue: DiagnosticIssue = {
            tool: 'annotate',
            type: 'annotate-extension-outdated',
            severity: 'info',
            message: `Chrome extension copy in ${join(home, 'extension')} is missing or outdated`,
            fix: 'Copy latest bundled extension',
            fixable: true,
          }
          issues.push(issue)
          if (autoFix) {
            await installExtension(home)
            issue.fixed = true
            logger.success(`Updated Chrome extension in ${join(home, 'extension')}`)
          }
        }

        const [portHeld, probed, legacy] = await Promise.all([
          isPortOpen(port),
          probeBridge(port),
          detectLegacyPythonInstall(home, port),
        ])

        if (portHeld && (!probed || probed.protocol !== PROTOCOL)) {
          annotateOk = false
          issues.push({
            tool: 'annotate',
            type: 'annotate-port-conflict',
            severity: 'warning',
            message: `Port ${port} is held by another program or incompatible bridge`,
            fix: `Stop the process holding port ${port} or set UI_ANNOTATE_PORT`,
            fixable: false,
          })
        }

        if (legacy.runningPythonBridge || legacy.globalSkillLinks.length > 0 || legacy.launchers.length > 0) {
          annotateOk = false
          issues.push({
            tool: 'annotate',
            type: 'annotate-legacy-python',
            severity: 'info',
            message: 'Standalone Python ui-annotate install detected alongside dotai',
            fix: 'Run `install.sh --uninstall` (or `install.ps1 -Uninstall`) in your old ui-annotate checkout',
            fixable: false,
          })
        }

        if (!autoFix && !argv.json) {
          if (annotateOk) {
            logger.success('annotate'.padEnd(12) + ' Healthy')
          } else {
            const annIssues = issues.filter((i) => i.tool === 'annotate')
            logger.warn('annotate'.padEnd(12) + ` ${annIssues.length} notice(s):`)
            for (const i of annIssues) {
              logger.plain(`    [${i.type}] ${i.message}`)
              if (i.fix) logger.dim(`      Fix: ${i.fix}`)
            }
          }
        }
      }

      const unresolved = issues.filter((i) => !i.fixed)

      if (argv.json) {
        console.log(JSON.stringify(issues, null, 2))
        if (unresolved.length > 0) process.exit(1)
        return
      }

      logger.newline()

      if (issues.length === 0) {
        logger.success('All checks passed! No issues found.')
      } else if (autoFix) {
        const fixedCount = issues.filter((i) => i.fixed).length
        logger.success(`Fixed ${fixedCount} issue(s).`)
        if (unresolved.length > 0) {
          logger.warn(`${unresolved.length} issue(s) still require manual attention.`)
          process.exit(1)
        }
      } else {
        logger.plain(
          `${issues.length} issue(s) found. Run \`dotai doctor --fix\` to resolve automatically.`
        )
        process.exit(1)
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err)
      logger.error(`Doctor failed: ${message}`)
      process.exit(1)
    }
  },
}
