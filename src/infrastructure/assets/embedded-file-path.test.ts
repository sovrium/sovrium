/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import RAW_PAYLOAD from './embedded-changelog.generated.json' with { type: 'file' }
import { embeddedFilePath, embeddedFilePaths } from './embedded-file-path'

describe('embeddedFilePath', () => {
  test('returns the path Bun hands back for a file import', () => {
    const path = embeddedFilePath(RAW_PAYLOAD)
    expect(path.endsWith('.json')).toBe(true)
  })

  test('refuses a value that is not a path', () => {
    expect(() => embeddedFilePath({ releases: [] })).toThrow(TypeError)
  })
})

describe('embeddedFilePaths', () => {
  test('returns a map whose every value is a path', () => {
    expect(embeddedFilePaths({ a: '/$bunfs/root/a.md', b: 'b.md' })).toEqual({
      a: '/$bunfs/root/a.md',
      b: 'b.md',
    })
  })

  test('refuses a map holding anything but paths', () => {
    expect(() => embeddedFilePaths({ a: 'a.md', b: 1 })).toThrow('"b"')
    expect(() => embeddedFilePaths(null)).toThrow(TypeError)
    expect(() => embeddedFilePaths(['a.md'])).toThrow(TypeError)
  })
})
