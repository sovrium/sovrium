/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { DateDiffActionSchema } from './diff'

describe('DateDiffActionSchema', () => {
  test('should accept from + to + unit', () => {
    const result = Schema.decodeSync(DateDiffActionSchema)({
      name: 'daysOverdue',
      type: 'date',
      operator: 'diff',
      props: { from: '{{trigger.record.dueDate}}', to: '{{now}}', unit: 'day' },
    })
    expect(result.props.unit).toBe('day')
  })

  test('should accept millisecond, which the boundary operators do not offer', () => {
    const result = Schema.decodeSync(DateDiffActionSchema)({
      name: 'elapsed',
      type: 'date',
      operator: 'diff',
      props: { from: '2026-03-15T09:00:00Z', to: '2026-03-15T09:00:01Z', unit: 'millisecond' },
    })
    expect(result.props.unit).toBe('millisecond')
  })

  test('should reject a PLURAL unit — the vocabulary is singular everywhere', () => {
    // `diff: { unit: "days" }` is the natural thing to type and would be a
    // silent near-miss if the schema accepted both spellings.
    expect(() =>
      Schema.decodeUnknownSync(DateDiffActionSchema)({
        name: 'daysOverdue',
        type: 'date',
        operator: 'diff',
        props: { from: '2026-03-01T00:00:00Z', to: '2026-03-15T00:00:00Z', unit: 'days' },
      })
    ).toThrow()
  })

  test('should reject a missing `to`', () => {
    expect(() =>
      Schema.decodeUnknownSync(DateDiffActionSchema)({
        name: 'daysOverdue',
        type: 'date',
        operator: 'diff',
        props: { from: '2026-03-01T00:00:00Z', unit: 'day' },
      })
    ).toThrow()
  })

  test('should reject an invalid IANA timezone', () => {
    expect(() =>
      Schema.decodeSync(DateDiffActionSchema)({
        name: 'daysOverdue',
        type: 'date',
        operator: 'diff',
        props: {
          from: '2026-03-01T00:00:00Z',
          to: '2026-03-15T00:00:00Z',
          unit: 'day',
          timezone: 'Discworld/AnkhMorpork',
        },
      })
    ).toThrow()
  })
})
