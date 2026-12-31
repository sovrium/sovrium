/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  adaptWebflowCollectionCsv,
  adaptZapierTablesCsv,
  isWebflowCollectionHeader,
  isZapierTablesHeader,
} from './csv-export-adapter-service'

/** The pinned real Zapier Tables download, as rows. */
const ZAPIER = [
  [
    'tables_record_id',
    'tables_created_at',
    'tables_updated_at',
    'Name',
    'Signed up',
    'Seats',
    'Active',
  ],
  [
    '01M5B6T7Z28TREMX4S45H2ANJQ',
    '2026-10-19T23:09:14.594000+00:00',
    '2026-10-19T23:09:14.592875+00:00',
    'Ada',
    '10/01/26',
    '12.0',
    'True',
  ],
  [
    '01M5B6T7Z28TREMX4S45H2ANJR',
    '2026-10-19T23:09:14.594000+00:00',
    '',
    'Bob',
    '09/15/26',
    '3.0',
    'False',
  ],
  ['01M5B6T7Z28TREMX4S45H2ANJS', '', '', 'Carol', '', '0.0', 'True'],
]

describe('adaptZapierTablesCsv', () => {
  const read = adaptZapierTablesCsv('customers', ZAPIER)
  const [table] = read.base.tables

  test('keys records by tables_record_id and keeps the creation instant, not the system columns', () => {
    expect(read.base.tool).toBe('zapier-tables')
    expect(read.identities).toEqual({ customers: 'source-id' })
    expect(table?.fields.map((field) => field.name)).toEqual([
      'Name',
      'Signed up',
      'Seats',
      'Active',
    ])
    expect(table?.records[0]).toMatchObject({
      sourceId: '01M5B6T7Z28TREMX4S45H2ANJQ',
      createdAt: '2026-10-19T23:09:14.594000+00:00',
    })
    expect(table?.records[2]?.createdAt).toBeUndefined()
  })

  test('reads short display dates as ISO dates, month first, and types the other columns', () => {
    expect(table?.fields.map((field) => field.sourceType)).toEqual([
      'text',
      'date',
      'decimal',
      'boolean',
    ])
    expect(table?.records.map((record) => record.values['col5'])).toEqual([
      '2026-10-01',
      '2026-09-15',
      undefined,
    ])
    expect(table?.records[0]?.values['col7']).toBe(true)
  })

  test('reads a short date day first when a first part is past 12', () => {
    const grid = [ZAPIER[0] ?? [], ['id1', '', '', 'Ada', '25/12/26', '1.0', 'True']]
    const [day] = adaptZapierTablesCsv('t', grid).base.tables
    expect(day?.records[0]?.values['col5']).toBe('2026-12-25')
  })

  test('reports inferred types, display-text links, missing hidden data and the date order', () => {
    expect(read.notes?.map((note) => note.source)).toEqual([
      'customers (Zapier Tables download)',
      'customers linked records',
      'customers hidden fields and filtered records',
      'customers.Signed up',
    ])
  })
})

describe('adaptWebflowCollectionCsv', () => {
  test('keys items by Item ID, drops the collection and locale ids, and infers as a CSV', () => {
    const read = adaptWebflowCollectionCsv('guide', [
      ['Name', 'Collection ID', 'Locale ID', 'Item ID', 'Level'],
      ['Canoe', 'c1', 'l1', 'i1', '5'],
      ['Fish', 'c1', 'l1', 'i2', '4'],
    ])
    const [table] = read.base.tables
    expect(read.base.tool).toBe('csv')
    expect(table?.records.map((record) => record.sourceId)).toEqual(['i1', 'i2'])
    expect(table?.fields.map((field) => [field.name, field.sourceType])).toEqual([
      ['Name', 'text'],
      ['Level', 'integer'],
    ])
    expect(read.notes).toHaveLength(2)
  })
})

describe('export headers', () => {
  test('tell a Zapier Tables download and a Webflow export from a plain CSV', () => {
    expect(
      isZapierTablesHeader(['tables_record_id', 'tables_created_at', 'tables_updated_at'])
    ).toBe(true)
    expect(isZapierTablesHeader(['Name', 'tables_record_id'])).toBe(false)
    expect(isWebflowCollectionHeader(['Name', 'Collection ID', 'Item ID'])).toBe(true)
    expect(isWebflowCollectionHeader(['Name', 'Item ID'])).toBe(false)
  })
})
