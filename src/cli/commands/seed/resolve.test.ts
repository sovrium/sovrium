/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  emptyKeyIndex,
  idOfKey,
  resolveSeedFields,
  withKey,
  withKeys,
  type SeedResolveContext,
} from './resolve'

const context = {
  plan: { tables: [] },
  tables: [
    {
      name: 'articles',
      fields: [
        { name: 'headline', type: 'single-line-text' },
        { name: 'body', type: 'rich-text' },
      ],
    },
  ],
  seedDir: '/seed',
  accounts: new Map(),
  storeAssets: false,
} as unknown as SeedResolveContext

const literal = (value: unknown) => ({ kind: 'literal' as const, value })

describe('resolveSeedFields', () => {
  test('a rich-text value comes out cleaned, a plain text value as typed', async () => {
    const resolved = await resolveSeedFields(
      context,
      emptyKeyIndex,
      {
        headline: literal('<b>Kept as typed</b>'),
        body: literal(
          '<p onclick="track()">Welcome <strong>aboard</strong>.</p><script>x</script>'
        ),
      },
      { table: 'articles', key: 'welcome' }
    )
    expect(resolved.value).toEqual({
      headline: '<b>Kept as typed</b>',
      body: '<p>Welcome <strong>aboard</strong>.</p>',
    })
  })

  test('a row writing no rich-text value is resolved as written', async () => {
    const resolved = await resolveSeedFields(
      context,
      emptyKeyIndex,
      { headline: literal('<i>x</i>') },
      { table: 'articles' }
    )
    expect(resolved.value).toEqual({ headline: '<i>x</i>' })
  })
})

describe('withKeys', () => {
  test('adds every key of a table in one copy, leaving its input as it was', () => {
    const start = withKey(emptyKeyIndex, 'companies', 'acme', 1)
    const next = withKeys(start, 'contacts', [
      ['ada', 1],
      ['bob', '2'],
    ])
    expect(idOfKey(next, 'companies', 'acme')).toBe(1)
    expect(idOfKey(next, 'contacts', 'ada')).toBe(1)
    expect(idOfKey(next, 'contacts', 'bob')).toBe('2')
    expect(idOfKey(start, 'contacts', 'ada')).toBeUndefined()
  })

  test('answers what one withKey per entry answers, a repeated key keeping the last id', () => {
    const entries = [
      ['a', 1],
      ['b', 2],
      ['a', 3],
    ] as const
    const one = entries.reduce((index, [key, id]) => withKey(index, 't', key, id), emptyKeyIndex)
    expect([...withKeys(emptyKeyIndex, 't', entries)]).toEqual([...one])
  })

  test('no entries hand back the index itself', () => {
    expect(withKeys(emptyKeyIndex, 't', [])).toBe(emptyKeyIndex)
  })
})
