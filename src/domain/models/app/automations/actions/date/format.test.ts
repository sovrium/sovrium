/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { DateFormatActionSchema } from './format'

describe('DateFormatActionSchema', () => {
  test('should accept minimal input (input + pattern)', () => {
    const result = Schema.decodeSync(DateFormatActionSchema)({
      name: 'renderDate',
      type: 'date',
      operator: 'format',
      props: { input: '{{trigger.record.createdAt}}', pattern: 'yyyy-MM-dd' },
    })
    expect(result.props.pattern).toBe('yyyy-MM-dd')
    expect(result.props.timezone).toBeUndefined()
  })

  test('should accept timezone and locale', () => {
    const result = Schema.decodeSync(DateFormatActionSchema)({
      name: 'renderDate',
      type: 'date',
      operator: 'format',
      props: {
        input: '2026-03-15T09:00:00Z',
        pattern: 'EEEE d MMMM yyyy',
        timezone: 'Europe/Paris',
        locale: 'fr-FR',
      },
    })
    expect(result.props.timezone).toBe('Europe/Paris')
    expect(result.props.locale).toBe('fr-FR')
  })

  test('should reject an invalid IANA timezone at decode time', () => {
    expect(() =>
      Schema.decodeSync(DateFormatActionSchema)({
        name: 'renderDate',
        type: 'date',
        operator: 'format',
        props: {
          input: '2026-03-15T09:00:00Z',
          pattern: 'yyyy-MM-dd',
          timezone: 'Mars/Olympus_Mons',
        },
      })
    ).toThrow()
  })

  test('should reject a missing pattern', () => {
    expect(() =>
      Schema.decodeUnknownSync(DateFormatActionSchema)({
        name: 'renderDate',
        type: 'date',
        operator: 'format',
        props: { input: '2026-03-15T09:00:00Z' },
      })
    ).toThrow()
  })
})
