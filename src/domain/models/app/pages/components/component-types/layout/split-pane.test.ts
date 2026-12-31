/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { SplitPaneTypeLiteral, SplitPaneOrientationSchema, splitPaneFields } from './split-pane'

describe('resizable', () => {
  test('SplitPaneTypeLiteral decodes "resizable"', () => {
    const decode = Schema.decodeUnknownSync(SplitPaneTypeLiteral)
    expect(decode('resizable')).toBe('resizable')
  })

  test('SplitPaneTypeLiteral rejects invalid value', () => {
    const decode = Schema.decodeUnknownSync(SplitPaneTypeLiteral)
    expect(() => decode('invalid')).toThrow()
  })

  test('SplitPaneOrientationSchema decodes horizontal and vertical', () => {
    const decode = Schema.decodeUnknownSync(SplitPaneOrientationSchema)
    expect(decode('horizontal')).toBe('horizontal')
    expect(decode('vertical')).toBe('vertical')
  })

  test('SplitPaneOrientationSchema rejects an unknown orientation', () => {
    const decode = Schema.decodeUnknownSync(SplitPaneOrientationSchema)
    expect(() => decode('diagonal')).toThrow()
  })

  test('splitPaneFields exposes the layout-specific properties', () => {
    expect('props' in splitPaneFields).toBe(true)
    expect('orientation' in splitPaneFields).toBe(true)
    expect('defaultRatio' in splitPaneFields).toBe(true)
    expect('minSize' in splitPaneFields).toBe(true)
    expect('maxSize' in splitPaneFields).toBe(true)
  })

  test('defaultRatio rejects ratios outside the open interval (0, 1)', () => {
    const schema = Schema.Struct({ defaultRatio: splitPaneFields.defaultRatio })
    const decode = Schema.decodeUnknownSync(schema)
    expect(decode({ defaultRatio: 0.6 }).defaultRatio).toBe(0.6)
    expect(() => decode({ defaultRatio: 0 })).toThrow()
    expect(() => decode({ defaultRatio: 1 })).toThrow()
  })
})
