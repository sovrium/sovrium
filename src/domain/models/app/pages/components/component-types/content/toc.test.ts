/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { TocTypeLiteral, tocFields } from './toc'

describe('TocTypeLiteral', () => {
  const decode = Schema.decodeUnknownSync(TocTypeLiteral)

  test('should accept "toc"', () => {
    expect(decode('toc')).toBe('toc')
  })

  test('should reject other values', () => {
    expect(() => decode('nav')).toThrow()
  })
})

describe('tocFields', () => {
  test('decodes props, visibility and refuses an invalid visibility', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(tocFields))
    expect(decode({ props: { maxDepth: 3 }, visibility: { when: 'authenticated' } })).toEqual({
      props: { maxDepth: 3 },
      visibility: { when: 'authenticated' },
    })
    expect(() => decode({ visibility: { when: 'sometimes' } })).toThrow('at ["visibility"]["when"]')
  })

  test('drops text content, which it does not carry', () => {
    expect(Schema.decodeUnknownSync(Schema.Struct(tocFields))({ content: 'Contents' })).toEqual({})
  })
})
