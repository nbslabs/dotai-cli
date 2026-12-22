#!/usr/bin/env node
/**
 * Generate documentation from live yargs CLI metadata and the tool registry:
 *  - docs/TOOL_MAPPINGS.md
 *  - docs/CLI_REFERENCE.md
 *  - Syncs generated tables in README.md (between BEGIN/END GENERATED markers)
 */
import { execFileSync } from 'child_process'
import { readFileSync, writeFileSync, existsSync } from 'fs'
import { join, dirname } from 'path'
import { fileURLToPath } from 'url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = join(__dirname, '..')
const CLI = join(ROOT, 'dist', 'index.js')

if (!existsSync(CLI)) {
  console.error('dist/index.js not found. Run `npm run build` first.')
  process.exit(1)
}

function runCli(args) {
  return execFileSync(process.execPath, [CLI, ...args], {
    cwd: ROOT,
    encoding: 'utf-8',
    env: { ...process.env, DOTAI_NO_UPDATE_CHECK: '1', NO_COLOR: '1' },
  })
}

function parseYargsCommands(helpText) {
  const lines = helpText.split(/\r?\n/)
  const cmds = []
  let inCommands = false

  for (const line of lines) {
    if (/^Commands:\s*$/.test(line)) {
      inCommands = true
      continue
    }
    if (inCommands) {
      if (!line.trim()) {
        inCommands = false
        continue
      }
      // Wrapped continuation line (deeply indented)
      if (/^\s{10,}\S/.test(line) && cmds.length > 0) {
        const cont = line.trim().replace(/\s+\[default\]$/, '')
        if (cont) cmds[cmds.length - 1].description += ' ' + cont
        continue
      }
      const m = line.match(/^\s{2}(dotai[^\s]*(?:\s+[^\s]+)*?)\s{2,}(.+?)(?:\s+\[default\])?$/)
      if (m) {
        cmds.push({ usage: m[1].trim(), description: m[2].trim() })
      }
    }
  }
  return cmds
}

// 1. Collect top-level commands + subcommands from live yargs --help
const rootHelp = runCli(['--help'])
const topCommands = parseYargsCommands(rootHelp)

const subcommandGroups = ['mcp', 'skill', 'rule', 'cmd', 'config', 'sdd', 'knowledge', 'hooks', 'pack']
const subcommandsByGroup = {}

for (const group of subcommandGroups) {
  const help = runCli([group, '--help'])
  subcommandsByGroup[group] = parseYargsCommands(help)
}

// 2. Collect tool registry metadata from `dotai list --all --details --json`
const tools = JSON.parse(runCli(['list', '--all', '--details', '--json']))
const coreTools = tools.filter((t) => !t.optional)
const optionalTools = tools.filter((t) => t.optional)

// ─── Generate docs/TOOL_MAPPINGS.md ──────────────────────────────────

function renderToolMappingsMd() {
  const lines = [
    '# How dotai Maps to Each AI Tool',
    '',
    '> Auto-generated from `src/core/registry.ts` via `npm run docs:generate`. Do not edit by hand.',
    '',
    '## Core Tools (Enabled by Default)',
    '',
    '| ID | Tool | Native Dir | Command Format | MCP Config |',
    '|---|---|---|---|---|',
  ]

  for (const t of coreTools) {
    const cmd = t.commands ? `\`.ai/${t.commands.dir}/*${t.commands.ext}\`` : '—'
    const mcp = t.mcp ? `\`.ai/${t.mcp.settingsFile}\` (\`${t.mcp.key}\`)` : '—'
    lines.push(`| \`${t.id}\` | [${t.name}](${t.docsUrl}) | \`${t.dirName}\` | ${cmd} | ${mcp} |`)
  }

  lines.push(
    '',
    '## Optional Community Tools (`dotai add <id>`)',
    '',
    '| ID | Tool | Native Dir | MCP Config |',
    '|---|---|---|---|'
  )

  for (const t of optionalTools) {
    const mcp = t.mcp ? `\`.ai/${t.mcp.settingsFile}\` (\`${t.mcp.key}\`)` : '—'
    lines.push(`| \`${t.id}\` | [${t.name}](${t.docsUrl}) | \`${t.dirName}\` | ${mcp} |`)
  }

  lines.push('', '## Detailed Per-Tool Link Mappings', '')

  for (const t of tools) {
    const badge = t.optional ? ' *(optional)*' : ''
    lines.push(`### ${t.name} (\`${t.id}\`)${badge}`, '')
    lines.push('| Source in `.ai/` | Linked Target | Required | Description |')
    lines.push('|---|---|---|---|')
    for (const l of t.links) {
      lines.push(`| \`.ai/${l.source}\` | \`${l.target}\` | ${l.required ? 'Yes' : 'No'} | ${l.description} |`)
    }
    if (t.globalLinks && t.globalLinks.length > 0) {
      lines.push('', '**Global mode (`--global`, `~/.ai/`):**', '')
      for (const gl of t.globalLinks) {
        lines.push(`- \`~/.ai/${gl.source}\` → \`~/${gl.target}\``)
      }
    }
    lines.push('', `**Gitignore entries:** ${t.gitignore.map((g) => `\`${g}\``).join(', ')}`, '')
  }

  lines.push(
    '## Custom Tools',
    '',
    'Define your own tool mappings in `.dotai.json` under `"customTools"`:',
    '',
    '```json',
    '{',
    '  "customTools": [',
    '    {',
    '      "id": "my-agent",',
    '      "name": "My Internal Agent",',
    '      "links": [{ "source": "AI.md", "target": "MYAGENT.md", "required": true }]',
    '    }',
    '  ]',
    '}',
    '```',
    ''
  )

  return lines.join('\n')
}

// ─── Generate docs/CLI_REFERENCE.md ──────────────────────────────────

function renderCliReferenceMd() {
  const lines = [
    '# dotai CLI Reference',
    '',
    '> Auto-generated from live yargs CLI metadata via `npm run docs:generate`. Do not edit by hand.',
    '',
    '## Global Options',
    '',
    '| Flag | Description |',
    '|---|---|',
    '| `--cwd <dir>` | Run as if started in this directory |',
    '| `-g, --global` | Target user-level `~/.ai/` configuration |',
    '| `-q, --quiet` | Suppress non-essential output |',
    '| `--json` | Output machine-readable JSON where supported |',
    '| `-v, --version` | Show version number |',
    '| `-h, --help` | Show help |',
    '',
    '## Top-Level Commands',
    '',
    '| Command | Description |',
    '|---|---|',
  ]

  for (const c of topCommands) {
    lines.push(`| \`${c.usage}\` | ${c.description} |`)
  }

  for (const group of subcommandGroups) {
    const subs = subcommandsByGroup[group] || []
    if (subs.length === 0) continue
    lines.push('', `## \`dotai ${group}\``, '', '| Subcommand | Description |', '|---|---|')
    for (const s of subs) {
      lines.push(`| \`${s.usage}\` | ${s.description} |`)
    }
  }

  lines.push('')
  return lines.join('\n')
}

// ─── Sync README.md marker sections ──────────────────────────────────

function replaceMarkerBlock(content, markerName, replacement) {
  const start = `<!-- BEGIN GENERATED:${markerName} -->`
  const end = `<!-- END GENERATED:${markerName} -->`
  const startIdx = content.indexOf(start)
  const endIdx = content.indexOf(end)
  if (startIdx === -1 || endIdx === -1) return content
  return (
    content.slice(0, startIdx + start.length) +
    '\n' +
    replacement.trim() +
    '\n' +
    content.slice(endIdx)
  )
}

function renderReadmeCommandsBlock() {
  const lines = ['| Command | Description |', '|---|---|']
  for (const c of topCommands) {
    lines.push(`| \`${c.usage}\` | ${c.description} |`)
  }
  return lines.join('\n')
}

function renderReadmeToolsBlock() {
  const lines = [
    '| ID | Tool | Native Dir | What Gets Linked |',
    '|---|---|---|---|',
  ]
  for (const t of coreTools) {
    const targets = t.links.map((l) => `\`${l.target}\``).join(', ')
    lines.push(`| \`${t.id}\` | ${t.name} | \`${t.dirName}\` | ${targets} |`)
  }
  lines.push(
    '',
    `**Optional community tools** (\`dotai add <id>\`): ${optionalTools.map((t) => `\`${t.id}\``).join(', ')}, plus custom tools via \`"customTools"\` in \`.dotai.json\`. See [docs/TOOL_MAPPINGS.md](docs/TOOL_MAPPINGS.md) for the full map.`
  )
  return lines.join('\n')
}

writeFileSync(join(ROOT, 'docs', 'TOOL_MAPPINGS.md'), renderToolMappingsMd(), 'utf-8')
writeFileSync(join(ROOT, 'docs', 'CLI_REFERENCE.md'), renderCliReferenceMd(), 'utf-8')

const readmePath = join(ROOT, 'README.md')
if (existsSync(readmePath)) {
  let readme = readFileSync(readmePath, 'utf-8')
  readme = replaceMarkerBlock(readme, 'COMMANDS', renderReadmeCommandsBlock())
  readme = replaceMarkerBlock(readme, 'TOOLS', renderReadmeToolsBlock())
  writeFileSync(readmePath, readme, 'utf-8')
}

console.log('Generated docs/TOOL_MAPPINGS.md, docs/CLI_REFERENCE.md, and synced README.md markers.')
