import pc from 'picocolors'

export interface LoggerOptions {
  quiet?: boolean
  json?: boolean
}

let quietMode = false
let jsonMode = false

export const DOCS_BASE_URL = 'https://dotai.nbslabs.dev/docs.html'

export function setLoggerOptions(opts: LoggerOptions): void {
  if (opts.quiet !== undefined) quietMode = opts.quiet
  if (opts.json !== undefined) jsonMode = opts.json
}

export function isSilent(): boolean {
  return quietMode || jsonMode
}

export const logger = {
  info: (msg: string) => {
    if (isSilent()) return
    console.log(`  ${pc.cyan('✦')} ${msg}`)
  },

  success: (msg: string) => {
    if (isSilent()) return
    console.log(`  ${pc.green('✓')} ${msg}`)
  },

  warn: (msg: string) => {
    if (jsonMode) return
    console.error(`  ${pc.yellow('⚠')} ${msg}`)
  },

  error: (msg: string, docAnchor?: string) => {
    console.error(`  ${pc.red('✗')} ${msg}`)
    if (docAnchor) {
      console.error(`    ${pc.gray(`Docs: ${DOCS_BASE_URL}#${docAnchor}`)}`)
    }
  },

  dim: (msg: string) => {
    if (isSilent()) return
    console.log(`  ${pc.gray(msg)}`)
  },

  title: (msg: string) => {
    if (isSilent()) return
    console.log(`\n  ${pc.bold(pc.white(msg))}`)
  },

  newline: () => {
    if (isSilent()) return
    console.log()
  },

  plain: (msg: string) => {
    if (isSilent()) return
    console.log(`  ${msg}`)
  },

  table: (rows: string[][]) => {
    if (isSilent()) return
    for (const row of rows) {
      console.log(`  ${row.join('  ')}`)
    }
  },
}
