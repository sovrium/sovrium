/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { TooltipTypeLiteral, tooltipFields } from './tooltip'

describe('TooltipTypeLiteral', () => {
  test('decodes the literal value "tooltip"', () => {
    const result = Schema.decodeSync(TooltipTypeLiteral)('tooltip')
    expect(result).toBe('tooltip')
  })

  test('rejects invalid values', () => {
    expect(() => Schema.decodeUnknownSync(TooltipTypeLiteral)('other')).toThrow()
  })
})

describe('tooltipFields', () => {
  test('decodes tooltipContent, tooltipDelay, floatingSide and refuses an invalid tooltipContent', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(tooltipFields))
    expect(
      decode({ tooltipContent: 'Copy link', tooltipDelay: 200, floatingSide: 'right' })
    ).toEqual({ tooltipContent: 'Copy link', tooltipDelay: 200, floatingSide: 'right' })
    expect(() => decode({ tooltipContent: 7 })).toThrow('at ["tooltipContent"]')
  })
})
