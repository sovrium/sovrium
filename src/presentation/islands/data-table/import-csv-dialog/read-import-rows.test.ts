/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { fieldsTheFileMustFill } from './field-reading'
import { parseCsvPreview } from './read-csv'
import { buildRecordsFromCsv, columnsFilling, isReviewColumn, reportText } from './read-import-rows'
import type { FieldMetaMap } from '../../hooks/use-inline-editing'
import type { ColumnMapping } from './types'

const quotes: FieldMetaMap = {
  quote: { type: 'single-line-text', required: true },
  status: { type: 'single-line-text', required: true, hasDefault: true },
}

const mapped = (fields: readonly (string | undefined)[]): readonly ColumnMapping[] =>
  fields.map((tableField) => ({ tableField }) as unknown as ColumnMapping)

const requiredWords = (field: string): string => `${field} is empty`

describe('fieldsTheFileMustFill', () => {
  test('asks the file for a required field, never for one with a default', () => {
    expect(fieldsTheFileMustFill(quotes)).toEqual(['quote'])
  })
})

describe('buildRecordsFromCsv', () => {
  test('a file without a column for a defaulted required field imports every row', () => {
    const built = buildRecordsFromCsv({
      rows: [
        ['DV-0142', '12480'],
        ['DV-0143', '6320'],
      ],
      editableMappings: mapped(['quote', undefined]),
      fieldMeta: quotes,
      valueMappings: {},
      requiredWords,
    })
    expect(built.errorRows).toEqual([])
    expect(built.rows.map(({ record }) => record)).toEqual([
      { fields: { quote: 'DV-0142' } },
      { fields: { quote: 'DV-0143' } },
    ])
  })

  test('an empty cell of a defaulted field is left out, so the row takes the default', () => {
    const built = buildRecordsFromCsv({
      rows: [
        ['DV-0142', ''],
        ['DV-0143', 'Sent'],
      ],
      editableMappings: mapped(['quote', 'status']),
      fieldMeta: quotes,
      valueMappings: {},
      requiredWords,
    })
    expect(built.rows.map(({ record }) => record)).toEqual([
      { fields: { quote: 'DV-0142' } },
      { fields: { quote: 'DV-0143', status: 'Sent' } },
    ])
  })

  test('a row missing a required field without a default is still set aside', () => {
    const built = buildRecordsFromCsv({
      rows: [],
      editableMappings: mapped(['quote']),
      fieldMeta: quotes,
      valueMappings: {},
      requiredWords,
    })
    expect(built.rows.map(({ record }) => record)).toEqual([])
  })
  test('a row leaving a required field empty is reported with the words given for that field', () => {
    const built = buildRecordsFromCsv({
      rows: [['', 'Sent']],
      editableMappings: mapped(['quote', 'status']),
      fieldMeta: quotes,
      valueMappings: {},
      requiredWords,
    })
    expect(built.rows).toEqual([])
    expect(built.errorRows).toEqual([{ cells: ['', 'Sent'], reason: 'quote is empty' }])
  })
})

describe('several columns in one field', () => {
  const mappings: readonly ColumnMapping[] = [
    { csvColumn: 'Nom', tableField: 'quote', place: 1 },
    { csvColumn: 'Ville', tableField: undefined },
    { csvColumn: 'Titre', tableField: 'quote' },
    { csvColumn: 'Prénom', tableField: 'quote', place: 0 },
  ]

  test('are taken by their place, then in the order of the file', () => {
    expect(columnsFilling(mappings, 'quote')).toEqual([3, 0, 2])
  })

  test('are joined by one space, the empty cells left out', () => {
    const built = buildRecordsFromCsv({
      rows: [
        ['Fontaine', 'Lyon', 'Dr', ' Ana '],
        ['Keller', 'Bern', ' ', ''],
        ['', 'Nice', '', ''],
      ],
      editableMappings: mappings,
      fieldMeta: quotes,
      valueMappings: {},
      requiredWords,
    })
    expect(built.rows.map(({ record }) => record.fields['quote'])).toEqual([
      'Ana Fontaine Dr',
      'Keller',
    ])
    expect(built.errorRows.map(({ reason }) => reason)).toEqual(['quote is empty'])
  })

  test('a column alone in its field is kept as the file wrote it', () => {
    const built = buildRecordsFromCsv({
      rows: [[' Ana ']],
      editableMappings: mapped(['quote']),
      fieldMeta: quotes,
      valueMappings: {},
      requiredWords,
    })
    expect(built.rows[0]?.record.fields['quote']).toBe(' Ana ')
  })
})

describe('reportText', () => {
  const file = { headers: ['Name', 'Phone'], separator: ';' } as const

  test('is the file, its headings and separator kept, with a last column for the reason', () => {
    expect(
      reportText(
        [{ cells: ['', '+33 6 39 98 54 32'], reason: 'Name: empty; Phone: wrong' }],
        file,
        'À revoir'
      )
    ).toBe('Name;Phone;À revoir\n;\'+33 6 39 98 54 32;"Name: empty; Phone: wrong"')
  })

  test('puts the reason in its own column under rows shorter or longer than the headings', () => {
    const report = reportText(
      [
        { cells: ['Ana'], reason: 'one' },
        { cells: ['Fontaine', 'Claire', '06'], reason: 'two' },
      ],
      file,
      'To review'
    )
    expect(report.split('\n')).toEqual([
      'Name;Phone;;To review',
      'Ana;;;one',
      'Fontaine;Claire;06;two',
    ])
  })

  test('replaces the reasons of the report it was made from', () => {
    const report = reportText(
      [{ cells: ['Ana', '06', 'old reason'], reason: 'new reason' }],
      { headers: ['Name', 'Phone', 'À revoir'], separator: ',' },
      'À revoir'
    )
    expect(report).toBe('Name,Phone,À revoir\nAna,06,new reason')
  })

  test('reads back as the cells it was written from', () => {
    const cells = ['=1+1', 'a;b "c"', 'two\nlines', "'s-Hertogenbosch"]
    const { rows } = parseCsvPreview(
      reportText([{ cells, reason: 'why' }], { headers: ['A', 'B', 'C', 'D'], separator: ';' }, 'R')
    )
    expect(rows).toEqual([[...cells, 'why']])
  })
})

describe('isReviewColumn', () => {
  test('knows the heading in the language of the page and in English, and no other', () => {
    expect(isReviewColumn('à revoir', 'À revoir')).toBe(true)
    expect(isReviewColumn('To review', 'À revoir')).toBe(true)
    expect(isReviewColumn('Review', 'À revoir')).toBe(false)
  })
})
