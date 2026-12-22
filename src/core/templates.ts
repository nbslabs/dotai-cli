import { readFileSync, existsSync } from 'fs'
import { join } from 'path'

let cachedTemplatesDir: string | null = null
const templateCache = new Map<string, string>()

/**
 * Locate the `templates/` directory whether running from `dist/index.js`
 * (production build) or `src/core/templates.ts` (vitest / tsx).
 */
export function getTemplatesDir(): string {
  if (cachedTemplatesDir) return cachedTemplatesDir

  const candidates = [
    join(__dirname, '..', 'templates'),
    join(__dirname, '..', '..', 'templates'),
    join(process.cwd(), 'templates'),
  ]

  for (const dir of candidates) {
    if (existsSync(join(dir, 'AI.md'))) {
      cachedTemplatesDir = dir
      return dir
    }
  }

  throw new Error(`Could not locate dotai templates directory (checked: ${candidates.join(', ')})`)
}

/**
 * Load a template file relative to `templates/` and optionally interpolate `{{var}}` placeholders.
 */
export function loadTemplate(relPath: string, vars?: Record<string, string>): string {
  let raw = templateCache.get(relPath)
  if (raw === undefined) {
    const fullPath = join(getTemplatesDir(), relPath)
    raw = readFileSync(fullPath, 'utf-8')
    templateCache.set(relPath, raw)
  }

  if (!vars) return raw

  return raw.replace(/\{\{(\w+)\}\}/g, (match, key: string) => {
    return key in vars ? vars[key] : match
  })
}
