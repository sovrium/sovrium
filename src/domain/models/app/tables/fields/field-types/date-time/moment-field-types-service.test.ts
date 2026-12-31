/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  isMomentFieldType,
  MOMENT_FIELD_TYPES,
  momentFieldReader,
} from './moment-field-types-service'

describe('MOMENT_FIELD_TYPES', () => {
  test('holds datetime and the three stamps, and no day or time type', () => {
    expect([...MOMENT_FIELD_TYPES].toSorted()).toEqual([
      'created-at',
      'datetime',
      'deleted-at',
      'updated-at',
    ])
    expect(isMomentFieldType('date')).toBe(false)
    expect(isMomentFieldType('time')).toBe(false)
    expect(isMomentFieldType(undefined)).toBe(false)
  })
})

const copying = (name: string, relatedField: string) => ({
  ...{ name, type: 'lookup', relationshipField: 'meeting', relatedField },
})

const giving = (name: string, resultType: string) => ({ name, type: 'formula', resultType })

describe('momentFieldReader', () => {
  test('reads the type of the named field', () => {
    const readsMoment = momentFieldReader(
      [
        { name: 'due_on', type: 'date' },
        { name: 'checked_at', type: 'datetime' },
        { name: 'created_at', type: 'created-at' },
      ],
      undefined
    )
    expect(readsMoment('checked_at')).toBe(true)
    expect(readsMoment('created_at')).toBe(true)
    expect(readsMoment('due_on')).toBe(false)
    expect(readsMoment('unknown')).toBe(false)
  })

  test('reads a lookup as the field it copies', () => {
    const meetings = {
      name: 'meetings',
      fields: [
        { name: 'starts_at', type: 'datetime' },
        { name: 'day', type: 'date' },
      ],
    }
    const fields = [
      { name: 'meeting', type: 'relationship', relatedTable: 'meetings' },
      copying('meeting_at', 'starts_at'),
      copying('meeting_day', 'day'),
    ]
    const readsMoment = momentFieldReader(fields, [meetings])
    expect(readsMoment('meeting_at')).toBe(true)
    expect(readsMoment('meeting_day')).toBe(false)
  })

  test('reads a formula as what it gives', () => {
    const readsMoment = momentFieldReader(
      [giving('ends_at', 'datetime'), giving('ends_on', 'date')],
      undefined
    )
    expect(readsMoment('ends_at')).toBe(true)
    expect(readsMoment('ends_on')).toBe(false)
  })

  test('reads no field as a moment without fields', () => {
    expect(momentFieldReader(undefined, undefined)('checked_at')).toBe(false)
  })
})
