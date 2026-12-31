/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { PageSourceSchema } from './source'

describe('PageSourceSchema', () => {
  const decode = Schema.decodeUnknownSync(PageSourceSchema)

  test('decodes a valid page source', () => {
    const result = decode({ file: 'content/about.md' })
    expect(result.file).toBe('content/about.md')
  })

  test('rejects missing file', () => {
    expect(() => decode({})).toThrow()
  })

  test('rejects empty file string', () => {
    expect(() => decode({ file: '' })).toThrow()
  })
})
