/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { DataSortActionSchema } from './sort'

describe('DataSortActionSchema', () => {
  test('should accept input/field/direction props', () => {
    const input = {
      name: 'sortByDate',
      type: 'data',
      operator: 'sort',
      props: { input: '{{trigger.data.records}}', field: 'createdAt', direction: 'desc' },
    }
    const result = Schema.decodeUnknownSync(DataSortActionSchema)(input)
    expect(result.props.field).toBe('createdAt')
    expect(result.props.direction).toBe('desc')
  })

  test('should accept missing direction (defaults applied at runtime)', () => {
    const input = {
      name: 'sortByName',
      type: 'data',
      operator: 'sort',
      props: { input: '{{trigger.data.records}}', field: 'name' },
    }
    const result = Schema.decodeUnknownSync(DataSortActionSchema)(input)
    expect(result.props.direction).toBeUndefined()
  })

  test('should reject invalid direction literal', () => {
    const input = {
      name: 'bad',
      type: 'data',
      operator: 'sort',
      props: { input: '{{trigger.data.records}}', field: 'name', direction: 'sideways' },
    }
    expect(() => Schema.decodeUnknownSync(DataSortActionSchema)(input)).toThrow()
  })
})
