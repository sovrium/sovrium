/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  RENAMED_SOURCE_ID_FIELD,
  sectionFields,
  todoOf,
  unmappedOf,
  type Decided,
} from './table-report-service'

const mapped = { type: 'single-line-text', settings: {}, outcome: 'mapped', seeded: true } as const

const decided: Decided = {
  table: { sourceId: 'tblT', name: 'Invented tasks', views: [], records: [], fields: [] },
  name: 'invented_tasks_3f9a07c2',
  shortenedFrom: 'invented_tasks_with_a_name_long_enough_to_be_cut',
  rows: [
    {
      field: { sourceId: 'f1', name: 'Long header', sourceType: 'singleLineText' },
      name: 'long_header_cut_1a2b3c4d',
      shortenedFrom: 'long_header_in_full',
      decision: mapped,
    },
    {
      field: { sourceId: 'f2', name: 'source_id', sourceType: 'singleLineText' },
      name: RENAMED_SOURCE_ID_FIELD,
      decision: mapped,
    },
    {
      field: { sourceId: 'f3', name: 'Mood', sourceType: 'aiText' },
      name: 'mood',
      decision: {
        type: 'long-text',
        settings: {},
        outcome: 'unmapped',
        reason: 'No match.',
        seeded: true,
      },
    },
    {
      field: { sourceId: 'f4', name: 'Total', sourceType: 'formula' },
      name: 'total',
      decision: {
        ...mapped,
        outcome: 'degraded',
        todo: { original: 'SUM(1)', reason: 'Not translated.' },
      },
    },
  ],
}

describe('unmappedOf', () => {
  const unmapped = unmappedOf(decided)

  test('reports a field kept as text, with its fallback', () => {
    expect(unmapped).toContainEqual(
      expect.objectContaining({ kind: 'field-type', reason: 'No match.', fallback: 'long-text' })
    )
  })

  test('reports a renamed source_id field', () => {
    expect(unmapped).toContainEqual(
      expect.objectContaining({ kind: 'other', fallback: RENAMED_SOURCE_ID_FIELD })
    )
  })

  test('reports every name cut to fit, field and table, with the full name', () => {
    const cut = unmapped.filter((item) => item.reason.includes('63 characters'))
    expect(cut.map((item) => item.fallback)).toEqual([
      'long_header_cut_1a2b3c4d',
      'invented_tasks_3f9a07c2',
    ])
    expect(cut[1]).toMatchObject({ source: 'Invented tasks' })
    expect(cut[0]?.reason).toContain('"long_header_in_full"')
  })
})

/** The refused-value note for a `time` column, given its value and record key. */
const noteFor = (value: string, record: string) =>
  unmappedOf({
    table: { sourceId: 'visits', name: 'visits', views: [], records: [], fields: [] },
    name: 'visits',
    rows: [
      {
        field: {
          sourceId: 'col3',
          name: 'Opens',
          sourceType: 'text',
          refusedValue: { kind: 'time', value, record },
        },
        name: 'opens',
        decision: mapped,
      },
    ],
  })[0]?.reason ?? ''

describe('unmappedOf: a column text because of a refused value', () => {
  test('names the column, the type it would have had and the first value at fault with its row', () => {
    const notes = unmappedOf({
      table: { sourceId: 'visits', name: 'visits', views: [], records: [], fields: [] },
      name: 'visits',
      rows: [
        {
          field: {
            sourceId: 'col3',
            name: 'Badge printed',
            sourceType: 'text',
            refusedValue: { kind: 'datetime', value: '0000-01-01 10:00', record: 'row-3' },
          },
          name: 'badge_printed',
          decision: mapped,
        },
        {
          field: { sourceId: 'col2', name: 'Arrived', sourceType: 'datetime' },
          name: 'arrived',
          decision: { ...mapped, type: 'datetime' },
        },
      ],
    })
    expect(notes).toEqual([
      {
        domain: 'tables',
        source: 'visits.badge_printed',
        kind: 'field-type',
        reason: expect.stringContaining('"0000-01-01 10:00" (row-3)'),
        fallback: 'single-line-text',
      },
    ])
    expect(notes[0]?.reason).toContain('datetime field')
    expect(notes[0]?.reason).toContain('date and time')
  })

  test('a clock past 24 hours that a duration reads also names the type duration', () => {
    expect(noteFor('36:00', 'row-3')).toBe(
      'Imported as text, not as a time field: "36:00" (row-3) is not a real time of day, and the field would refuse it. If the column holds durations, give it the type duration, which reads 36:00 as 36 hours; otherwise fix the value in the file and convert again to get a time column.'
    )
    expect(noteFor('100:30:15', 'row-9')).toContain('give it the type duration')
  })

  test('a clock no duration reads keeps the plain note', () => {
    for (const value of ['10:61', '25:00:60', 'noon', '10:00+02:00']) {
      const note = noteFor(value, 'row-2')
      expect(note, value).not.toContain('duration')
      expect(note, value).toEndWith(
        'Fix the value in the file and convert again to get a time column.'
      )
    }
  })

  test("quotes the file's text bounded, with no control character to drive a terminal", () => {
    const long = noteFor(`10:00:00.${'1'.repeat(20_000)}`, 'row-2')
    expect(long.length).toBeLessThan(400)
    expect(long).toContain(`"10:00:00.${'1'.repeat(55)}…"`)
    const escaped = noteFor('10:00\n+02:00', 'x\u001B[31mRED\u001B[0m\u009B')
    expect(escaped).not.toMatch(/\p{Cc}/u)
    expect(escaped).toContain(String.raw`"10:00\u000a+02:00" (x\u001b[31mRED\u001b[0m\u009b)`)
  })
})

describe('todoOf', () => {
  test('targets the field in the written config and quotes the original', () => {
    expect(todoOf(decided)).toEqual([
      {
        domain: 'tables',
        target: 'tables.invented_tasks_3f9a07c2.fields.total',
        original: 'SUM(1)',
        reason: 'Not translated.',
      },
    ])
  })
})

describe('sectionFields', () => {
  test('lists every field, then the source_id the import adds', () => {
    const fields = sectionFields(decided)
    expect(fields).toHaveLength(5)
    expect(fields.at(-1)).toMatchObject({ field: 'source_id', sourceType: 'record id' })
    expect(fields[2]).toMatchObject({ field: 'mood', outcome: 'unmapped', reason: 'No match.' })
  })
})
