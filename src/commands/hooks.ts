import type { CommandModule } from 'yargs'
import { join } from 'path'
import { chmod, unlink } from 'fs/promises'
import pc from 'picocolors'
import { logger } from '../utils/logger'
import { pathExists, ensureDir, readTextFile, writeTextFile } from '../utils/fs'
import { withProject, type GlobalFlags } from '../utils/command'

interface HooksArgs extends GlobalFlags {}

const HOOK_NAMES = ['post-checkout', 'post-merge'] as const
const START_MARKER = '# BEGIN dotai-managed'
const END_MARKER = '# END dotai-managed'

const HOOK_SNIPPET = `${START_MARKER}
# Auto-repair dotai links after git checkout / merge
if command -v dotai >/dev/null 2>&1; then
  dotai sync --quiet || true
elif command -v npx >/dev/null 2>&1; then
  npx --no-install dotai sync --quiet 2>/dev/null || true
fi
${END_MARKER}`

function stripManagedBlock(content: string): string {
  const re = new RegExp(`\\r?\\n?${START_MARKER}[\\s\\S]*?${END_MARKER}\\r?\\n?`, 'g')
  return content.replace(re, '\n').trim()
}

export const hooksCommand: CommandModule<{}, HooksArgs> = {
  command: 'hooks <subcommand>',
  describe: 'Install or manage git hooks that keep dotai links synced automatically',
  builder: (yargs) =>
    yargs
      .command(
        'install',
        'Install post-checkout and post-merge git hooks to auto-sync links',
        (y) => y,
        withProject<any>('Hooks install', async ({ projectRoot }) => {
          const gitDir = join(projectRoot, '.git')
          if (!(await pathExists(gitDir))) {
            logger.error('Not a git repository (.git not found).')
            process.exit(1)
          }

          const hooksDir = join(gitDir, 'hooks')
          await ensureDir(hooksDir)

          logger.title('dotai hooks install')
          logger.newline()

          for (const name of HOOK_NAMES) {
            const hookPath = join(hooksDir, name)
            let nextContent: string

            if (await pathExists(hookPath)) {
              const existing = await readTextFile(hookPath)
              if (existing.includes(START_MARKER)) {
                const cleaned = stripManagedBlock(existing)
                nextContent = `${cleaned}\n\n${HOOK_SNIPPET}\n`
              } else {
                nextContent = `${existing.trimEnd()}\n\n${HOOK_SNIPPET}\n`
              }
            } else {
              nextContent = `#!/bin/sh\n\n${HOOK_SNIPPET}\n`
            }

            await writeTextFile(hookPath, nextContent)
            if (process.platform !== 'win32') {
              await chmod(hookPath, 0o755)
            }
            logger.success(`Installed .git/hooks/${name}`)
          }

          logger.newline()
          logger.dim('Links will now stay in sync automatically after `git checkout` and `git merge`.')
        })
      )
      .command(
        'remove',
        'Remove dotai-managed git hooks',
        (y) => y,
        withProject<any>('Hooks remove', async ({ projectRoot }) => {
          const hooksDir = join(projectRoot, '.git', 'hooks')

          logger.title('dotai hooks remove')
          logger.newline()

          let removed = 0
          for (const name of HOOK_NAMES) {
            const hookPath = join(hooksDir, name)
            if (!(await pathExists(hookPath))) continue

            const existing = await readTextFile(hookPath)
            if (!existing.includes(START_MARKER)) continue

            const remaining = stripManagedBlock(existing)
            if (!remaining || remaining === '#!/bin/sh' || remaining === '#!/usr/bin/env sh') {
              await unlink(hookPath)
              logger.success(`Removed .git/hooks/${name}`)
            } else {
              await writeTextFile(hookPath, remaining + '\n')
              logger.success(`Removed dotai block from .git/hooks/${name} (kept custom hook)`)
            }
            removed++
          }

          if (removed === 0) {
            logger.dim('No dotai-managed git hooks found.')
          }
        })
      )
      .command(
        'status',
        'Check whether dotai git hooks are installed',
        (y) => y,
        withProject<any>('Hooks status', async ({ projectRoot }, argv) => {
          const hooksDir = join(projectRoot, '.git', 'hooks')
          const status: Record<string, boolean> = {}

          for (const name of HOOK_NAMES) {
            const hookPath = join(hooksDir, name)
            status[name] =
              (await pathExists(hookPath)) && (await readTextFile(hookPath)).includes(START_MARKER)
          }

          if (argv.json) {
            console.log(JSON.stringify(status, null, 2))
            return
          }

          logger.title('dotai hooks status')
          logger.newline()
          for (const [name, installed] of Object.entries(status)) {
            logger.plain(
              `  ${installed ? pc.green('✓') : pc.gray('○')} ${name.padEnd(16)} ${installed ? pc.green('installed') : pc.gray('not installed')}`
            )
          }
        })
      )
      .demandCommand(1, 'Specify a subcommand: install | remove | status')
      .strict(),

  handler: async () => {},
}
