/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { ownRecordWritten, wroteOf } from './spa-nav-regions'

describe('the write a request to the navigation tells of', () => {
  test('a refresh someone asked for tells of none', () => {
    expect(wroteOf({})).toBeUndefined()
    expect(wroteOf({ quiet: true })).toBeUndefined()
  })

  test('a page action’s announcement names the tables of its receipt', () => {
    const receipt = '{"tables":[{"table":"projects","ids":["7"]},{"table":"tasks"}]}'
    expect(wroteOf({ receipt })).toEqual({
      tables: [{ table: 'projects' }, { table: 'tasks' }],
      incomplete: false,
      deleted: false,
    })
  })

  test('a receipt that could not name every table says so', () => {
    expect(wroteOf({ receipt: '{"tables":[],"incomplete":true}' })?.incomplete).toBe(true)
  })

  test('an accepted write whose answer said nothing of what it changed names no table', () => {
    expect(wroteOf({ receipt: '{}' })).toEqual({ tables: [], incomplete: false, deleted: false })
    expect(wroteOf({ receipt: '{"tables":"all"}' })).toBeUndefined()
  })

  test('an announcement with no receipt names its table, and a delete says so', () => {
    expect(wroteOf({ table: 'notes', operation: 'delete', recordId: '4' })).toEqual({
      tables: [{ table: 'notes' }],
      deleted: true,
    })
  })

  test('the announcement of a write the write entry point just handed over is heard once', () => {
    const wrote = { tables: [{ table: 'orders', ids: ['9'] }] }
    expect(wroteOf({ quiet: true, wrote }, 1000)).toBe(wrote)
    expect(wroteOf({ table: 'orders', operation: 'update', recordId: '9' }, 1200)).toBeUndefined()
    expect(wroteOf({ table: 'Orders', operation: 'create' }, 1300)).toBeUndefined()
    // Another record of the table, or the same one long after, is another write.
    expect(wroteOf({ table: 'orders', operation: 'update', recordId: '10' }, 1400)).toBeDefined()
    expect(wroteOf({ table: 'orders', operation: 'update', recordId: '9' }, 7000)).toBeDefined()
  })
})

/** A record page's main region, as the server stamps it: the table it reads and its record. */
const recordPage = (reads: string, record?: string, holder = false) =>
  ({
    getAttribute: (name: string): string | null =>
      name === 'data-reads' ? reads : name === 'data-record' ? (record ?? null) : null,
    querySelector: (selector: string) => (holder && selector === '[data-holds-record]' ? {} : null),
  }) as unknown as HTMLElement

describe('whether a write concerns the record a page shows', () => {
  const sheet = recordPage('jobs', '1')

  test('a write naming other records of its table does not', () => {
    expect(ownRecordWritten({ tables: [{ table: 'jobs', ids: ['2', '3'] }] }, sheet)).toBe(false)
  })

  test('a write naming its record does, whatever else it names', () => {
    expect(ownRecordWritten({ tables: [{ table: 'Jobs', ids: ['4', '1'] }] }, sheet)).toBe(true)
  })

  test('a write to its table naming no record may concern it, and does', () => {
    expect(ownRecordWritten({ tables: [{ table: 'jobs' }] }, sheet)).toBe(true)
  })

  test('a page naming no record is concerned by any write to its table', () => {
    expect(ownRecordWritten({ tables: [{ table: 'jobs', ids: ['2'] }] }, recordPage('jobs'))).toBe(
      true
    )
  })

  test('a write to another table, a delete, or a page reading no record, does not', () => {
    expect(ownRecordWritten({ tables: [{ table: 'notices', ids: ['1'] }] }, sheet)).toBe(false)
    expect(
      ownRecordWritten({ tables: [{ table: 'jobs', ids: ['1'] }], deleted: true }, sheet)
    ).toBe(false)
    expect(ownRecordWritten({ tables: [{ table: 'jobs', ids: ['1'] }] }, null)).toBe(false)
  })

  test('a write to a table its values are computed from does, whatever record it names', () => {
    const invoice = recordPage('invoices,payments', '1')
    expect(ownRecordWritten({ tables: [{ table: 'Payments', ids: ['9'] }] }, invoice)).toBe(true)
    expect(ownRecordWritten({ tables: [{ table: 'payments' }] }, invoice)).toBe(true)
    expect(
      ownRecordWritten({ tables: [{ table: 'payments', ids: ['9'] }], deleted: true }, invoice)
    ).toBe(true)
    // Its own table is still judged by the record, and any other table concerns nothing.
    expect(ownRecordWritten({ tables: [{ table: 'invoices', ids: ['2'] }] }, invoice)).toBe(false)
    expect(ownRecordWritten({ tables: [{ table: 'clients', ids: ['1'] }] }, invoice)).toBe(false)
  })

  test('a delete of its own record never does, even when the delete took records behind it', () => {
    const invoice = recordPage('invoices,payments', '1')
    const tables = [
      { table: 'invoices', ids: ['1'] },
      { table: 'payments', ids: ['9'] },
    ]
    expect(ownRecordWritten({ tables, deleted: true }, invoice)).toBe(false)
    expect(ownRecordWritten({ tables: [], incomplete: true, deleted: true }, invoice)).toBe(false)
  })

  test('another record of its own table does when its values are computed from them', () => {
    const corrected = recordPage('invoices,invoices', '1')
    expect(ownRecordWritten({ tables: [{ table: 'invoices', ids: ['2'] }] }, corrected)).toBe(true)
    expect(
      ownRecordWritten({ tables: [{ table: 'invoices', ids: ['1'] }], deleted: true }, corrected)
    ).toBe(false)
  })

  test('a page holding an element that keeps its record as it stands is not drawn again', () => {
    const held = recordPage('jobs', '1', true)
    expect(ownRecordWritten({ tables: [{ table: 'jobs', ids: ['1'] }] }, held)).toBe(false)
    expect(ownRecordWritten({ tables: [], incomplete: true }, held)).toBe(false)
  })

  test('a write naming no table that could not name them all concerns every record', () => {
    expect(ownRecordWritten({ tables: [], incomplete: true }, sheet)).toBe(true)
    expect(ownRecordWritten({ tables: [] }, sheet)).toBe(false)
  })
})
