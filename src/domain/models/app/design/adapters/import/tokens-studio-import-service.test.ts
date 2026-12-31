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
import {
  tokensStudioSingleFileSchema,
  tokensStudioThemesSchema,
} from '@/domain/models/api/admin/design-system/adapter-tokens-studio'
import {
  fromTokensStudio,
  isTokensStudioDocument,
  isTokensStudioFolder,
} from './tokens-studio-import-service'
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

const STUDIO = join(CONTRACTS, 'tokens-studio', '2.13.0')

describe('fromTokensStudio', () => {
  test('the pinned folder decodes its themes and is detected by them', async () => {
    const source = await folderSource(join(STUDIO, 'export-sample'))
    decodeOrThrow(tokensStudioThemesSchema)(
      JSON.parse(source.files.find((file) => file.path === '$themes.json')?.text ?? '')
    )
    expect(isTokensStudioFolder(source.files.map((file) => file.path))).toBe(true)
  })

  test('imports enabled sets only, aliases resolved through source sets', async () => {
    const result = fromTokensStudio(await folderSource(join(STUDIO, 'export-sample')))
    expect(tokensOf(result).get('theme.background')?.value).toBe('#FAFBFC')
    expect(tokensOf(result, 'dark').get('theme.background')?.value).toBe('#1B1F24')
    expect(tokensOf(result).has('colors.gray.100')).toBe(false)
  })

  test('reports a colour modifier rather than applying it', async () => {
    const result = fromTokensStudio(await folderSource(join(STUDIO, 'export-sample')))
    const kinds = result.ok ? result.value.unmapped.map((entry) => entry.kind) : []
    expect(kinds).toContain('modifier')
  })

  test('resolves a single file across sets, keyed by theme name', async () => {
    const path = join(STUDIO, 'import-contract', 'single-file.sample.json')
    const document: unknown = JSON.parse(await Bun.file(path).text())
    decodeOrThrow(tokensStudioSingleFileSchema)(document)
    expect(isTokensStudioDocument(document)).toBe(true)
    const result = fromTokensStudio(await fileSource(path))
    expect(tokensOf(result).get('gray')?.value).toBe('#2B70E8')
    expect(tokensOf(result, 'dark').get('gray')?.value).toBe('#2B70E8')
  })

  test('places a borderRadius token under radius, read in px', async () => {
    const result = fromTokensStudio(
      await fileSource(join(STUDIO, 'import-contract', 'emit-sample.tokens.json'))
    )
    expect(tokensOf(result).get('radius.md')).toEqual(
      expect.objectContaining({ type: 'dimension', value: '10px' })
    )
  })
})
