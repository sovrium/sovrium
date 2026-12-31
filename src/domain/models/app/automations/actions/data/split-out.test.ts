/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { DataSplitOutActionSchema } from './split-out'

const decode = Schema.decodeUnknownSync(DataSplitOutActionSchema)

const eachLine = (props: Record<string, unknown>) => ({
  name: 'eachLine',
  type: 'data',
  operator: 'splitOut',
  props: { input: '{{trigger.data.body.orders}}', field: 'lines', ...props },
})

describe('DataSplitOutActionSchema', () => {
  test('should accept a dot path, a name, a keep list and a bound', () => {
    const action = decode(
      eachLine({ field: 'order.lines', as: 'line', keep: ['reference'], maxItems: 500 })
    )
    expect(action.props.as).toBe('line')
    expect(action.props.keep).toEqual(['reference'])
  })

  test('should accept keep all and keep none', () => {
    expect(decode(eachLine({ keep: 'all' })).props.keep).toBe('all')
    expect(decode(eachLine({ keep: 'none' })).props.keep).toBe('none')
  })

  test('should refuse a built-in object property as the element name', () => {
    for (const as of ['__proto__', 'constructor', 'prototype']) {
      expect(() => decode(eachLine({ as }))).toThrow()
    }
  })

  test('should refuse a path that is not a dot path and a bound outside its range', () => {
    expect(() => decode(eachLine({ field: 'lines[0]' }))).toThrow()
    expect(() => decode(eachLine({ maxItems: 100_001 }))).toThrow()
  })
})
