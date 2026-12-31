/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import * as prettier from 'prettier'
import { printConstDeclaration, printString } from './ts-literal'
import { renderTsFragment, renderYamlFragment } from './wire'
import type { LibraryEntry } from '@/library/manifest/define'

/** Prettier's verdict at its default options, as `library add`'s promise reads it. */
const prettierClean = (source: string, filepath: string): Promise<boolean> =>
  prettier.check(source, { filepath })

const asTs = (value: unknown): string => `${printConstDeclaration('fragment', value)}\n`

describe('printString', () => {
  test('prefers double quotes, and single ones when the text holds more double quotes', () => {
    expect(printString('plain')).toBe('"plain"')
    expect(printString("it's")).toBe('"it\'s"')
    expect(printString('say "hi"')).toBe('\'say "hi"\'')
    expect(printString('say "hi", it\'s')).toBe("'say \"hi\", it\\'s'")
  })
})

describe('printConstDeclaration', () => {
  const cases: ReadonlyArray<readonly [string, unknown]> = [
    ['empty object', {}],
    ['flat keys and quoted keys', { a: 1, 'data-testid': 'x', '1': 2, n: null, t: true }],
    [
      'short and long arrays',
      { b: ['a', "it's"], c: ['a'.repeat(26), 'b'.repeat(31), 'c'.repeat(20)] },
    ],
    [
      'nested arrays',
      {
        h: [[1, 2], [3]],
        k: [
          [1, 2],
          [3, 4],
        ],
        e: [],
        o: {},
      },
    ],
    ['array of objects', { g: [{ a: 1 }, { b: [1, 2] }] }],
    ['numbers that fill', { nums: Array.from({ length: 30 }, (_unused, index) => index * 7) }],
    ['long string after a long key', { className: 'x '.repeat(50).trim() }],
    ['long string after a short key', { href: 'x'.repeat(100) }],
    ['string with both quotes', { s: 'say "hi"', u: 'a’b — c → d' }],
  ]
  for (const [name, value] of cases) {
    test(`is what Prettier writes: ${name}`, async () => {
      expect(await prettierClean(asTs(value), 'fragment.ts')).toBe(true)
    })
  }
})

/** Every parameter an entry declares, set to its default or to a stand-in value. */
const sampleParams = (entry: LibraryEntry): Readonly<Record<string, string | number>> =>
  Object.fromEntries(
    entry.params.map((param) => [
      param.name,
      param.default ?? (param.type === 'number' ? 1 : `sample_${param.name}`),
    ])
  )

describe('every shipped library entry', () => {
  test('writes a TypeScript and a YAML fragment Prettier leaves unchanged', async () => {
    const { loadCatalogue, entryForms } = await import('@/library/manifest/catalogue')
    const entries = await loadCatalogue()
    const fragments = entries.flatMap((entry) => {
      const input = { name: entry.slug, params: sampleParams(entry) }
      const built = entry.build(input)
      const forms = entryForms(entry, input).map((form) => ({ id: 1, ...form }))
      return [built, ...forms].map((value) => ({ slug: entry.slug, value }))
    })
    const verdicts = await Promise.all(
      fragments.flatMap(({ slug, value }) => [
        prettierClean(
          renderTsFragment(`sovrium-library: ${slug}@0.0.0`, 'fragment', value),
          `${slug}.ts`
        ).then((clean) => (clean ? [] : [`${slug}.ts`])),
        prettierClean(
          renderYamlFragment(`sovrium-library: ${slug}@0.0.0`, value),
          `${slug}.yaml`
        ).then((clean) => (clean ? [] : [`${slug}.yaml`])),
      ])
    )
    expect(fragments.length).toBeGreaterThan(50)
    expect(verdicts.flat()).toEqual([])
  }, 30_000)
})
