/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { Schema } from 'effect'
import { CreatedAtFieldSchema } from './created-at-field'
import { DateTimeFieldSchema } from './datetime-field'
import { DeletedAtFieldSchema } from './deleted-at-field'
import { MomentDisplayFields } from './moment-display-fields'
import { UpdatedAtFieldSchema } from './updated-at-field'

const MOMENT_SCHEMAS = [
  ['datetime', DateTimeFieldSchema],
  ['created-at', CreatedAtFieldSchema],
  ['updated-at', UpdatedAtFieldSchema],
  ['deleted-at', DeletedAtFieldSchema],
] as const

describe('MomentDisplayFields', () => {
  test('names the five display options of a moment, and not the legacy lower-case timezone', () => {
    expect(Object.keys(MomentDisplayFields).toSorted()).toEqual([
      'dateFormat',
      'format',
      'timeFormat',
      'timeZone',
      'weekday',
    ])
  })

  for (const [type, schema] of MOMENT_SCHEMAS) {
    test(`a ${type} field accepts every display option, with the meaning it has on datetime`, () => {
      // Given: a moment field read in Paris, on a 24-hour clock, with European dates
      const field = {
        id: 9,
        name: 'stamp',
        type,
        timeZone: 'Europe/Paris',
        dateFormat: 'European',
        timeFormat: '24-hour',
        weekday: 'short',
        format: 'd MMMM yyyy, HH:mm',
      }

      // When / Then: it decodes unchanged
      expect(Schema.decodeSync(schema as Schema.Codec<unknown>)(field)).toEqual(field)
    })

    test(`a ${type} field refuses a date format outside US, European and ISO`, () => {
      expect(() =>
        Schema.decodeSync(schema as Schema.Codec<unknown>)({
          id: 9,
          name: 'stamp',
          type,
          dateFormat: 'Japanese',
        })
      ).toThrow()
    })

    test(`a ${type} field declaring no display option decodes as before`, () => {
      const field = { id: 9, name: 'stamp', type }
      expect(Schema.decodeSync(schema as Schema.Codec<unknown>)(field)).toEqual(field)
    })
  }

  test('the legacy lower-case timezone stays a datetime option only', () => {
    const decoded = Schema.decodeUnknownSync(CreatedAtFieldSchema)({
      id: 9,
      name: 'created_at',
      type: 'created-at',
      timezone: 'Europe/Paris',
    })
    expect(decoded).not.toHaveProperty('timezone')
  })
})
