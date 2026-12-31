/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import {
  tokensStudioSingleFileSchema,
  tokensStudioTokenSetSchema,
} from '@/domain/models/api/admin/design-system/adapter-tokens-studio'
import { AppSchema } from '@/domain/models/app'
import { buildDesignSystem } from '@/domain/models/app/design/design-system-service'
import { exportTokensStudio } from './tokens-studio-export'

const CONTRACT = join(
  import.meta.dir,
  '../../../../../../../scripts/baselines/design-system-adapters/tokens-studio/2.13.0/import-contract'
)

/** A config holding exactly the values of the pinned emit sample. */
const SAMPLE_APP = Schema.decodeSync(AppSchema)({
  name: 'sample',
  design: {
    colors: {
      background: '#ffffff',
      foreground: '#0a0a0a',
      primary: '#171717',
      'primary-foreground': '#fafafa',
      border: '#e5e5e5',
    },
    darkColors: {
      background: '#0a0a0a',
      foreground: '#fafafa',
      primary: '#e5e5e5',
      'primary-foreground': '#171717',
      border: '#262626',
    },
    radius: { md: '0.625rem' },
    spacing: { '4': '1rem' },
    typeScale: { families: { sans: { family: 'Geist', fallback: 'system-ui, sans-serif' } } },
  },
})

type Tree = { readonly [key: string]: unknown }

const exported = (): Tree => {
  const [file] = exportTokensStudio({
    light: buildDesignSystem(SAMPLE_APP, 'light'),
    dark: buildDesignSystem(SAMPLE_APP, 'dark'),
  })
  return JSON.parse(file?.content ?? '') as Tree
}

/** `path → token` for every leaf carrying `$value`. */
const flatten = (node: unknown, prefix: readonly string[] = []): ReadonlyMap<string, Tree> => {
  if (node === null || typeof node !== 'object') return new Map()
  const record = node as Tree
  if ('$value' in record) return new Map([[prefix.join('.'), record]])
  return new Map(
    Object.entries(record)
      .filter(([key]) => !key.startsWith('$'))
      .flatMap(([key, child]) => [...flatten(child, [...prefix, key])])
  )
}

/** The reserved entries with one schema, every set with the other. */
const decodeSingleFile = (file: Tree) => {
  const reserved = decodeOrThrow(tokensStudioSingleFileSchema)(file)
  for (const [name, set] of Object.entries(file)) {
    if (!name.startsWith('$')) decodeOrThrow(tokensStudioTokenSetSchema)(set)
  }
  return reserved
}

const readSample = async (file: string): Promise<Tree> =>
  (await Bun.file(join(CONTRACT, file)).json()) as Tree

describe('exportTokensStudio', () => {
  test('the pinned upstream single file and emit sample decode with the Tokens Studio schemas', async () => {
    for (const file of ['single-file.sample.json', 'emit-sample.tokens.json']) {
      const sample = await readSample(file)
      expect(() => decodeSingleFile(sample), file).not.toThrow()
    }
  })

  test('writes one file that decodes with the same schemas', () => {
    const [file] = exportTokensStudio({
      light: buildDesignSystem(SAMPLE_APP, 'light'),
      dark: buildDesignSystem(SAMPLE_APP, 'dark'),
    })
    expect(file?.path).toBe('adapters/tokens-studio/tokens.json')
    decodeSingleFile(exported())
  })

  test('the themes, the set order and the set names are those of the pinned emit sample', async () => {
    const sample = await readSample('emit-sample.tokens.json')
    const emitted = exported()
    expect(emitted['$themes']).toEqual(sample['$themes'])
    expect(emitted['$metadata']).toEqual(sample['$metadata'])
    expect(Object.keys(emitted).filter((key) => !key.startsWith('$'))).toEqual(
      Object.keys(sample).filter((key) => !key.startsWith('$'))
    )
  })

  test('every token of the pinned emit sample is emitted in its set with the same value and type', async () => {
    const sample = await readSample('emit-sample.tokens.json')
    const emitted = exported()
    for (const setName of ['global', 'light', 'dark']) {
      const emittedSet = flatten(emitted[setName])
      for (const [path, token] of flatten(sample[setName])) {
        const actual = emittedSet.get(path)
        expect(actual?.['$type'], `${setName}.${path}`).toBe(token['$type'])
        expect(String(actual?.['$value']).toLowerCase(), `${setName}.${path}`).toBe(
          String(token['$value']).toLowerCase()
        )
      }
    }
  })

  test('each theme selects only sets that exist, and every set is in the order', () => {
    const emitted = exported()
    const reserved = decodeSingleFile(emitted)
    const sets = Object.keys(emitted).filter((key) => !key.startsWith('$'))
    expect(reserved.$themes).toHaveLength(2)
    for (const theme of reserved.$themes) {
      for (const setName of Object.keys(theme.selectedTokenSets)) {
        expect(sets, `${theme.name} selects ${setName}`).toContain(setName)
      }
    }
    for (const set of sets) expect(reserved.$metadata.tokenSetOrder).toContain(set)
  })

  test('the light theme paints the light primary and the dark theme the dark one', () => {
    const emitted = exported()
    const reserved = decodeSingleFile(emitted)
    const painted = (themeName: string): string | undefined => {
      const theme = reserved.$themes.find((candidate) => candidate.name === themeName)
      return reserved.$metadata.tokenSetOrder
        .filter((setName) => theme?.selectedTokenSets[setName] === 'enabled')
        .flatMap((setName) => [...flatten(emitted[setName])])
        .filter(([path, token]) => path === 'primary' && token['$type'] === 'color')
        .map(([, token]) => String(token['$value']))
        .at(-1)
    }
    expect(painted('Light')).toBe('#171717')
    expect(painted('Dark')).toBe('#e5e5e5')
  })

  test('a declared colour role travels as the token description', () => {
    const app = Schema.decodeSync(AppSchema)({
      name: 'roles',
      design: {
        colors: { primary: '#1d4ed8' },
        colorRoles: { primary: { usage: 'Primary call to action fill.' } },
      },
    })
    const [file] = exportTokensStudio({
      light: buildDesignSystem(app, 'light'),
      dark: buildDesignSystem(app, 'dark'),
    })
    const light = JSON.parse(file?.content ?? '') as { light: Tree }
    expect(light.light['primary']).toEqual({
      $value: '#1d4ed8',
      $type: 'color',
      $description: 'Primary call to action fill.',
    })
  })

  test('a translucent colour keeps its opacity as an eight-digit hex', () => {
    const bare = Schema.decodeSync(AppSchema)({ name: 'bare' })
    const files = exportTokensStudio({
      light: buildDesignSystem(bare, 'light'),
      dark: buildDesignSystem(bare, 'dark'),
    })
    const document = JSON.parse(files[0]?.content ?? '{}') as Record<
      string,
      Record<string, { readonly $value?: string }>
    >
    // The platform's default dark border and input are white at 10 % and 40 %.
    expect(document['dark']?.['border']?.$value).toBe('#ffffff1a')
    expect(document['dark']?.['input']?.$value).toBe('#ffffff66')
  })
})
