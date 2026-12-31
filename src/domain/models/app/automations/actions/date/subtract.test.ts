/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { DateSubtractActionSchema } from './subtract'

describe('DateSubtractActionSchema', () => {
  test('should accept positive duration components', () => {
    const result = Schema.decodeSync(DateSubtractActionSchema)({
      name: 'reminderAt',
      type: 'date',
      operator: 'subtract',
      props: { input: '{{trigger.record.dueDate}}', days: 7 },
    })
    expect(result.props.days).toBe(7)
  })

  test('should carry its own operator literal, distinct from add', () => {
    // The two schemas share their props shape; the discriminator is what
    // routes dispatch, so a copy-paste that left `operator: "add"` here would
    // make every `subtract` silently add.
    const result = Schema.decodeSync(DateSubtractActionSchema)({
      name: 'reminderAt',
      type: 'date',
      operator: 'subtract',
      props: { input: '2026-03-15T09:00:00Z', hours: 2 },
    })
    expect(result.operator).toBe('subtract')
  })

  test('should reject a shift with no duration component', () => {
    expect(() =>
      Schema.decodeSync(DateSubtractActionSchema)({
        name: 'reminderAt',
        type: 'date',
        operator: 'subtract',
        props: { input: '2026-03-15T09:00:00Z' },
      })
    ).toThrow()
  })

  test('should reject an invalid IANA timezone', () => {
    expect(() =>
      Schema.decodeSync(DateSubtractActionSchema)({
        name: 'reminderAt',
        type: 'date',
        operator: 'subtract',
        props: { input: '2026-03-15T09:00:00Z', days: 1, timezone: 'Atlantis/Central' },
      })
    ).toThrow()
  })
})
