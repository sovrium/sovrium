/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { CollapsibleTypeLiteral, collapsibleFields } from './collapsible'

describe('collapsible', () => {
  const decode = Schema.decodeUnknownSync(Schema.Struct(collapsibleFields))

  test('the literal is collapsible', () => {
    expect(Schema.decodeSync(CollapsibleTypeLiteral)('collapsible')).toBe('collapsible')
  })

  test('triggerLabel is required and non-empty', () => {
    expect(() => decode({})).toThrow()
    expect(() => decode({ triggerLabel: '' })).toThrow()
    expect(decode({ triggerLabel: 'More' }).triggerLabel).toBe('More')
  })

  test('defaultOpen and hydrate are optional booleans', () => {
    expect(decode({ triggerLabel: 'More', defaultOpen: true, hydrate: true })).toEqual({
      triggerLabel: 'More',
      defaultOpen: true,
      hydrate: true,
    })
    expect(() => decode({ triggerLabel: 'More', hydrate: 'yes' })).toThrow()
  })
})
