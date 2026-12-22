import { readFile, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import pc from 'picocolors'
import { VERSION } from '../version'
import { isSilent } from './logger'

const CACHE_FILE = join(tmpdir(), 'dotai-update-check.json')
const CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000 // 24 hours

interface UpdateCache {
  checkedAt: number
  latest: string
}

function compareSemver(a: string, b: string): number {
  const pa = a.replace(/^v/, '').split('.').map((n) => parseInt(n, 10) || 0)
  const pb = b.replace(/^v/, '').split('.').map((n) => parseInt(n, 10) || 0)
  for (let i = 0; i < 3; i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0)
  }
  return 0
}

function shouldSkipCheck(): boolean {
  if (isSilent()) return true
  if (VERSION === '0.0.0') return true
  if (process.env.CI || process.env.DOTAI_NO_UPDATE_CHECK === '1') return true
  if (!process.stdout.isTTY) return true
  return false
}

/**
 * Print a subtle notice if the cached check already knows a newer version is available,
 * and kick off a non-blocking background refresh if the cache is older than 24 hours.
 */
export async function checkForUpdates(): Promise<void> {
  if (shouldSkipCheck()) return

  try {
    let cache: UpdateCache | null = null
    try {
      const raw = await readFile(CACHE_FILE, 'utf-8')
      cache = JSON.parse(raw) as UpdateCache
    } catch {
      cache = null
    }

    if (cache && cache.latest && compareSemver(cache.latest, VERSION) > 0) {
      console.error(
        `\n  ${pc.gray(`Update available: ${VERSION} → ${pc.cyan(cache.latest)} — run \`npm i -g @nbslabs/dotai\``)}`
      )
    }

    const isStale = !cache || Date.now() - cache.checkedAt > CHECK_INTERVAL_MS
    if (isStale && typeof fetch === 'function') {
      // Fire-and-forget refresh with tight abort timeout; never blocks CLI exit
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 1500)
      timer.unref()

      fetch('https://registry.npmjs.org/@nbslabs/dotai/latest', {
        signal: controller.signal,
        headers: { accept: 'application/json' },
      })
        .then((res) => (res.ok ? (res.json() as Promise<{ version?: string }>) : null))
        .then(async (data) => {
          clearTimeout(timer)
          if (data?.version) {
            await writeFile(
              CACHE_FILE,
              JSON.stringify({ checkedAt: Date.now(), latest: data.version }),
              'utf-8'
            ).catch(() => {})
          }
        })
        .catch(() => {
          clearTimeout(timer)
        })
    }
  } catch {
    // Never fail a CLI command due to update check
  }
}
