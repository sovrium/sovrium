/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import {
  fromDtcg,
  isDtcgResolver,
  normaliseSourcePath,
  resolverFileRefs,
} from './dtcg-import-service'
import type { AdapterResult, ImportSource } from './canonical-tokens-service'

const CONTRACTS = join(
  import.meta.dir,
  '../../../../../../../scripts/baselines/design-system-adapters'
)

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

const DTCG = join(CONTRACTS, 'dtcg', '2025.10')

const resolverSource = async (dir: string, entry: string): Promise<ImportSource> => ({
  ...(await folderSource(dir)),
  entry,
})

describe('fromDtcg', () => {
  test('a resolver gives light and dark from its mode modifier', async () => {
    const source = await resolverSource(join(DTCG, 'import-contract'), 'example.resolver.json')
    expect(isDtcgResolver(JSON.parse(source.files[2]?.text ?? '{}'))).toBe(true)
    const result = fromDtcg(source)
    expect(tokensOf(result).get('color.primary')?.value).toEqual(
      expect.objectContaining({ hex: '#171717' })
    )
    expect(tokensOf(result, 'dark').get('color.primary')?.value).toEqual(
      expect.objectContaining({ hex: '#fafafa' })
    )
  })

  test('a resolver whose source is missing is refused naming it', async () => {
    const result = fromDtcg(await resolverSource(DTCG, 'export-sample.resolver.json'))
    expect(result.ok).toBe(false)
    expect(result.ok ? '' : result.error).toContain('foundation/colors.json')
  })

  test('a folder layers the file named for dark over the others', async () => {
    const result = fromDtcg({
      entry: undefined,
      files: [
        { path: 'base.tokens.json', text: '{"color":{"$type":"color","a":{"$value":"#111111"}}}' },
        { path: 'dark.tokens.json', text: '{"color":{"a":{"$value":"#eeeeee"}}}' },
      ],
    })
    expect(tokensOf(result, 'dark').get('color.a')).toEqual(
      expect.objectContaining({ type: 'color', value: '#eeeeee' })
    )
  })

  test('a folder dark mode holds only what the dark file states, aliases resolved through the base', () => {
    const result = fromDtcg({
      entry: undefined,
      files: [
        {
          path: 'base.tokens.json',
          text: '{"color":{"$type":"color","a":{"$value":"#111111"},"b":{"$value":"#222222"}}}',
        },
        { path: 'dark.tokens.json', text: '{"color":{"c":{"$value":"{color.b}"}}}' },
      ],
    })
    const dark = tokensOf(result, 'dark')
    expect([...dark.keys()]).toEqual(['color.c'])
    expect(dark.get('color.c')).toEqual(
      expect.objectContaining({ type: 'color', value: '#222222' })
    )
  })

  test('a resolver dark mode holds only what its dark context states', () => {
    const resolver = {
      resolutionOrder: [{ $ref: '#/sets/base' }, { $ref: '#/modifiers/theme' }],
      sets: { base: { sources: [{ $ref: 'base.json' }] } },
      modifiers: {
        theme: { default: 'light', contexts: { light: [], dark: [{ $ref: 'dark.json' }] } },
      },
    }
    const result = fromDtcg({
      entry: 'sovrium.resolver.json',
      files: [
        { path: 'sovrium.resolver.json', text: JSON.stringify(resolver) },
        {
          path: 'base.json',
          text: '{"color":{"$type":"color","a":{"$value":"#111111"},"b":{"$value":"#222222"}}}',
        },
        { path: 'dark.json', text: '{"color":{"a":{"$value":"#eeeeee"}}}' },
      ],
    })
    expect([...tokensOf(result, 'dark').keys()]).toEqual(['color.a'])
    expect([...tokensOf(result).keys()].toSorted()).toEqual(['color.a', 'color.b'])
  })

  test('one document is the light mode', () => {
    const result = fromDtcg({
      entry: 'a.json',
      files: [{ path: 'a.json', text: '{"x":{"$type":"color","$value":"#000"}}' }],
    })
    expect(result.ok && result.value.dark).toBeUndefined()
  })

  test.each(['2025.10', '2025-10-01', '2025-11-01'])(
    'reads a resolver whatever version spelling it carries (%s)',
    (version) => {
      const resolver = {
        version,
        sets: { base: { sources: [{ $ref: 'base.tokens.json' }] } },
        resolutionOrder: [{ $ref: '#/sets/base' }],
      }
      const result = fromDtcg({
        entry: 'r.resolver.json',
        files: [
          { path: 'r.resolver.json', text: JSON.stringify(resolver) },
          {
            path: 'base.tokens.json',
            text: '{"color":{"$type":"color","a":{"$value":"#111111"}}}',
          },
        ],
      })
      expect(tokensOf(result).get('color.a')?.value).toBe('#111111')
    }
  )
})

describe('resolver references stay inside the source', () => {
  test('normalises a path, and refuses one that climbs out or is absolute', () => {
    expect(normaliseSourcePath('a/./b/../c.json')).toBe('a/c.json')
    expect(normaliseSourcePath('../tokens.json')).toBeUndefined()
    expect(normaliseSourcePath('a/../../tokens.json')).toBeUndefined()
    expect(normaliseSourcePath('/etc/tokens.json')).toBeUndefined()
    expect(normaliseSourcePath('C:/tokens.json')).toBeUndefined()
  })

  test('lists the files a resolver names, never its own pointers or an escape', () => {
    const resolver = {
      resolutionOrder: [{ $ref: '#/sets/base' }, { sources: [{ $ref: './extra.json' }] }],
      sets: { base: { sources: [{ $ref: 'base.json' }, { $ref: '../outside.json' }] } },
      modifiers: { theme: { contexts: { dark: [{ $ref: 'dark/./dark.json' }] } } },
    }
    expect(resolverFileRefs(resolver)).toEqual(['base.json', 'dark/dark.json', 'extra.json'])
  })

  test('a reference above the folder is missing, not clamped onto a same-named file', () => {
    const source: ImportSource = {
      entry: 'tokens.resolver.json',
      files: [
        {
          path: 'tokens.resolver.json',
          text: JSON.stringify({ resolutionOrder: [{ sources: [{ $ref: '../base.json' }] }] }),
        },
        {
          path: 'base.json',
          text: JSON.stringify({ color: { a: { $type: 'color', $value: '#000' } } }),
        },
      ],
    }
    const result: AdapterResult = fromDtcg(source)
    expect(result.ok).toBe(false)
  })
})
