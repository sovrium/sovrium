/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { DateAddActionSchema } from './add'

describe('DateAddActionSchema', () => {
  test('should accept a single duration component', () => {
    const result = Schema.decodeSync(DateAddActionSchema)({
      name: 'shiftDue',
      type: 'date',
      operator: 'add',
      props: { input: '{{trigger.record.createdAt}}', days: 7 },
    })
    expect(result.props.days).toBe(7)
  })

  test('should accept several components plus a timezone', () => {
    const result = Schema.decodeSync(DateAddActionSchema)({
      name: 'shiftDue',
      type: 'date',
      operator: 'add',
      props: {
        input: '2026-03-15T09:00:00Z',
        months: 1,
        days: 2,
        hours: 3,
        timezone: 'Europe/Paris',
      },
    })
    expect(result.props.months).toBe(1)
    expect(result.props.timezone).toBe('Europe/Paris')
  })

  test('should reject a shift with no duration component', () => {
    // A misspelled unit key is dropped by the decoder, so the props would
    // arrive empty and the action would silently return its input unchanged.
    expect(() =>
      Schema.decodeSync(DateAddActionSchema)({
        name: 'shiftDue',
        type: 'date',
        operator: 'add',
        props: { input: '2026-03-15T09:00:00Z' },
      })
    ).toThrow()
  })

  test('should reject a fractional duration component', () => {
    expect(() =>
      Schema.decodeSync(DateAddActionSchema)({
        name: 'shiftDue',
        type: 'date',
        operator: 'add',
        props: { input: '2026-03-15T09:00:00Z', days: 1.5 },
      })
    ).toThrow()
  })

  test('should reject an invalid IANA timezone', () => {
    expect(() =>
      Schema.decodeSync(DateAddActionSchema)({
        name: 'shiftDue',
        type: 'date',
        operator: 'add',
        props: { input: '2026-03-15T09:00:00Z', days: 1, timezone: 'Middle/Earth' },
      })
    ).toThrow()
  })
})
