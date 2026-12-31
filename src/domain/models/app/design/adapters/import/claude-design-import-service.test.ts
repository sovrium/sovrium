/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readdirSync } from 'node:fs'
import { basename, join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { claudeDesignTokensSchema } from '@/domain/models/api/admin/design-system/adapter-claude-design-tokens'
import { fromClaudeDesign, isClaudeDesignTokens } from './claude-design-import-service'
import type { AdapterResult, ImportSource } from './canonical-tokens-service'

const CONTRACTS = join(
  import.meta.dir,
  '../../../../../../../scripts/baselines/design-system-adapters'
)

const fileSource = async (path: string): Promise<ImportSource> => ({
  entry: basename(path),
  files: [{ path: basename(path), text: await Bun.file(path).text() }],
})

const folderSource = async (dir: string): Promise<ImportSource> => {
  const paths = readdirSync(dir, { recursive: true, encoding: 'utf-8' })
    .filter((path) => /\.(?:json|css)$/.test(path))
    .toSorted()
  return {
    entry: undefined,
    files: await Promise.all(
      paths.map(async (path) => ({ path, text: await Bun.file(join(dir, path)).text() }))
    ),
  }
}

const tokensOf = (result: AdapterResult, mode: 'light' | 'dark' = 'light') =>
  result.ok
    ? new Map((result.value[mode] ?? []).map((token) => [token.path.join('.'), token]))
    : new Map()

const SAMPLE = join(CONTRACTS, 'claude-design', '0.2.47', 'export-sample.tokens.json')

describe('fromClaudeDesign', () => {
  test('the pinned export sample decodes as the contract and is detected', async () => {
    const document: unknown = JSON.parse(await Bun.file(SAMPLE).text())
    decodeOrThrow(claudeDesignTokensSchema)(document)
    expect(isClaudeDesignTokens(document)).toBe(true)
  })

  test('reads light and dark, resolves aliases and drops the space- and radius- prefixes', async () => {
    const result = fromClaudeDesign(await fileSource(SAMPLE))
    expect(result.ok).toBe(true)
    expect(tokensOf(result).get('color.surface')?.value).toBe('#f4f5f7')
    expect(tokensOf(result, 'dark').get('color.surface')?.value).toBe('#141619')
    expect(tokensOf(result).get('color.focus')?.value).toBe('#14171b')
    expect(tokensOf(result).get('spacing.4')?.value).toBe('16px')
    expect(tokensOf(result).get('radius.md')?.value).toBe('6px')
  })

  test('reports the third theme and the families with no design key', async () => {
    const result = fromClaudeDesign(await fileSource(SAMPLE))
    const left = result.ok
      ? result.value.unmapped.map((entry) => `${entry.kind}:${entry.token}`)
      : []
    expect(left).toContain('mode:high-contrast')
    expect(left).toContain('family:size.control')
    expect(left).toContain('family:shadow.shadow-sm')
  })

  test('refuses a file with no colour token list', () => {
    const result = fromClaudeDesign({ entry: 'a.json', files: [{ path: 'a.json', text: '{}' }] })
    expect(result.ok).toBe(false)
  })

  test('reads a project folder through its tokens.json', async () => {
    const result = fromClaudeDesign(await folderSource(join(CONTRACTS, 'claude-design', '0.2.47')))
    expect(result.ok).toBe(true)
  })
})
