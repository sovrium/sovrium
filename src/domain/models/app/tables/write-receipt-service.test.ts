/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  readSetOf,
  visitorReadJudgesOf,
  writeReceiptOf,
  type ReceiptRow,
} from './write-receipt-service'
import type { RowReadRule } from './realtime-row-scope-service'
import type { App } from '@/domain/models/app'
import type { Table } from '@/domain/models/app/tables/table'

const insert = (tableName: string, id: string, fields = {}, generation = 1): ReceiptRow => ({
  tableName,
  event: 'insert',
  recordId: id,
  record: { id, ...fields },
  generation,
})

const mine: RowReadRule = (row) => row['assignee'] === 'theo@atelier.example'

describe('writeReceiptOf', () => {
  test('names each readable table, sorted, with its ids in written order and its last generation', () => {
    const rows = [
      insert('stock', '1', {}, 4),
      insert('orders', '42', {}, 7),
      insert('orders', '43', {}, 8),
      insert('orders', '42', {}, 9),
    ]
    const judges = new Map([
      ['orders', undefined],
      ['stock', undefined],
    ])
    expect(writeReceiptOf(rows, judges, { pending: false })).toEqual({
      tables: [
        { table: 'orders', generation: 9, ids: ['42', '43'] },
        { table: 'stock', generation: 4, ids: ['1'] },
      ],
    })
  })

  test('lists a table changed as a whole without ids, for any reader of it, and no one else', () => {
    const rows: readonly ReceiptRow[] = [
      insert('contacts', '12', { assignee: 'someone@else.example' }, 3),
      { tableName: 'contacts', wholeTable: true, generation: 5 },
      { tableName: 'payroll', wholeTable: true, generation: 2 },
    ]
    // A row rule passing none of the written rows still reads the table.
    const judges = new Map([['contacts', mine]])
    expect(writeReceiptOf(rows, judges, { pending: false })).toEqual({
      tables: [{ table: 'contacts', generation: 5 }],
    })
  })

  test('leaves out, name and all, a table the caller may not read', () => {
    const receipt = writeReceiptOf(
      [insert('audit_log', '5'), insert('orders', '1')],
      new Map([['orders', undefined]]),
      {
        pending: false,
      }
    )
    expect(JSON.stringify(receipt)).not.toContain('audit')
  })

  test('gives the ids of the rows her rule passes, and leaves out a table where none does', () => {
    const rows = [
      insert('notes', '10', { assignee: 'theo@atelier.example' }),
      insert('notes', '11', { assignee: 'desk@atelier.example' }),
    ]
    expect(writeReceiptOf(rows, new Map([['notes', mine]]), { pending: false })).toEqual({
      tables: [{ table: 'notes', generation: 1, ids: ['10'] }],
    })
    expect(writeReceiptOf([rows[1]!], new Map([['notes', mine]]), { pending: false })).toEqual({
      tables: [],
    })
  })

  test('gives the id of an update that takes a row out of her view, which she had seen', () => {
    const update: ReceiptRow = {
      tableName: 'notes',
      event: 'update',
      recordId: '10',
      oldRecord: { id: '10', assignee: 'theo@atelier.example' },
      record: { id: '10', assignee: 'desk@atelier.example' },
      generation: 2,
    }
    expect(writeReceiptOf([update], new Map([['notes', mine]]), { pending: false }).tables).toEqual(
      [{ table: 'notes', generation: 2, ids: ['10'], gone: ['10'] }]
    )
  })

  test('drops every id past one hundred, and marks a run still running as pending', () => {
    const rows = Array.from({ length: 101 }, (_, i) => insert('orders', String(i + 1)))
    expect(writeReceiptOf(rows, new Map([['orders', undefined]]), { pending: true })).toEqual({
      tables: [{ table: 'orders', generation: 1 }],
      pending: true,
    })
  })

  test('drops tables from the end past 4,096 bytes, and says so', () => {
    const rows = Array.from({ length: 200 }, (_, i) =>
      insert(`table_${'x'.repeat(40)}_${String(i).padStart(3, '0')}`, '1')
    )
    const judges = new Map(rows.map((row) => [row.tableName, undefined]))
    const receipt = writeReceiptOf(rows, judges, { pending: false })
    expect(receipt.incomplete).toBe(true)
    expect(new TextEncoder().encode(JSON.stringify(receipt)).length).toBeLessThanOrEqual(4096)
    expect(receipt.tables[0]?.table).toBe(`table_${'x'.repeat(40)}_000`)
  })
})

const THEO = 'theo@atelier.example'
const DESK = 'desk@atelier.example'

/** An update of a note, reassigning it from one person to another. */
const update = (id: string, from: string, to: string, generation = 2): ReceiptRow => ({
  tableName: 'notes',
  event: 'update',
  recordId: id,
  oldRecord: { id, assignee: from, title: 'Call back' },
  record: { id, assignee: to, title: 'Call back' },
  generation,
})

/** The receipt's entries for a caller who reads only her own notes. */
const notesOf = (rows: readonly ReceiptRow[]) =>
  writeReceiptOf(rows, new Map([['notes', mine]]), { pending: false }).tables

describe('writeReceiptOf: the rows a write took out of the caller’s view (gone)', () => {
  test('a row handed away from her is gone, and listed in ids too', () => {
    expect(notesOf([update('41', THEO, DESK), update('42', THEO, THEO)])).toEqual([
      { table: 'notes', generation: 2, ids: ['41', '42'], gone: ['41'] },
    ])
  })

  test('a row that stays hers names nothing gone', () => {
    expect(notesOf([update('42', THEO, THEO)])).toEqual([
      { table: 'notes', generation: 2, ids: ['42'] },
    ])
  })

  test('never names a row she could not read before the write', () => {
    // Brought into her view: its id, never gone.
    expect(notesOf([update('43', DESK, THEO)])).toEqual([
      { table: 'notes', generation: 2, ids: ['43'] },
    ])
    // Hidden before and after: nothing at all.
    expect(notesOf([update('44', DESK, DESK)])).toEqual([])
    // Created and handed away in one request: she never read it before the request.
    const created: ReceiptRow = {
      tableName: 'notes',
      event: 'insert',
      recordId: '45',
      record: { id: '45', assignee: THEO },
      generation: 1,
    }
    expect(notesOf([created, update('45', THEO, DESK)])[0]?.gone).toBeUndefined()
    // Brought into view, then out again, in one request: hidden before the request.
    expect(notesOf([update('46', DESK, THEO), update('46', THEO, DESK)])[0]?.gone).toBeUndefined()
  })

  test('judges the request as a whole: handed away then back is not gone', () => {
    expect(notesOf([update('47', THEO, DESK), update('47', DESK, THEO)])).toEqual([
      { table: 'notes', generation: 2, ids: ['47'] },
    ])
  })

  test('a delete gives its id, never gone: the row is gone for everyone', () => {
    const deleted: ReceiptRow = {
      tableName: 'notes',
      event: 'delete',
      recordId: '48',
      oldRecord: { id: '48', assignee: THEO },
      generation: 3,
    }
    expect(notesOf([deleted])).toEqual([{ table: 'notes', generation: 3, ids: ['48'] }])
    expect(notesOf([update('48', THEO, DESK), deleted])[0]?.gone).toBeUndefined()
  })

  test('no row rule governing her names nothing gone, whatever the write changed', () => {
    const everyRow = new Map([['notes', undefined]])
    expect(writeReceiptOf([update('41', THEO, DESK)], everyRow, { pending: false }).tables).toEqual(
      [{ table: 'notes', generation: 2, ids: ['41'] }]
    )
  })

  test('a table also changed as a whole names no row, and so nothing gone', () => {
    const seeded: ReceiptRow = { tableName: 'notes', wholeTable: true, generation: 4 }
    expect(notesOf([update('41', THEO, DESK), seeded])).toEqual([{ table: 'notes', generation: 4 }])
  })

  test('appears only in the entry of a table she may read', () => {
    const receipt = writeReceiptOf([update('41', THEO, DESK)], new Map(), { pending: false })
    expect(receipt).toEqual({ tables: [] })
  })

  test('past one hundred ids, ids and gone are dropped together, with no incomplete mark', () => {
    const rows = Array.from({ length: 101 }, (_, i) => update(String(i + 1), THEO, DESK))
    expect(writeReceiptOf(rows, new Map([['notes', mine]]), { pending: false })).toEqual({
      tables: [{ table: 'notes', generation: 2 }],
    })
  })

  test('past 4,096 bytes with them, ids and gone are dropped together, with no incomplete mark', () => {
    // 60 long ids fit the id bound, but listed twice they pass the byte bound.
    const rows = Array.from({ length: 60 }, (_, i) =>
      update(`${'r'.repeat(40)}-${String(i).padStart(2, '0')}`, THEO, DESK)
    )
    expect(writeReceiptOf(rows, new Map([['notes', mine]]), { pending: false })).toEqual({
      tables: [{ table: 'notes', generation: 2 }],
    })
  })
})

describe('readSetOf', () => {
  test('names each table read that the caller reads, sorted, with its latest generation', () => {
    const reads = [
      { tableName: 'stock', generation: 3 },
      { tableName: 'audit_log', generation: 2 },
      { tableName: 'stock', generation: 5 },
    ]
    expect(readSetOf(reads, () => true)).toEqual({
      tables: [
        { table: 'audit_log', generation: 2 },
        { table: 'stock', generation: 5 },
      ],
    })
    expect(readSetOf(reads, (table) => table === 'stock')).toEqual({
      tables: [{ table: 'stock', generation: 5 }],
    })
  })

  test('is absent when the run read no table', () => {
    expect(readSetOf([], () => true)).toBeUndefined()
  })

  test('is absent when the run read only tables the caller may not read', () => {
    const reads = [{ tableName: 'audit_log', generation: 2 }]
    expect(readSetOf(reads, () => false)).toBeUndefined()
  })
})

describe('visitorReadJudgesOf', () => {
  const field = { id: 1, name: 'name', type: 'single-line-text' }
  const tables = [
    // Open to everyone, a field she reads: every row.
    { id: 1, name: 'handbook', fields: [field], permissions: { read: 'all' } },
    // Open to everyone, but no field she reads: the records API answers it as missing.
    {
      id: 2,
      name: 'suppliers',
      fields: [field],
      permissions: { read: 'all', fields: [{ field: 'name', read: ['admin'] }] },
    },
    // Signed-in readers only.
    { id: 3, name: 'orders', fields: [field], permissions: { read: 'authenticated' } },
    // Open to everyone, with a row-level read rule: left out rather than guessed at.
    {
      id: 4,
      name: 'tasks',
      fields: [field],
      permissions: { read: 'all' },
      rowLevelPermissions: { read: { when: { field: 'name', operator: 'eq', value: 'x' } } },
    },
  ] as unknown as readonly Table[]
  const app = {
    name: 'atelier',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables,
  } as unknown as App

  test('names only the tables whose list admits her rows, with no row rule', () => {
    expect([...visitorReadJudgesOf(app, tables).keys()]).toEqual(['handbook'])
    expect(visitorReadJudgesOf(app, tables).get('handbook')).toBeUndefined()
  })

  test('in an app without auth, every table open to everyone reads every row', () => {
    const open = { ...app, auth: undefined } as unknown as App
    expect([...visitorReadJudgesOf(open, tables).keys()]).toEqual(['handbook', 'suppliers'])
  })
})
