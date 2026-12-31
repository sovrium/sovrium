/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { FilterContinueActionSchema } from './continue'

describe('FilterContinueActionSchema', () => {
  test('should accept valid filter continue action', () => {
    const input = {
      name: 'checkStatus',
      type: 'filter',
      operator: 'continue',
      props: {
        condition: {
          conditions: [{ field: '{{trigger.data.status}}', operator: 'equals', value: 'active' }],
        },
      },
    }
    const result = Schema.decodeUnknownSync(FilterContinueActionSchema)(input)
    expect(result.type).toBe('filter')
    expect(result.operator).toBe('continue')
  })

  test('should accept with onFalse stop', () => {
    const input = {
      name: 'guard',
      type: 'filter',
      operator: 'continue',
      props: {
        condition: {
          conditions: [{ field: '{{trigger.data.role}}', operator: 'equals', value: 'admin' }],
        },
        onFalse: 'stop',
      },
    }
    const result = Schema.decodeUnknownSync(FilterContinueActionSchema)(input)
    expect(result.props.onFalse).toBe('stop')
  })

  test('should accept with onFalse skip', () => {
    const input = {
      name: 'optional',
      type: 'filter',
      operator: 'continue',
      props: {
        condition: {
          conditions: [{ field: '{{trigger.data.email}}', operator: 'isNotEmpty' }],
        },
        onFalse: 'skip',
      },
    }
    const result = Schema.decodeUnknownSync(FilterContinueActionSchema)(input)
    expect(result.props.onFalse).toBe('skip')
  })

  test('should reject missing condition', () => {
    const input = {
      name: 'bad',
      type: 'filter',
      operator: 'continue',
      props: {},
    }
    expect(() => Schema.decodeUnknownSync(FilterContinueActionSchema)(input)).toThrow()
  })

  test('should reject invalid onFalse value', () => {
    const input = {
      name: 'bad',
      type: 'filter',
      operator: 'continue',
      props: {
        condition: {
          conditions: [{ field: 'x', operator: 'equals', value: 'y' }],
        },
        onFalse: 'retry',
      },
    }
    expect(() => Schema.decodeUnknownSync(FilterContinueActionSchema)(input)).toThrow()
  })
})
