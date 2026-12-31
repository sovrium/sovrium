/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { listKeyOf, NO_LAST_IMPORT, type LastImport, type LastValue } from './last-import-service'
import { compareTable, writtenValues, type CompareWith } from './match-compare-service'
import type { CellField } from './match-cell-service'

const list = listKeyOf('crm', 'People')

const text = (name: string): CellField => ({
  name,
  type: 'single-line-text',
  entry: { name, type: 'single-line-text' },
})

const reader: CompareWith['reader'] = {
  links: {
    idOf: () => undefined,
    isGone: () => false,
    isAbsent: () => false,
    nameOf: () => '',
  },
  accounts: new Map(),
  fileKeyOf: (_slot, path) => path,
  zone: 'UTC',
}

const remembering = (fields: Readonly<Record<string, LastValue>>, id = 'a'): LastImport => ({
  fields: {},
  records: new Map([['people', new Map([[id, { list, fields }]])]]),
})

type Row = Readonly<Record<string, unknown>>

/** One record, Ann's, as the source gives it now. */
const compared = (
  given: Row,
  held: {
    readonly row?: Row
    readonly bin?: Row
    readonly last?: LastImport
    readonly covers?: readonly string[]
    readonly keeping?: readonly string[]
  } = {}
) =>
  compareTable(
    {
      table: 'people',
      records: [{ key: 'a', fields: { source_id: 'a', ...given } }],
      fields: [text('name'), text('phone')],
      lists: [{ list, ids: new Set(['a']), covers: new Set(held.covers ?? ['name', 'phone']) }],
      keeping: new Set(held.keeping ?? []),
    },
    {
      rows: new Map([
        ['people', held.row === undefined ? [] : [{ id: 1, source_id: 'a', ...held.row }]],
      ]),
      binned: new Map([
        ['people', held.bin === undefined ? [] : [{ id: 1, source_id: 'a', ...held.bin }]],
      ]),
      last: held.last ?? NO_LAST_IMPORT,
      reader,
    }
  )

const written = (table: ReturnType<typeof compared>) => table.records.map(writtenValues)

const ann = { name: 'Ann' }
const last = remembering({ name: ['Ann', 'Ann'], phone: ['1', '1'] })

describe('compareTable', () => {
  test('writes a new record whole', () => {
    const table = compared({ ...ann, phone: '1' })
    expect(table.records[0]?.kind).toBe('new')
    expect(written(table)).toEqual([{ name: 'Ann', phone: '1' }])
  })

  test('writes what changed in the source alone', () => {
    const table = compared({ ...ann, phone: '2' }, { row: { ...ann, phone: '1' }, last })
    expect(written(table)).toEqual([{ phone: '2' }])
    expect(table.keptChanges).toEqual([])
  })

  test('leaves what changed in the app alone, without a word', () => {
    const table = compared({ ...ann, phone: '1' }, { row: { ...ann, phone: '9' }, last })
    expect(written(table)).toEqual([{}])
    expect(table.keptChanges).toEqual([])
  })

  test('keeps the app’s value and tells it when both changed', () => {
    const table = compared({ ...ann, phone: '2' }, { row: { ...ann, phone: '9' }, last })
    expect(written(table)).toEqual([{}])
    expect(table.keptChanges).toEqual([
      { table: 'people', record: 'Ann', field: 'phone', kept: '9', source: '2', both: true },
    ])
  })

  test('keeps a value once kept against every later change', () => {
    const once = remembering({ name: ['Ann', 'Ann'], phone: ['2'] })
    const table = compared({ ...ann, phone: '3' }, { row: { ...ann, phone: '9' }, last: once })
    expect(table.keptChanges).toHaveLength(1)
  })

  test('with nothing remembered, keeps and tells every difference, an empty value too', () => {
    const table = compared({ ...ann, phone: '2' }, { row: { ...ann, phone: null } })
    expect(written(table)).toEqual([{}])
    expect(table.keptChanges[0]).toMatchObject({ kept: '', source: '2', both: false })
    expect(compared(ann, { row: { ...ann, phone: '9' } }).keptChanges).toEqual([])
  })

  test('fills a field never brought when it is still empty', () => {
    const never = remembering({ name: ['Ann', 'Ann'] })
    const table = compared({ ...ann, phone: '2' }, { row: { ...ann, phone: null }, last: never })
    expect(written(table)).toEqual([{ phone: '2' }])
  })

  test('fills a field the app gains, whatever is remembered of it', () => {
    expect(written(compared({ ...ann, phone: '1' }, { row: ann, last }))).toEqual([{ phone: '1' }])
  })

  test('puts back an extra field taken out for a new value alone', () => {
    const keeping = ['phone']
    expect(written(compared({ ...ann, phone: '1' }, { row: ann, last, keeping }))).toEqual([{}])
    expect(written(compared({ ...ann, phone: '2' }, { row: ann, last, keeping }))).toEqual([
      { phone: '2' },
    ])
  })

  test('empties a value emptied in the source, and nothing of a field gone from it', () => {
    const row = { ...ann, phone: '1' }
    expect(written(compared(ann, { row, last }))).toEqual([{ phone: null }])
    expect(written(compared(ann, { row, last, covers: ['name'] }))).toEqual([{}])
  })

  test('brings back no deleted record, in the bin or not', () => {
    expect(compared(ann, { bin: ann }).records[0]?.kind).toBe('deleted')
    expect(compared(ann, { last }).records[0]?.kind).toBe('deleted')
  })

  test('counts the records of a list read again that it no longer has', () => {
    const gone = remembering({}, 'b')
    const held = { row: { ...ann, source_id: 'b' }, last: gone }
    expect(compared(ann, held).gone).toBe(1)
  })
})
