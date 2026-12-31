/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { FilterActionSchema } from './filter-action'

describe('FilterActionSchema', () => {
  const decode = Schema.decodeUnknownSync(FilterActionSchema)
  const step = {
    name: 'step',
    type: 'filter',
    operator: 'continue',
    props: {
      condition: {
        conditions: [{ field: '{{trigger.data.status}}', operator: 'equals', value: 'active' }],
      },
    },
  }

  test('decodes the continue step', () => {
    const result = decode(step)
    expect(result.type).toBe('filter')
    expect(result.operator).toBe('continue')
  })

  test('refuses any other filter operator — continue is the only one declared', () => {
    expect(() => decode({ ...step, operator: 'skip' })).toThrow('["operator"]')
  })

  test('refuses a step of another action type', () => {
    expect(() => decode({ ...step, type: 'webhook' })).toThrow('["type"]')
  })
})
