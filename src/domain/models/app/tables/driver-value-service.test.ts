/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  columnReadsAsDay,
  readDriverValue,
  serializeDriverRow,
  serializeDriverValue,
} from './driver-value-service'

/** A clinic: visits on a day, a patient's first and last visit as MIN/MAX rollups over it. */
const app = {
  tables: [
    {
      name: 'patients',
      fields: [
        { name: 'name', type: 'single-line-text' },
        {
          name: 'visits',
          type: 'relationship',
          relatedTable: 'visits',
          relationType: 'one-to-many',
          foreignKey: 'patient_id',
        },
        {
          name: 'first_visit',
          type: 'rollup',
          relationshipField: 'visits',
          relatedField: 'visited_on',
          aggregation: 'min',
        },
        {
          name: 'visit_count',
          type: 'rollup',
          relationshipField: 'visits',
          relatedField: 'visited_on',
          aggregation: 'count',
        },
        { name: 'checked_in_at', type: 'datetime' },
      ],
    },
    {
      name: 'visits',
      fields: [
        { name: 'patient_id', type: 'relationship', relatedTable: 'patients' },
        { name: 'visited_on', type: 'date' },
      ],
    },
  ],
}

/** PostgreSQL's `date`: UTC midnight, whatever the server's zone. */
const MIDNIGHT_UTC = new Date('2026-01-15T00:00:00.000Z')
const INSTANT = new Date('2026-01-15T22:30:00.000Z')

describe('readDriverValue', () => {
  test('a Date read as a day is its UTC calendar day', () => {
    expect(readDriverValue(MIDNIGHT_UTC, true)).toBe('2026-01-15')
    expect(readDriverValue(INSTANT, true)).toBe('2026-01-15')
  })

  test('a Date read as an instant is its ISO 8601 text', () => {
    expect(readDriverValue(INSTANT, false)).toBe('2026-01-15T22:30:00.000Z')
  })

  test('anything that is not a valid Date passes unchanged', () => {
    const invalid = new Date('not a date')
    expect(readDriverValue('2026-01-15', true)).toBe('2026-01-15')
    expect(readDriverValue(null, true)).toBeNull()
    expect(readDriverValue(3, false)).toBe(3)
    expect(readDriverValue(invalid, true)).toBe(invalid)
  })
})

describe('columnReadsAsDay', () => {
  test('a date field and a MIN/MAX rollup over one read as a day', () => {
    expect(columnReadsAsDay({ app, tableName: 'visits' }, 'visited_on')).toBe(true)
    expect(columnReadsAsDay({ app, tableName: 'patients' }, 'first_visit')).toBe(true)
  })

  test('a count rollup, a datetime and an unknown table do not', () => {
    expect(columnReadsAsDay({ app, tableName: 'patients' }, 'visit_count')).toBe(false)
    expect(columnReadsAsDay({ app, tableName: 'patients' }, 'checked_in_at')).toBe(false)
    expect(columnReadsAsDay({ app, tableName: 'nowhere' }, 'visited_on')).toBe(false)
    expect(columnReadsAsDay(undefined, 'visited_on')).toBe(false)
  })
})

describe('serializeDriverValue', () => {
  test('a rollup over a date reads as the day, a datetime as the instant', () => {
    const schema = { app, tableName: 'patients' }
    expect(serializeDriverValue('first_visit', MIDNIGHT_UTC, schema)).toBe('2026-01-15')
    expect(serializeDriverValue('checked_in_at', INSTANT, schema)).toBe('2026-01-15T22:30:00.000Z')
    expect(serializeDriverValue('name', 'Ana', schema)).toBe('Ana')
  })
})

describe('serializeDriverRow', () => {
  test('every driver Date of a row is read for its column', () => {
    expect(
      serializeDriverRow(
        { name: 'Ana', first_visit: MIDNIGHT_UTC, checked_in_at: INSTANT },
        { app, tableName: 'patients' }
      )
    ).toEqual({
      name: 'Ana',
      first_visit: '2026-01-15',
      checked_in_at: '2026-01-15T22:30:00.000Z',
    })
  })

  test('a row with no Date is handed back as it is', () => {
    const row = { name: 'Ana', first_visit: '2026-01-15' }
    expect(serializeDriverRow(row, { app, tableName: 'patients' })).toBe(row)
  })
})
