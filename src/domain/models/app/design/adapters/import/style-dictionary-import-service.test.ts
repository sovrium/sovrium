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
import { styleDictionaryConfigSchema } from '@/domain/models/api/admin/design-system/adapter-style-dictionary'
import { fromStyleDictionary } from './style-dictionary-import-service'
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

const SD = join(CONTRACTS, 'style-dictionary', '5.7.0')

describe('fromStyleDictionary', () => {
  test('the pinned config decodes as the contract', async () => {
    const config = decodeOrThrow(styleDictionaryConfigSchema)(
      JSON.parse(await Bun.file(join(SD, 'import-contract', 'config.upstream.json')).text())
    )
    expect(config.source).toEqual(['tokens/**/*.json'])
  })

  test('reads the legacy value/type tree as light only', async () => {
    const result = fromStyleDictionary(
      await fileSource(join(SD, 'export-sample-legacy', 'tokens.json'))
    )
    expect(result.ok && result.value.dark).toBeUndefined()
    expect(tokensOf(result).get('colors.font.inverse.base')?.value).toBe('#ffffff')
  })

  test('reads a DTCG folder, a group type typing its tokens', async () => {
    const result = fromStyleDictionary(await folderSource(join(SD, 'export-sample-dtcg', 'tokens')))
    expect(tokensOf(result).get('colors.orange.500')).toEqual(
      expect.objectContaining({ type: 'color', value: '#ed8936' })
    )
    expect(tokensOf(result).get('dimensions.4')?.type).toBe('dimension')
  })

  test('refuses a tree holding no token', () => {
    expect(
      fromStyleDictionary({ entry: 'a.json', files: [{ path: 'a.json', text: '{}' }] }).ok
    ).toBe(false)
  })
})
