import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, rm, mkdir, writeFile, readFile } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import { KnowledgeMcpServer, assertSafeSubpath, validateModuleName } from '../src/core/knowledge/mcp'
import { VERSION } from '../src/version'

describe('KnowledgeMcpServer', () => {
  let tmpDir: string
  let knowledgePath: string
  let server: KnowledgeMcpServer

  beforeEach(async () => {
    tmpDir = await mkdtemp(join(tmpdir(), 'dotai-test-mcp-'))
    knowledgePath = join(tmpDir, '.ai', 'knowledge')
    await mkdir(join(knowledgePath, 'modules'), { recursive: true })
    server = new KnowledgeMcpServer(knowledgePath, tmpDir, '.ai')
  })

  afterEach(async () => {
    await rm(tmpDir, { recursive: true, force: true })
  })

  describe('protocol & metadata', () => {
    it('echoes client protocolVersion and reports package VERSION', async () => {
      const res = await server.handleRequest({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-03-26' },
      })

      expect(res?.error).toBeUndefined()
      const result = res?.result as { protocolVersion: string; serverInfo: { version: string } }
      expect(result.protocolVersion).toBe('2025-03-26')
      expect(result.serverInfo.version).toBe(VERSION)
    })

    it('handles ping method', async () => {
      const res = await server.handleRequest({ jsonrpc: '2.0', id: 2, method: 'ping' })
      expect(res?.result).toEqual({})
    })

    it('exposes codingConventions in knowledge_populate_ai_md schema', async () => {
      const res = await server.handleRequest({ jsonrpc: '2.0', id: 3, method: 'tools/list' })
      const tools = (res?.result as { tools: { name: string; inputSchema: { properties: Record<string, unknown> } }[] }).tools
      const populate = tools.find((t) => t.name === 'knowledge_populate_ai_md')
      expect(populate?.inputSchema.properties).toHaveProperty('codingConventions')
    })
  })

  describe('path traversal protection', () => {
    it('rejects traversal in validateModuleName', () => {
      expect(() => validateModuleName('../../../etc/passwd')).toThrow()
      expect(() => validateModuleName('foo/bar')).toThrow()
      expect(() => validateModuleName('foo\\bar')).toThrow()
      expect(() => validateModuleName('')).toThrow()
      expect(validateModuleName('auth-service')).toBe('auth-service')
    })

    it('rejects escaping paths in assertSafeSubpath', () => {
      expect(() => assertSafeSubpath(tmpDir, join(tmpDir, '..', 'outside.txt'))).toThrow()
      expect(assertSafeSubpath(tmpDir, join(tmpDir, 'src', 'index.ts'))).toContain('index.ts')
    })

    it('blocks traversal in knowledge_append module', async () => {
      const res = await server.handleRequest({
        jsonrpc: '2.0',
        id: 10,
        method: 'tools/call',
        params: {
          name: 'knowledge_append',
          arguments: { module: '../../escaped', finding: 'malicious write' },
        },
      })
      expect(res?.error).toBeDefined()
      expect(res?.error?.message).toMatch(/Invalid module name/i)
    })

    it('blocks traversal in knowledge_get_module', async () => {
      const res = await server.handleRequest({
        jsonrpc: '2.0',
        id: 11,
        method: 'tools/call',
        params: {
          name: 'knowledge_get_module',
          arguments: { name: '../gotchas' },
        },
      })
      expect(res?.error).toBeDefined()
    })

    it('blocks traversal in knowledge_explore', async () => {
      const res = await server.handleRequest({
        jsonrpc: '2.0',
        id: 12,
        method: 'tools/call',
        params: {
          name: 'knowledge_explore',
          arguments: { path: '../../' },
        },
      })
      expect(res?.error).toBeDefined()
      expect(res?.error?.message).toMatch(/Access denied/i)
    })
  })

  describe('knowledge_append & changelog & .gitignore-aware explore', () => {
    it('appends findings and prepends to changelog.md for knowledge_recent_changes', async () => {
      const appendRes = await server.handleRequest({
        jsonrpc: '2.0',
        id: 20,
        method: 'tools/call',
        params: {
          name: 'knowledge_append',
          arguments: { target: 'gotchas', finding: 'Always call close() after opening DB', agent: 'claude' },
        },
      })
      expect(appendRes?.error).toBeUndefined()

      const gotchas = await readFile(join(knowledgePath, 'gotchas.md'), 'utf-8')
      expect(gotchas).toContain('Always call close()')

      const recentRes = await server.handleRequest({
        jsonrpc: '2.0',
        id: 21,
        method: 'tools/call',
        params: { name: 'knowledge_recent_changes', arguments: { limit: 5 } },
      })
      const text = (recentRes?.result as { content: { text: string }[] }).content[0].text
      expect(text).toContain('Always call close()')
    })

    it('respects .gitignore during knowledge_explore', async () => {
      await mkdir(join(tmpDir, 'src'), { recursive: true })
      await mkdir(join(tmpDir, 'ignored-dir'), { recursive: true })
      await writeFile(join(tmpDir, '.gitignore'), 'ignored-dir/\nsecret.ts\n')
      await writeFile(join(tmpDir, 'src', 'app.ts'), 'export const app = 1\n')
      await writeFile(join(tmpDir, 'src', 'secret.ts'), 'export const secret = "nope"\n')
      await writeFile(join(tmpDir, 'ignored-dir', 'skip.ts'), 'export const skip = 1\n')

      const res = await server.handleRequest({
        jsonrpc: '2.0',
        id: 30,
        method: 'tools/call',
        params: { name: 'knowledge_explore', arguments: {} },
      })
      const text = (res?.result as { content: { text: string }[] }).content[0].text
      expect(text).toContain('src/app.ts')
      expect(text).not.toContain('secret.ts')
      expect(text).not.toContain('ignored-dir/skip.ts')
    })
  })
})
