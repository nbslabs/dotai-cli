import { readdir } from 'fs/promises'
import { join } from 'path'
import { pathExists, readJsonFile, readTextFile } from '../utils/fs'

export interface DetectedStack {
  languages: string[]
  packageManager?: string
  frameworks: string[]
  testRunners: string[]
  commands: { action: string; command: string }[]
  directories: { dir: string; hint: string }[]
  extraIgnorePatterns: string[]
  hasDocker: boolean
  hasCi: boolean
}

const KNOWN_NODE_PACKAGES: { pkg: string; label: string; category: 'framework' | 'test' }[] = [
  { pkg: 'typescript', label: 'TypeScript', category: 'framework' },
  { pkg: 'next', label: 'Next.js', category: 'framework' },
  { pkg: 'react', label: 'React', category: 'framework' },
  { pkg: 'vue', label: 'Vue', category: 'framework' },
  { pkg: 'nuxt', label: 'Nuxt', category: 'framework' },
  { pkg: 'svelte', label: 'Svelte', category: 'framework' },
  { pkg: 'express', label: 'Express', category: 'framework' },
  { pkg: 'fastify', label: 'Fastify', category: 'framework' },
  { pkg: '@nestjs/core', label: 'NestJS', category: 'framework' },
  { pkg: 'hono', label: 'Hono', category: 'framework' },
  { pkg: 'prisma', label: 'Prisma', category: 'framework' },
  { pkg: 'drizzle-orm', label: 'Drizzle ORM', category: 'framework' },
  { pkg: 'tailwindcss', label: 'Tailwind CSS', category: 'framework' },
  { pkg: 'vite', label: 'Vite', category: 'framework' },
  { pkg: 'tsup', label: 'tsup', category: 'framework' },
  { pkg: 'vitest', label: 'Vitest', category: 'test' },
  { pkg: 'jest', label: 'Jest', category: 'test' },
  { pkg: '@playwright/test', label: 'Playwright', category: 'test' },
  { pkg: 'cypress', label: 'Cypress', category: 'test' },
]

const COMMON_DIR_HINTS: Record<string, string> = {
  src: 'Primary application source code',
  app: 'Application routes and entry points',
  apps: 'Monorepo applications',
  packages: 'Monorepo shared packages',
  lib: 'Shared library modules',
  api: 'API endpoints / handlers',
  server: 'Backend server code',
  client: 'Frontend client code',
  web: 'Web application',
  tests: 'Automated test suite',
  test: 'Automated test suite',
  __tests__: 'Automated test suite',
  scripts: 'Automation & maintenance scripts',
  docs: 'Project documentation',
  prisma: 'Prisma database schema and migrations',
  migrations: 'Database migrations',
  templates: 'Reusable template files',
}

/**
 * Inspect project config files (package.json, pyproject.toml, go.mod, Cargo.toml, etc.)
 * without calling an LLM to pre-populate AI.md and .aiignore.
 */
export async function detectProjectStack(projectRoot: string): Promise<DetectedStack> {
  const result: DetectedStack = {
    languages: [],
    frameworks: [],
    testRunners: [],
    commands: [],
    directories: [],
    extraIgnorePatterns: [],
    hasDocker: false,
    hasCi: false,
  }

  // 1. Node / TypeScript / JS
  const pkgPath = join(projectRoot, 'package.json')
  if (await pathExists(pkgPath)) {
    try {
      const pkg = await readJsonFile<{
        dependencies?: Record<string, string>
        devDependencies?: Record<string, string>
        scripts?: Record<string, string>
        engines?: { node?: string }
      }>(pkgPath)

      const allDeps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) }

      if (allDeps.typescript || (await pathExists(join(projectRoot, 'tsconfig.json')))) {
        const ver = allDeps.typescript ? ` (${allDeps.typescript})` : ''
        result.languages.push(`TypeScript${ver}`)
      } else {
        result.languages.push('JavaScript (Node.js)')
      }

      if (pkg.engines?.node) {
        result.frameworks.push(`Node.js ${pkg.engines.node}`)
      }

      // Detect package manager
      if (
        (await pathExists(join(projectRoot, 'pnpm-lock.yaml'))) ||
        (await pathExists(join(projectRoot, 'pnpm-workspace.yaml')))
      ) {
        result.packageManager = 'pnpm'
      } else if (await pathExists(join(projectRoot, 'yarn.lock'))) {
        result.packageManager = 'yarn'
      } else if (
        (await pathExists(join(projectRoot, 'bun.lock'))) ||
        (await pathExists(join(projectRoot, 'bun.lockb')))
      ) {
        result.packageManager = 'bun'
      } else {
        result.packageManager = 'npm'
      }

      const runPrefix = result.packageManager === 'npm' ? 'npm run' : result.packageManager
      result.commands.push({ action: 'Install', command: `${result.packageManager} install` })

      for (const known of KNOWN_NODE_PACKAGES) {
        const ver = allDeps[known.pkg]
        if (!ver) continue
        if (known.pkg === 'typescript') continue // already added to languages
        const entry = `${known.label} (${ver})`
        if (known.category === 'test') result.testRunners.push(entry)
        else result.frameworks.push(entry)
      }

      const priorityScripts = ['dev', 'start', 'build', 'test', 'lint', 'typecheck', 'format']
      if (pkg.scripts) {
        for (const name of priorityScripts) {
          if (pkg.scripts[name]) {
            const cmd =
              name === 'test' && result.packageManager === 'npm'
                ? 'npm test'
                : `${runPrefix} ${name}`
            result.commands.push({
              action: name.charAt(0).toUpperCase() + name.slice(1),
              command: cmd,
            })
          }
        }
      }
    } catch {
      // Ignore malformed package.json
    }
  }

  // 2. Python
  const pyprojectPath = join(projectRoot, 'pyproject.toml')
  const reqPath = join(projectRoot, 'requirements.txt')
  if ((await pathExists(pyprojectPath)) || (await pathExists(reqPath))) {
    result.languages.push('Python')
    const raw = (await pathExists(pyprojectPath))
      ? await readTextFile(pyprojectPath)
      : await readTextFile(reqPath)

    if (/fastapi/i.test(raw)) result.frameworks.push('FastAPI')
    if (/django/i.test(raw)) result.frameworks.push('Django')
    if (/flask/i.test(raw)) result.frameworks.push('Flask')
    if (/pytest/i.test(raw)) {
      result.testRunners.push('pytest')
      result.commands.push({ action: 'Test', command: 'pytest' })
    }
    if (await pathExists(join(projectRoot, 'uv.lock'))) {
      result.packageManager = result.packageManager || 'uv'
    } else if (await pathExists(join(projectRoot, 'poetry.lock'))) {
      result.packageManager = result.packageManager || 'poetry'
    }
  }

  // 3. Go
  const goModPath = join(projectRoot, 'go.mod')
  if (await pathExists(goModPath)) {
    const raw = await readTextFile(goModPath)
    const verMatch = raw.match(/^go\s+([\d.]+)/m)
    result.languages.push(verMatch ? `Go ${verMatch[1]}` : 'Go')
    if (/gin-gonic\/gin/.test(raw)) result.frameworks.push('Gin')
    if (/labstack\/echo/.test(raw)) result.frameworks.push('Echo')
    if (/gofiber\/fiber/.test(raw)) result.frameworks.push('Fiber')
    result.commands.push({ action: 'Build', command: 'go build ./...' })
    result.commands.push({ action: 'Test', command: 'go test ./...' })
  }

  // 4. Rust
  const cargoPath = join(projectRoot, 'Cargo.toml')
  if (await pathExists(cargoPath)) {
    const raw = await readTextFile(cargoPath)
    result.languages.push('Rust')
    if (/tokio/.test(raw)) result.frameworks.push('Tokio')
    if (/axum/.test(raw)) result.frameworks.push('Axum')
    if (/actix-web/.test(raw)) result.frameworks.push('Actix Web')
    result.commands.push({ action: 'Build', command: 'cargo build' })
    result.commands.push({ action: 'Test', command: 'cargo test' })
  }

  // 5. Java (Maven / Gradle)
  if (await pathExists(join(projectRoot, 'pom.xml'))) {
    result.languages.push('Java (Maven)')
    result.commands.push({ action: 'Test', command: 'mvn test' })
  } else if (
    (await pathExists(join(projectRoot, 'build.gradle'))) ||
    (await pathExists(join(projectRoot, 'build.gradle.kts')))
  ) {
    result.languages.push('Java / Kotlin (Gradle)')
    result.commands.push({ action: 'Test', command: './gradlew test' })
  }

  // 6. Makefile / justfile fallback commands
  if (result.commands.length === 0) {
    for (const file of ['Makefile', 'justfile']) {
      const p = join(projectRoot, file)
      if (await pathExists(p)) {
        const raw = await readTextFile(p)
        const targets = Array.from(raw.matchAll(/^([a-zA-Z0-9_-]+):/gm))
          .map((m) => m[1])
          .filter((t) => !t.startsWith('.'))
          .slice(0, 6)
        const prefix = file === 'Makefile' ? 'make' : 'just'
        for (const t of targets) {
          result.commands.push({ action: t, command: `${prefix} ${t}` })
        }
        break
      }
    }
  }

  // 7. Docker & CI
  result.hasDocker =
    (await pathExists(join(projectRoot, 'Dockerfile'))) ||
    (await pathExists(join(projectRoot, 'docker-compose.yml'))) ||
    (await pathExists(join(projectRoot, 'compose.yml')))
  result.hasCi =
    (await pathExists(join(projectRoot, '.github', 'workflows'))) ||
    (await pathExists(join(projectRoot, '.gitlab-ci.yml')))

  // 8. Top-level directories for Architecture
  try {
    const entries = await readdir(projectRoot, { withFileTypes: true })
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue
      if (['node_modules', 'dist', 'build', 'target', 'vendor'].includes(entry.name)) continue
      const hint = COMMON_DIR_HINTS[entry.name]
      if (hint) {
        result.directories.push({ dir: `${entry.name}/`, hint })
      }
    }
  } catch {
    // Ignore unreadable project root
  }

  // 9. Harvest useful patterns from .gitignore for .aiignore
  const gitignorePath = join(projectRoot, '.gitignore')
  if (await pathExists(gitignorePath)) {
    try {
      const lines = (await readTextFile(gitignorePath)).split('\n')
      for (const line of lines) {
        const trimmed = line.trim()
        if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('!')) continue
        // Skip dotai's own tool symlink entries
        if (/^(\.claude|\.gemini|\.agents|\.mcp\.json|CLAUDE\.md|GEMINI\.md|AGENTS\.md)/.test(trimmed)) {
          continue
        }
        result.extraIgnorePatterns.push(trimmed)
      }
    } catch {
      // Ignore
    }
  }

  return result
}

/**
 * Render detected stack data into markdown sections suitable for AI.md.
 */
export function renderDetectedAiMd(baseAiMd: string, stack: DetectedStack): string {
  let out = baseAiMd

  if (stack.directories.length > 0) {
    const archLines = stack.directories.map((d) => `- \`${d.dir.padEnd(14)}\` — ${d.hint}`).join('\n')
    out = replaceSection(out, '## Architecture', archLines)
  }

  const techLines: string[] = []
  if (stack.languages.length > 0) techLines.push(`- **Language**: ${stack.languages.join(', ')}`)
  if (stack.packageManager) techLines.push(`- **Package Manager**: ${stack.packageManager}`)
  if (stack.frameworks.length > 0) techLines.push(`- **Frameworks / Libraries**: ${stack.frameworks.join(', ')}`)
  if (stack.testRunners.length > 0) techLines.push(`- **Testing**: ${stack.testRunners.join(', ')}`)
  if (stack.hasDocker) techLines.push('- **Container**: Docker')
  if (stack.hasCi) techLines.push('- **CI/CD**: Configured')

  if (techLines.length > 0) {
    out = replaceSection(out, '## Tech Stack', techLines.join('\n'))
  }

  if (stack.commands.length > 0) {
    const rows = stack.commands.map((c) => `| ${c.action} | \`${c.command}\` |`).join('\n')
    const table = `| Action | Command |\n|--------|---------|\n${rows}`
    out = replaceSection(out, '## Key Commands', table)
  }

  return out
}

function replaceSection(markdown: string, heading: string, replacement: string): string {
  const idx = markdown.indexOf(heading)
  if (idx === -1) return markdown
  const after = idx + heading.length
  const next = markdown.substring(after).match(/\n## /)
  const nextIdx = next ? after + (next.index ?? markdown.length) : markdown.length
  return markdown.substring(0, after) + '\n\n' + replacement.trim() + '\n' + markdown.substring(nextIdx)
}
