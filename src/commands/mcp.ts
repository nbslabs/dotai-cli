import type { CommandModule } from 'yargs'
import { join, dirname } from 'path'
import { spawn } from 'child_process'
import { createInterface } from 'readline'
import pc from 'picocolors'
import { logger } from '../utils/logger'
import { getMcpTargets, isKnownToolId } from '../core/registry'
import { planLinks, applyLinkPlan } from '../core/link-planner'
import { pathExists, readJsonFile, writeJsonFile, ensureDir, normalizeRelPath } from '../utils/fs'
import { withProject, type GlobalFlags } from '../utils/command'

interface McpArgs extends GlobalFlags {}

interface McpServerEntry {
  command?: string
  args?: string[]
  env?: Record<string, string>
  cwd?: string
  url?: string
}

type SettingsFile = Record<string, unknown>

const SECRET_VALUE_PREFIXES = ['sk-', 'ghp_', 'gho_', 'github_pat_', 'glpat-', 'xoxb-', 'xoxp-', 'AKIA', 'AIza']
const SECRET_KEY_PATTERN = /(TOKEN|SECRET|API_KEY|PASSWORD|PRIVATE_KEY|ACCESS_KEY)/i

function looksLikeLiteralSecret(key: string, value: string): boolean {
  if (!value || value.startsWith('${') || value.startsWith('$')) return false
  if (SECRET_VALUE_PREFIXES.some((p) => value.startsWith(p))) return true
  if (SECRET_KEY_PATTERN.test(key) && value.length >= 12) return true
  return false
}

async function getSettingsFiles(
  projectRoot: string,
  aiDir: string,
  tools: string[],
  customTools?: import('../core/registry').CustomToolDefinition[]
): Promise<{ tools: string[]; key: 'mcpServers' | 'servers'; path: string; relPath: string; settings: SettingsFile }[]> {
  const results: {
    tools: string[]
    key: 'mcpServers' | 'servers'
    path: string
    relPath: string
    settings: SettingsFile
  }[] = []

  for (const target of getMcpTargets(tools, customTools)) {
    const settingsPath = join(projectRoot, aiDir, target.settingsFile)
    if (!(await pathExists(settingsPath))) continue
    try {
      const settings = await readJsonFile<SettingsFile>(settingsPath)
      results.push({
        tools: target.tools,
        key: target.key,
        path: settingsPath,
        relPath: normalizeRelPath(projectRoot, settingsPath),
        settings,
      })
    } catch {
      logger.warn(`Skipping malformed JSON file: ${normalizeRelPath(projectRoot, settingsPath)}`)
    }
  }

  return results
}

async function ensureSettingsFile(filePath: string, key: 'mcpServers' | 'servers'): Promise<SettingsFile> {
  if (await pathExists(filePath)) {
    return readJsonFile<SettingsFile>(filePath)
  }
  const defaults: SettingsFile = { [key]: {} }
  await ensureDir(dirname(filePath))
  await writeJsonFile(filePath, defaults)
  return defaults
}

function getServersMap(settings: SettingsFile, key: 'mcpServers' | 'servers'): Record<string, McpServerEntry> {
  const raw = settings[key]
  if (raw && typeof raw === 'object') {
    return raw as Record<string, McpServerEntry>
  }
  const map: Record<string, McpServerEntry> = {}
  settings[key] = map
  return map
}

export const mcpCommand: CommandModule<{}, McpArgs> = {
  command: 'mcp <subcommand>',
  describe: 'Manage and test MCP server configurations across all enabled tools',
  builder: (yargs) =>
    yargs
      // ─── mcp add ────────────────────────────────────────────
      .command(
        'add <name>',
        'Add an MCP server to all enabled tool settings files',
        (y) =>
          y
            .positional('name', {
              type: 'string',
              description: 'MCP server name (e.g. "github")',
              demandOption: true,
            })
            .option('command', {
              type: 'string',
              description: 'Command to run the MCP server (or pass after `--`)',
              alias: 'c',
            })
            .option('args', {
              type: 'string',
              array: true,
              description: 'Arguments (repeat -a or pass comma-separated, or pass after `--`)',
              alias: 'a',
            })
            .option('env', {
              type: 'string',
              array: true,
              description: 'Env vars: KEY=VALUE or KEY (auto-uses "${KEY}" placeholder)',
              alias: 'e',
            })
            .option('url', {
              type: 'string',
              description: 'URL for HTTP-based MCP server (instead of command)',
            })
            .option('tool', {
              type: 'string',
              description: 'Only add to this specific tool (claude, gemini, copilot, antigravity)',
            })
            .example(
              '$0 mcp add github -- npx -y @modelcontextprotocol/server-github',
              'Add using passthrough command'
            ),
        withProject<any>('MCP add', async ({ projectRoot, config, aiDir }, argv) => {
          const name = argv.name as string
          const passthrough = (argv['--'] as string[] | undefined) ?? []

          if (argv.tool && !isKnownToolId(argv.tool, config.customTools)) {
            logger.error(`Unknown tool: ${argv.tool}`)
            process.exit(1)
          }

          const tools = argv.tool ? [argv.tool] : config.tools

          // Resolve command & args from passthrough (`--`) or `-c` / `-a`
          let command: string | undefined = argv.command
          let args: string[] | undefined

          if (passthrough.length > 0) {
            command = passthrough[0]
            args = passthrough.slice(1)
          } else if (argv.args && argv.args.length > 0) {
            const rawArgs = argv.args as string[]
            args =
              rawArgs.length === 1 && rawArgs[0].includes(',')
                ? rawArgs[0].split(',').map((a) => a.trim())
                : rawArgs.map((a) => String(a))
          }

          if (!command && !argv.url) {
            logger.error(
              'Provide a command (`-c <cmd>` or `-- <cmd> [args...]`) or a `--url <url>`.',
              'mcp-setup'
            )
            process.exit(1)
          }

          logger.title(`dotai mcp add — ${name}`)
          logger.newline()

          const serverEntry: McpServerEntry = {}
          if (command) serverEntry.command = command
          if (args && args.length > 0) serverEntry.args = args
          if (argv.url) serverEntry.url = argv.url

          if (argv.env && argv.env.length > 0) {
            serverEntry.env = {}
            const rawEnvItems: string[] = []
            for (const item of argv.env as string[]) {
              // Support comma-separated KEY=VAL pairs when passed once, or repeated -e
              if (item.includes(',')) {
                rawEnvItems.push(...item.split(','))
              } else {
                rawEnvItems.push(item)
              }
            }

            for (const pair of rawEnvItems) {
              const trimmed = pair.trim()
              if (!trimmed) continue
              if (!trimmed.includes('=')) {
                // Placeholder form: `-e GITHUB_TOKEN` -> `"${GITHUB_TOKEN}"`
                serverEntry.env[trimmed] = `\${${trimmed}}`
              } else {
                const idx = trimmed.indexOf('=')
                const key = trimmed.slice(0, idx).trim()
                const val = trimmed.slice(idx + 1).trim()
                if (looksLikeLiteralSecret(key, val)) {
                  logger.warn(
                    `Env var '${key}' looks like a literal secret in a committed .ai/ file! Consider using \`-e ${key}\` (placeholder "\${${key}}") instead.`
                  )
                }
                serverEntry.env[key] = val
              }
            }
          }

          const targets = getMcpTargets(tools, config.customTools)
          let addedCount = 0

          for (const target of targets) {
            const settingsPath = join(projectRoot, aiDir, target.settingsFile)
            const settings = await ensureSettingsFile(settingsPath, target.key)
            const servers = getServersMap(settings, target.key)

            if (servers[name]) {
              logger.warn(`MCP server '${name}' already exists in ${target.settingsFile} — overwriting`)
            }

            servers[name] = serverEntry
            await writeJsonFile(settingsPath, settings)
            logger.success(`Added '${name}' to ${aiDir}/${target.settingsFile}`)
            addedCount++
          }

          // Ensure newly created MCP config files are linked
          const plan = planLinks(projectRoot, config, tools)
          await applyLinkPlan(plan, {
            force: false,
            mode: config.linkMode || 'auto',
            sourcesFilter: targets.map((t) => t.settingsFile),
          })

          if (addedCount === 0) {
            logger.warn('No settings files were updated. Check your configured tools.')
          } else {
            logger.newline()
            logger.success(`MCP server '${name}' added to ${addedCount} settings file(s)`)
            logger.dim(`Run \`dotai mcp test ${name}\` to verify connectivity`)
          }
        })
      )

      // ─── mcp remove ─────────────────────────────────────────
      .command(
        'remove <name>',
        'Remove an MCP server from all tool settings files',
        (y) =>
          y
            .positional('name', {
              type: 'string',
              description: 'MCP server name to remove',
              demandOption: true,
            })
            .option('tool', {
              type: 'string',
              description: 'Only remove from this specific tool',
            }),
        withProject<any>('MCP remove', async ({ projectRoot, config, aiDir }, argv) => {
          const name = argv.name as string
          const tools = argv.tool ? [argv.tool] : config.tools

          logger.title(`dotai mcp remove — ${name}`)
          logger.newline()

          const settingsFiles = await getSettingsFiles(projectRoot, aiDir, tools, config.customTools)
          let removedCount = 0

          for (const { path, relPath, key, settings } of settingsFiles) {
            const servers = settings[key] as Record<string, McpServerEntry> | undefined
            if (servers && servers[name]) {
              delete servers[name]
              await writeJsonFile(path, settings)
              logger.success(`Removed '${name}' from ${relPath}`)
              removedCount++
            }
          }

          if (removedCount === 0) {
            logger.warn(`MCP server '${name}' not found in any settings file.`)
          } else {
            logger.newline()
            logger.success(`Removed '${name}' from ${removedCount} settings file(s)`)
          }
        })
      )

      // ─── mcp list ───────────────────────────────────────────
      .command(
        'list',
        'List all configured MCP servers across tool settings',
        (y) => y,
        withProject<any>('MCP list', async ({ projectRoot, config, aiDir }, argv) => {
          const settingsFiles = await getSettingsFiles(projectRoot, aiDir, config.tools, config.customTools)

          const allServers: {
            name: string
            command?: string
            args?: string[]
            url?: string
            files: string[]
          }[] = []
          const serverMap = new Map<string, (typeof allServers)[0]>()

          for (const { relPath, key, settings } of settingsFiles) {
            const servers = settings[key] as Record<string, McpServerEntry> | undefined
            if (!servers) continue

            for (const [name, entry] of Object.entries(servers)) {
              if (serverMap.has(name)) {
                serverMap.get(name)!.files.push(relPath)
              } else {
                const server = {
                  name,
                  command: entry.command,
                  args: entry.args,
                  url: entry.url,
                  files: [relPath],
                }
                serverMap.set(name, server)
                allServers.push(server)
              }
            }
          }

          if (argv.json) {
            console.log(JSON.stringify(allServers, null, 2))
            return
          }

          logger.title('MCP Servers')
          logger.newline()

          if (allServers.length === 0) {
            logger.dim('No MCP servers configured.')
            logger.dim('Run `dotai mcp add <name> -- <command> [args...]` to add one.')
            return
          }

          for (const server of allServers) {
            logger.plain(pc.bold(server.name))
            if (server.command) {
              const cmdLine = server.args ? `${server.command} ${server.args.join(' ')}` : server.command
              logger.dim(`  command: ${cmdLine}`)
            }
            if (server.url) {
              logger.dim(`  url:     ${server.url}`)
            }
            logger.dim(`  files:   ${server.files.join(', ')}`)
            logger.newline()
          }

          logger.dim(`${allServers.length} MCP server(s) configured`)
        })
      )

      // ─── mcp test ───────────────────────────────────────────
      .command(
        'test <name>',
        'Spawn a configured stdio MCP server and verify initialize + tools/list',
        (y) =>
          y
            .positional('name', {
              type: 'string',
              description: 'MCP server name to test',
              demandOption: true,
            })
            .option('timeout', {
              type: 'number',
              default: 10000,
              description: 'Timeout in milliseconds',
            }),
        withProject<any>('MCP test', async ({ projectRoot, config, aiDir }, argv) => {
          const name = argv.name as string
          const timeoutMs = Number(argv.timeout) || 10000
          const settingsFiles = await getSettingsFiles(projectRoot, aiDir, config.tools, config.customTools)

          let entry: McpServerEntry | null = null
          for (const { key, settings } of settingsFiles) {
            const servers = settings[key] as Record<string, McpServerEntry> | undefined
            if (servers?.[name]) {
              entry = servers[name]
              break
            }
          }

          if (!entry) {
            logger.error(`MCP server '${name}' not found in configured tool settings.`)
            process.exit(1)
          }

          if (!entry.command) {
            logger.warn(`MCP server '${name}' uses HTTP URL (${entry.url}); stdio test skipped.`)
            return
          }

          logger.title(`dotai mcp test — ${name}`)
          logger.newline()
          logger.dim(`Spawning: ${entry.command} ${(entry.args || []).join(' ')}`)

          // Resolve ${VAR} env placeholders from current process.env
          const childEnv: NodeJS.ProcessEnv = { ...process.env }
          if (entry.env) {
            for (const [k, v] of Object.entries(entry.env)) {
              const m = v.match(/^\$\{([^}]+)\}$/)
              childEnv[k] = m ? process.env[m[1]] ?? '' : v
            }
          }

          const result = await probeStdioMcp(entry.command, entry.args || [], {
            cwd: entry.cwd || projectRoot,
            env: childEnv,
            timeoutMs,
          })

          if (argv.json) {
            console.log(JSON.stringify(result, null, 2))
            if (!result.ok) process.exit(1)
            return
          }

          if (!result.ok) {
            logger.error(`MCP test failed: ${result.error}`, 'mcp-setup')
            process.exit(1)
          }

          logger.success(
            `Connected to ${result.serverName || name} (v${result.serverVersion || 'unknown'}, protocol ${result.protocolVersion || 'unknown'})`
          )
          logger.info(`${result.tools.length} tool(s) available:`)
          for (const t of result.tools) {
            logger.plain(`  • ${pc.bold(t.name)}${t.description ? pc.dim(` — ${t.description.slice(0, 72)}`) : ''}`)
          }
        })
      )
      .demandCommand(1, 'Specify a subcommand. Run `dotai mcp --help` for usage.')
      .strict(),

  handler: async () => {},
}

interface McpProbeResult {
  ok: boolean
  serverName?: string
  serverVersion?: string
  protocolVersion?: string
  tools: { name: string; description?: string }[]
  error?: string
}

async function probeStdioMcp(
  command: string,
  args: string[],
  opts: { cwd: string; env: NodeJS.ProcessEnv; timeoutMs: number }
): Promise<McpProbeResult> {
  return new Promise((resolvePromise) => {
    // On Windows, .cmd shims (npx, npm, etc.) require cmd.exe without triggering DEP0190
    const isWin = process.platform === 'win32'
    const winCmdShims = new Set(['npx', 'npm', 'pnpm', 'yarn', 'bunx'])
    const isWinShim = isWin && (winCmdShims.has(command.toLowerCase()) || command.toLowerCase().endsWith('.cmd'))

    const child = isWinShim
      ? spawn('cmd.exe', ['/d', '/s', '/c', command, ...args], {
          cwd: opts.cwd,
          env: opts.env,
          stdio: ['pipe', 'pipe', 'pipe'],
          shell: false,
        })
      : spawn(command, args, {
          cwd: opts.cwd,
          env: opts.env,
          stdio: ['pipe', 'pipe', 'pipe'],
          shell: false,
        })

    let settled = false
    let stderrBuf = ''
    let serverName: string | undefined
    let serverVersion: string | undefined
    let protocolVersion: string | undefined

    const finish = (res: McpProbeResult) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      try {
        child.kill()
      } catch {
        // Ignore
      }
      resolvePromise(res)
    }

    const timer = setTimeout(() => {
      finish({
        ok: false,
        tools: [],
        error: `Timed out after ${opts.timeoutMs}ms${stderrBuf ? ` (stderr: ${stderrBuf.trim()})` : ''}`,
      })
    }, opts.timeoutMs)

    child.stderr.on('data', (chunk: Buffer) => {
      stderrBuf += chunk.toString('utf-8')
    })

    child.on('error', (err) => {
      finish({ ok: false, tools: [], error: err.message })
    })

    child.on('exit', (code) => {
      if (!settled) {
        finish({
          ok: false,
          tools: [],
          error: `Process exited with code ${code}${stderrBuf ? `: ${stderrBuf.trim()}` : ''}`,
        })
      }
    })

    const rl = createInterface({ input: child.stdout })
    rl.on('line', (line) => {
      const trimmed = line.trim()
      if (!trimmed) return
      let msg: { id?: number; result?: Record<string, unknown>; error?: { message: string } }
      try {
        msg = JSON.parse(trimmed)
      } catch {
        return
      }

      if (msg.error) {
        finish({ ok: false, tools: [], error: msg.error.message })
        return
      }

      if (msg.id === 1 && msg.result) {
        const info = msg.result.serverInfo as { name?: string; version?: string } | undefined
        serverName = info?.name
        serverVersion = info?.version
        protocolVersion = msg.result.protocolVersion as string | undefined
        // Send initialized notification and tools/list request
        child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n')
        child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }) + '\n')
      } else if (msg.id === 2 && msg.result) {
        const tools = ((msg.result.tools as { name: string; description?: string }[]) || []).map((t) => ({
          name: t.name,
          description: t.description,
        }))
        finish({ ok: true, serverName, serverVersion, protocolVersion, tools })
      }
    })

    // Kick off handshake
    child.stdin.write(
      JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2024-11-05',
          capabilities: {},
          clientInfo: { name: 'dotai-cli', version: 'test' },
        },
      }) + '\n'
    )
  })
}
