/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'bun:test'
import {
  generateAgentsMd,
  generateClaudePointer,
  MCP_JSON_TEXT,
  SHARED_PART_MARKER,
  writePortableNotes,
} from './portable-notes'

const dirs: string[] = []
const scratch = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'sovrium-portable-notes-'))
  dirs.push(dir)
  return dir
}
afterEach(() => {
  dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true }))
})

const bytes = (text: string): number => Buffer.byteLength(text, 'utf8')
const shared = (text: string): string => text.slice(text.indexOf(SHARED_PART_MARKER))

describe('generateAgentsMd', () => {
  test('opens with the app name, and a template tagline under it', () => {
    expect(generateAgentsMd('harbour', { configFile: 'app.yaml' })).toStartWith(
      `# harbour\n\n${SHARED_PART_MARKER}`
    )
    expect(
      generateAgentsMd('harbour', { configFile: 'app.yaml', tagline: 'Ship on time.\n' })
    ).toStartWith(`# harbour\n\nShip on time.\n\n${SHARED_PART_MARKER}`)
  })

  test('shares one part across scaffolds, with the config file filled in', () => {
    const bare = generateAgentsMd('a', { configFile: 'app.yaml' })
    const template = generateAgentsMd('b', { configFile: 'app.yaml', tagline: 'Tagline.' })
    expect(shared(bare)).toBe(shared(template))
    expect(generateAgentsMd('a', { configFile: 'app.ts' })).toContain('sovrium dev app.ts')
  })

  test('fits 2048 bytes with a long tagline, and names what every turn needs', () => {
    const brief = generateAgentsMd('a-long-app-name', {
      configFile: 'app.yaml',
      tagline: 'x'.repeat(300),
    })
    expect(bytes(brief)).toBeLessThanOrEqual(2048)
    for (const needle of [
      'sovrium dev app.yaml',
      'sovrium validate app.yaml',
      'PRODUCT.md',
      'sovrium-app',
      'sovrium skills',
      'sovrium docs search',
      'sovrium docs config',
      'sovrium add --list',
      'MCP_CONFIG_WRITE',
      'https://sovrium.com/llms.txt',
    ]) {
      expect(brief).toContain(needle)
    }
    expect(brief.split('\n').some((line) => line.includes('sovrium mcp --project .'))).toBe(true)
  })
})

describe('generateClaudePointer', () => {
  test('imports the brief on its first line, under 200 bytes', () => {
    const pointer = generateClaudePointer()
    expect(pointer.split('\n')[0]).toBe('@AGENTS.md')
    expect(pointer).toContain('sovrium')
    expect(bytes(pointer)).toBeLessThan(200)
  })
})

describe('writePortableNotes', () => {
  test('writes the three notes into an empty project', async () => {
    const dir = scratch()
    const written = await writePortableNotes(dir, 'harbour', { configFile: 'app.yaml' })
    expect(written).toEqual([
      join(dir, 'AGENTS.md'),
      join(dir, 'CLAUDE.md'),
      join(dir, '.mcp.json'),
    ])
    expect(JSON.parse(readFileSync(join(dir, '.mcp.json'), 'utf-8'))).toEqual(
      JSON.parse(MCP_JSON_TEXT)
    )
  })

  test('keeps every existing note byte for byte', async () => {
    const dir = scratch()
    writeFileSync(join(dir, 'AGENTS.md'), 'mine\n')
    writeFileSync(join(dir, 'CLAUDE.md'), 'mine too\n')
    writeFileSync(join(dir, '.mcp.json'), '{"mcpServers":{}}\n')
    expect(await writePortableNotes(dir, 'harbour', { configFile: 'app.yaml' })).toEqual([])
    expect(readFileSync(join(dir, 'AGENTS.md'), 'utf-8')).toBe('mine\n')
    expect(readFileSync(join(dir, 'CLAUDE.md'), 'utf-8')).toBe('mine too\n')
    expect(readFileSync(join(dir, '.mcp.json'), 'utf-8')).toBe('{"mcpServers":{}}\n')
  })
})
