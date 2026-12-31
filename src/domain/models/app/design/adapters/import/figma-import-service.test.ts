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
import { figmaDtcgDocumentSchema } from '@/domain/models/api/admin/design-system/adapter-figma-dtcg'
import { fromFigma, hasFigmaExtensions } from './figma-import-service'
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

const FIGMA = join(CONTRACTS, 'figma-dtcg', '2026-10-17')

describe('fromFigma', () => {
  test('the pinned native export decodes as the Figma profile and carries its extensions', async () => {
    const document: unknown = JSON.parse(
      await Bun.file(join(FIGMA, 'export-sample.tokens.json')).text()
    )
    decodeOrThrow(figmaDtcgDocumentSchema)(document)
    expect(hasFigmaExtensions(document)).toBe(true)
  })

  test('one file is the light mode, aliases resolved', async () => {
    const result = fromFigma(await fileSource(join(FIGMA, 'import-contract.tokens.json')))
    expect(result.ok && result.value.dark).toBeUndefined()
    expect(tokensOf(result).get('danger')?.value).toEqual(tokensOf(result).get('red')?.value)
  })

  test('in a folder, the file named for dark is the dark mode', async () => {
    const files = await Promise.all(
      ['light', 'dark'].map(async (mode) => ({
        path: `${mode === 'dark' ? 'Dark' : 'Light'}.tokens.json`,
        text: await Bun.file(join(FIGMA, `emit-profile.${mode}.tokens.json`)).text(),
      }))
    )
    const result = fromFigma({ entry: undefined, files })
    expect(tokensOf(result, 'dark').get('color.primary')).toBeDefined()
    expect(tokensOf(result).get('radius.md')?.value).toEqual({ value: 10, unit: 'px' })
  })

  test('refuses a folder holding no variables file', () => {
    expect(fromFigma({ entry: undefined, files: [] }).ok).toBe(false)
  })

  test('reads the pinned folder of profile files', async () => {
    expect(fromFigma(await folderSource(FIGMA)).ok).toBe(true)
  })
})
