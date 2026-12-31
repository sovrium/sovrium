/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ContextMenuTypeLiteral, contextMenuFields } from './context-menu'

describe('ContextMenuTypeLiteral', () => {
  test('decodes the literal value "context-menu"', () => {
    const result = Schema.decodeSync(ContextMenuTypeLiteral)('context-menu')
    expect(result).toBe('context-menu')
  })

  test('rejects invalid values', () => {
    expect(() => Schema.decodeUnknownSync(ContextMenuTypeLiteral)('other')).toThrow()
  })
})

describe('contextMenuFields', () => {
  test('decodes visibility and refuses an invalid visibility', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(contextMenuFields))
    expect(decode({ visibility: { when: 'authenticated' } })).toEqual({
      visibility: { when: 'authenticated' },
    })
    expect(() => decode({ visibility: { when: 'sometimes' } })).toThrow('at ["visibility"]["when"]')
  })
})
