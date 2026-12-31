/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { COMPRESS_MAX_FILES, compressSourcesOf } from './compress-sources'

describe('compressSourcesOf', () => {
  test('reads a list of keys as it is, from keys or files', () => {
    expect(compressSourcesOf({ keys: ['a/march.txt'] })).toEqual({ keys: ['a/march.txt'] })
    expect(compressSourcesOf({ files: ['a.txt', 'b.txt'] })).toEqual({ keys: ['a.txt', 'b.txt'] })
  })

  test('reads the key of each file an earlier step listed, or a record holds', () => {
    expect(
      compressSourcesOf({
        files: [{ key: 'exports/a.csv' }, { url: '/api/buckets/papers/files/b.pdf' }],
      })
    ).toEqual({ keys: ['exports/a.csv', 'b.pdf'] })
  })

  test('names nothing for no list, or an empty one', () => {
    const none = { keys: [], refusal: 'file.compress requires keys' }
    expect(compressSourcesOf({})).toEqual(none)
    expect(compressSourcesOf({ files: 'a.txt,b.txt' })).toEqual(none)
    expect(compressSourcesOf({ files: [] })).toEqual(none)
  })

  test('refuses the whole list when an item names no file', () => {
    for (const item of [null, undefined, {}, ['b.txt', 'c.txt']]) {
      expect(compressSourcesOf({ files: ['a.txt', item] })).toEqual({
        keys: [],
        refusal: 'file.compress: item 2 of the list names no file',
      })
    }
  })

  test('takes a full list, and refuses one file more', () => {
    const files = Array.from({ length: COMPRESS_MAX_FILES }, (_, index) => `${String(index)}.txt`)
    expect(compressSourcesOf({ files }).keys).toHaveLength(COMPRESS_MAX_FILES)
    expect(compressSourcesOf({ files: [...files, 'more.txt'] })).toEqual({
      keys: [],
      refusal: 'file.compress takes at most 1000 files, and was given 1001',
    })
  })
})
