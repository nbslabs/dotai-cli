import type { CommandModule } from 'yargs'
import { join } from 'path'
import { homedir } from 'os'
import { rm } from 'fs/promises'
import pc from 'picocolors'
import { logger } from '../utils/logger'
import { readConfig, findProjectRoot, getGlobalRoot } from '../core/config'
import { parseStandaloneToolsFlag } from '../core/standalone'
import { applyGlobalFlags, type GlobalFlags } from '../utils/command'
import {
  PROTOCOL,
  defaultSessionName,
  getAnnotateHome,
  getAnnotatePort,
} from '../annotate/paths'
import {
  getDenyList,
  isSessionFresh,
  listActiveSessions,
  listBatches,
  readBatchState,
  readJsonSafe,
  removeSafe,
  setBatchState,
  type SessionRecord,
} from '../annotate/store'
import {
  detectLegacyPythonInstall,
  ensureBridge,
  isProcessAlive,
  probeBridge,
  stopBridge,
  terminatePid,
} from '../annotate/process'
import { serveBridge } from '../annotate/server'
import { runListen } from '../annotate/listen'
import { runRebuild } from '../annotate/rebuild'
import { installExtension, isExtensionUpToDate } from '../annotate/extension'
import {
  disableAnnotateInProject,
  disableAnnotateStandalone,
  enableAnnotateInProject,
  enableAnnotateStandalone,
  isAnnotateEnabledInProject,
  isAnnotateEnabledStandalone,
} from '../annotate/project'

interface AnnotateArgs extends GlobalFlags {
  off?: boolean
  force?: boolean
  tools?: string
}

async function readUtf8Stdin(): Promise<string> {
  const chunks: Buffer[] = []
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)))
  }
  return Buffer.concat(chunks).toString('utf-8').replace(/^\uFEFF/, '')
}

function isStdinMarker(parts: string[], rest: (string | number)[]): boolean {
  if (parts.length === 1 && parts[0] === '-') return true
  if (parts.length === 0 && (rest.includes('-') || process.argv.slice(2).includes('-'))) {
    return true
  }
  return false
}

function printChromeSteps(extDir: string): void {
  logger.newline()
  logger.info('Load the Chrome extension (once per machine, or reload after updates):')
  logger.plain('  1. Open chrome://extensions and turn on Developer mode (top right).')
  logger.plain(`  2. Click "Load unpacked" and choose: ${pc.cyan(extDir)}`)
  logger.plain('  3. Pin "UI Annotate" from Chrome\'s puzzle-piece menu.')
}

async function handleDeveloperAnnotate(argv: AnnotateArgs): Promise<void> {
  const startDir = applyGlobalFlags(argv)
  const isGlobal = Boolean(argv.global)
  const projectRoot = isGlobal
    ? getGlobalRoot()
    : (await findProjectRoot(startDir)) || startDir
  const config = await readConfig(projectRoot)
  const standaloneBase = isGlobal ? homedir() : startDir
  const home = getAnnotateHome()
  const port = getAnnotatePort()

  const parsedTools = parseStandaloneToolsFlag(argv.tools)
  if (parsedTools.invalid) {
    logger.error(
      `Unknown tool: ${parsedTools.invalid}. Supported standalone tools: claude, gemini, copilot, antigravity, codex.`
    )
    process.exit(1)
  }

  // ── dotai annotate --off ──
  if (argv.off) {
    const removed = config
      ? await disableAnnotateInProject(projectRoot, config)
      : await disableAnnotateStandalone(standaloneBase, { global: isGlobal })

    if (argv.json) {
      console.log(JSON.stringify({ enabled: false, standalone: !config, removed }, null, 2))
      return
    }

    logger.title(isGlobal ? 'dotai annotate --global --off' : 'dotai annotate --off')
    logger.newline()
    if (removed.length === 0) {
      logger.dim('UI Annotate is not installed here.')
      return
    }
    for (const f of removed) logger.success(`Removed ${f}`)
    logger.success(
      config
        ? 'UI Annotate disabled for this project.'
        : isGlobal
          ? 'UI Annotate disabled globally.'
          : 'UI Annotate disabled (standalone).'
    )
    logger.dim(`Your batches in ${home} were kept.`)
    return
  }

  // ── First run (project OR standalone without `dotai init`): set up everything cleanly ──
  const alreadyEnabled = config
    ? await isAnnotateEnabledInProject(projectRoot, config)
    : await isAnnotateEnabledStandalone(standaloneBase, { global: isGlobal })

  if (!alreadyEnabled || argv.force) {
    logger.title(
      config
        ? 'dotai annotate'
        : isGlobal
          ? 'dotai annotate (global standalone)'
          : 'dotai annotate (standalone)'
    )
    logger.newline()

    // Detect legacy standalone Python ui-annotate installation and offer migration
    const legacy = await detectLegacyPythonInstall(home, port)
    const hasLegacy =
      legacy.runningPythonBridge || legacy.globalSkillLinks.length > 0 || legacy.launchers.length > 0

    let replacePython = false
    if (hasLegacy) {
      if (process.stdout.isTTY && !argv.json && !argv.quiet) {
        const { promptConfirm } = await import('../utils/prompt')
        logger.warn('Found a standalone Python ui-annotate installation on this machine.')
        const migrate = await promptConfirm(
          'Migrate to dotai\'s built-in Node bridge (stop Python bridge & remove global skill symlinks)?',
          true
        )
        if (migrate) {
          replacePython = true
          for (const link of legacy.globalSkillLinks) {
            await rm(link, { recursive: true, force: true }).catch(() => {})
            logger.success(`Removed legacy global skill link ${link}`)
          }
          if (legacy.launchers.length > 0) {
            logger.dim(`Tip: you can also run your old ui-annotate installer with --uninstall to remove ${legacy.launchers.join(', ')}.`)
          }
        }
      } else if (!argv.json) {
        logger.warn(
          'Standalone Python ui-annotate detected — reusing protocol-1 bridge. Run `dotai doctor` for cleanup steps.'
        )
      }
    }

    let createdFiles: string[] = []
    let importedRebuild = false
    let compiledCount = 0
    let tools: string[] = []

    if (config) {
      const setup = await enableAnnotateInProject(projectRoot, config, { force: Boolean(argv.force) })
      createdFiles = setup.createdFiles
      importedRebuild = setup.importedRebuild
      compiledCount = setup.compiledCount
      tools = config.tools
    } else {
      const setup = await enableAnnotateStandalone(standaloneBase, {
        tools: parsedTools.tools,
        force: Boolean(argv.force),
        global: isGlobal,
      })
      createdFiles = setup.createdFiles
      tools = setup.tools
    }

    const ext = await installExtension(home)
    const bridgeRes = await ensureBridge(home, port, {
      replacePython,
      onLog: (msg) => logger.dim(msg),
    })
    const deny = await getDenyList(home)

    if (argv.json) {
      console.log(
        JSON.stringify(
          {
            setup: true,
            standalone: !config,
            global: isGlobal,
            tools,
            createdFiles,
            importedRebuild,
            compiledCount,
            extensionDir: ext.dir,
            extensionChanged: ext.changed,
            bridgeStarted: bridgeRes.started,
            reusedPython: Boolean(bridgeRes.reusedPython),
            port,
          },
          null,
          2
        )
      )
      return
    }

    for (const f of createdFiles) logger.success(f)
    if (compiledCount > 0) {
      logger.success(`Compiled /ui-annotate for ${compiledCount} additional tool format(s)`)
    }
    if (importedRebuild) {
      logger.success('Imported rebuild commands from .ui-annotate.json → .dotai.json')
    }
    logger.success(`Bridge running on http://127.0.0.1:${port}${bridgeRes.reusedPython ? ' (reused existing)' : ''}`)

    if (ext.changed) {
      printChromeSteps(ext.dir)
    } else {
      logger.dim(`Extension already up to date in ${ext.dir}`)
    }

    if (deny.length === 0) {
      logger.newline()
      logger.dim(
        `Tip: Keep UI Annotate off production sites by adding {"deny": ["*.example.com"]} to ${join(home, 'config.json')}`
      )
    }

    logger.newline()
    logger.info('Next step: In your AI agent, type:')
    logger.plain(`  ${pc.cyan('/ui-annotate')}`)
    if (!config) {
      logger.dim(
        'Standalone mode — no dotai init required. Optional: add rebuild commands in .ui-annotate.json.'
      )
    }
    return
  }

  // ── Later runs (or outside a project): show status ──
  const [probed, extUpToDate, recentBatches, deny] = await Promise.all([
    probeBridge(port),
    isExtensionUpToDate(home),
    listBatches(home),
    getDenyList(home),
  ])
  const running = Boolean(probed && probed.protocol === PROTOCOL)
  const extDir = join(home, 'extension')
  const lastFive = recentBatches.slice(-5)

  if (argv.json) {
    console.log(
      JSON.stringify(
        {
          enabled: alreadyEnabled,
          standalone: !config,
          global: isGlobal,
          bridge: running
            ? {
                running: true,
                port,
                protocol: probed!.protocol,
                build: probed!.build,
                impl: probed!.impl || 'python',
              }
            : { running: false, port },
          extension: { dir: extDir, upToDate: extUpToDate },
          listening: probed?.listening || [],
          queued: probed?.queued || 0,
          working: probed?.working || [],
          deny,
          recentBatches: lastFive,
        },
        null,
        2
      )
    )
    return
  }

  logger.title('dotai annotate')
  logger.newline()

  if (running) {
    logger.success(`Bridge:     running on http://127.0.0.1:${port}`)
    const names = (probed!.listening || []).map((s) => s.name)
    logger.info(`Listening:  ${names.length > 0 ? names.join(', ') : pc.gray('no session')}`)
  } else {
    logger.dim('Bridge:     not running (run `/ui-annotate` in your agent to connect)')
  }

  logger.info(
    `Extension:  ${extDir} ${extUpToDate ? pc.green('(up to date)') : pc.yellow('(not installed or outdated)')}`
  )
  logger.info(
    `Deny list:  ${deny.length > 0 ? deny.join(', ') : pc.gray(`none (${join(home, 'config.json')})`)}`
  )

  if (lastFive.length > 0) {
    logger.newline()
    logger.plain(pc.bold('Recent batches:'))
    for (const b of lastFive) {
      const stateColor =
        b.state === 'done'
          ? pc.green
          : b.state === 'failed'
            ? pc.red
            : b.state === 'working'
              ? pc.yellow
              : pc.cyan
      logger.plain(
        `  ${b.id}  ${stateColor(b.state.padEnd(7))}  ${b.count} change(s)  ${pc.dim(b.summary || b.progress || '')}`
      )
    }
  }

  logger.newline()
  logger.dim(
    isGlobal
      ? 'Run `/ui-annotate` in your agent to connect, or `dotai annotate --global --off` to disable.'
      : 'Run `/ui-annotate` in your agent to connect, or `dotai annotate --off` to disable.'
  )
}

export const annotateCommand: CommandModule<{}, AnnotateArgs> = {
  command: 'annotate',
  describe: 'Set up UI Annotate in this project or standalone/globally (or show live status)',
  builder: (yargs) =>
    yargs
      .option('off', {
        type: 'boolean',
        description: 'Remove UI Annotate skill and command from this project (or globally with --global)',
      })
      .option('force', {
        alias: 'f',
        type: 'boolean',
        description: 'Re-scaffold UI Annotate skill and command templates',
      })
      .option('tools', {
        type: 'string',
        description: 'Comma-separated tools when running without dotai init (e.g. claude,gemini,copilot,antigravity)',
      })

      // ─── Hidden agent-only plumbing verbs (describe: false hides from --help) ───

      .command(
        'listen',
        false,
        (y) =>
          y
            .option('session', { type: 'string' })
            .option('timeout', { type: 'number' }),
        async (argv) => {
          try {
            const code = await runListen({
              home: getAnnotateHome(),
              port: getAnnotatePort(),
              session: argv.session as string | undefined,
              timeoutSeconds: argv.timeout as number | undefined,
            })
            process.exit(code)
          } catch (err: unknown) {
            process.stderr.write(`dotai annotate: ${err instanceof Error ? err.message : String(err)}\n`)
            process.exit(1)
          }
        }
      )

      .command(
        'progress <id> [text..]',
        false,
        (y) =>
          y
            .positional('id', { type: 'string', demandOption: true })
            .positional('text', { type: 'string', array: true }),
        async (argv) => {
          const home = getAnnotateHome()
          const id = argv.id as string
          if (!(await readBatchState(home, id))) {
            process.stderr.write(`usage: dotai annotate progress <id> [<text> | -]\n`)
            process.exit(1)
          }
          const parts = (argv.text as string[] | undefined) || []
          const raw = isStdinMarker(parts, argv._) ? await readUtf8Stdin() : parts.join(' ')
          const clean = raw.replace(/\s+/g, ' ').trim().slice(0, 300) || null
          await setBatchState(home, id, { progress: clean })
        }
      )

      .command(
        'done <id> [summary..]',
        false,
        (y) =>
          y
            .positional('id', { type: 'string', demandOption: true })
            .positional('summary', { type: 'string', array: true })
            .option('failed', { type: 'boolean', default: false }),
        async (argv) => {
          const home = getAnnotateHome()
          const id = argv.id as string
          const state = argv.failed ? 'failed' : 'done'
          if (!(await readBatchState(home, id))) {
            process.stderr.write(`dotai annotate: no batch ${id}\n`)
            process.exit(1)
          }
          const parts = (argv.summary as string[] | undefined) || []
          const raw = isStdinMarker(parts, argv._) ? await readUtf8Stdin() : parts.join(' ')
          const clean = raw.replace(/\s+/g, ' ').trim().slice(0, 800)
          await setBatchState(home, id, { state, summary: clean, progress: null })
          process.stdout.write(`${state} ${id}\n`)
        }
      )

      .command(
        'rebuild',
        false,
        (y) =>
          y
            .option('batch', { type: 'string' })
            .option('project', { type: 'string' }),
        async (argv) => {
          const code = await runRebuild({
            home: getAnnotateHome(),
            batchId: argv.batch as string | undefined,
            projectDir: argv.project as string | undefined,
          })
          process.exit(code)
        }
      )

      .command(
        'stop',
        false,
        (y) =>
          y
            .option('session', { type: 'string' })
            .option('bridge', { type: 'boolean', default: false }),
        async (argv) => {
          const home = getAnnotateHome()
          const port = getAnnotatePort()

          if (argv.session || !argv.bridge) {
            const name =
              (argv.session as string | undefined) ||
              process.env.UI_ANNOTATE_SESSION ||
              defaultSessionName()
            const sessPath = join(home, 'sessions', `${name}.json`)
            const cur = await readJsonSafe<SessionRecord | null>(sessPath, null)
            const pid = cur?.pid

            if (pid && isSessionFresh(cur) && isProcessAlive(pid)) {
              terminatePid(pid)
              for (let i = 0; i < 20; i++) {
                if (!isProcessAlive(pid)) break
                await new Promise((r) => setTimeout(r, 100))
              }
              const latest = await readJsonSafe<SessionRecord | null>(sessPath, null)
              if (latest?.pid === pid) await removeSafe(sessPath)
              process.stdout.write(`"${name}" stopped listening\n`)
            } else {
              process.stdout.write(`"${name}" was not listening\n`)
            }

            await new Promise((r) => setTimeout(r, 300))
            const remaining = await listActiveSessions(home)
            if (remaining.length > 0 && !argv.bridge) {
              process.stdout.write(
                `bridge: still running for ${remaining.map((s) => s.name).join(', ')}\n`
              )
              return
            }
          }

          const stopped = await stopBridge(home, port)
          process.stdout.write(stopped ? 'bridge: stopped\n' : 'bridge: not running\n')
        }
      )

      .command(
        '_serve',
        false,
        (y) => y,
        async () => {
          await serveBridge(getAnnotateHome(), getAnnotatePort())
        }
      ),

  handler: async (argv) => {
    try {
      await handleDeveloperAnnotate(argv)
    } catch (err: unknown) {
      logger.error(`Annotate failed: ${err instanceof Error ? err.message : String(err)}`)
      process.exit(1)
    }
  },
}
