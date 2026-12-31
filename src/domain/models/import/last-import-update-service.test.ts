/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { listKeyOf, NO_LAST_IMPORT, type LastImport } from './last-import-service'
import { lastFieldsAfter, lastImportAfter, type LandedImport } from './last-import-update-service'
import type { ComparedRecord, ComparedTable } from './match-compare-service'

const list = listKeyOf('crm', 'People')

const table = (...records: readonly ComparedRecord[]): ComparedTable => ({
  table: 'people',
  fields: [
    { name: 'phone', type: 'phone-number', entry: {} },
    { name: 'boss', type: 'relationship', entry: { relatedTable: 'people' } },
  ],
  covers: ['phone', 'boss'],
  keptChanges: [],
  gone: 0,
  records,
})

const after = (landed: Partial<LandedImport>) =>
  lastImportAfter({
    ...{ compared: [], adoptions: [], last: NO_LAST_IMPORT },
    now: { rows: new Map(), binned: new Map() },
    ...landed,
  })

const rows = (...held: readonly Readonly<Record<string, unknown>>[]) => ({
  rows: new Map([['people', held]]),
  binned: new Map(),
})

const remembered = (id: string): LastImport => ({
  fields: {},
  records: new Map([['people', new Map([[id, { list, fields: { phone: ['1', '1'] } }]])]]),
})

describe('lastImportAfter', () => {
  test('keeps what the source gave and the cell the app then holds', () => {
    const record: ComparedRecord = {
      ...{ id: 'a', key: 'a', list, kind: 'new' },
      fields: {
        phone: { kind: 'written', brought: '2', value: '2' },
        boss: { kind: 'written', brought: '@people.a', value: '@people.a' },
      },
    }
    const now = rows({ id: 7, source_id: 'a', phone: '+2', boss: 7 })
    expect(
      after({ compared: [table(record)], now })
        .get('people')
        ?.get('a')
    ).toEqual({
      list,
      fields: { phone: ['2', '+2'], boss: [['7'], 7] },
    })
  })

  test('remembers a value the app kept without the cell', () => {
    const record: ComparedRecord = {
      ...{ id: 'a', key: 'a', list, kind: 'held', row: 7 },
      fields: { phone: { kind: 'kept', brought: '2', told: true } },
    }
    const now = rows({ id: 7, source_id: 'a', phone: '9' })
    const last = remembered('a')
    expect(
      after({ compared: [table(record)], now, last })
        .get('people')
        ?.get('a')?.fields
    ).toEqual({
      phone: ['2'],
    })
  })

  test('keeps the id alone of a record the app no longer has', () => {
    const last = remembered('a')
    expect(after({ last }).get('people')?.get('a')).toEqual({ list, fields: {} })
    const binned = new Map([['people', [{ id: 7, source_id: 'a' }]]])
    expect(
      after({ last, now: { rows: new Map(), binned } })
        .get('people')
        ?.get('a')?.fields
    ).toEqual({
      phone: ['1', '1'],
    })
  })

  test('follows a record to its new id, and leaves one in the bin under its own', () => {
    const adoptions = [{ table: 'people', from: 'name:ann', to: 'c-1' }]
    const last = remembered('name:ann')
    const live = after({ adoptions, last, now: rows({ id: 7, source_id: 'c-1' }) })
    expect([...(live.get('people')?.keys() ?? [])]).toEqual(['c-1'])
    const deleted: ComparedRecord = { id: 'c-1', key: 'c-1', list, kind: 'deleted', fields: {} }
    const binned = new Map([['people', [{ id: 7, source_id: 'name:ann' }]]])
    const now = { rows: new Map(), binned }
    const inBin = after({ adoptions, last, compared: [table(deleted)], now })
    expect([...(inBin.get('people')?.keys() ?? [])]).toEqual(['name:ann'])
  })
})

describe('lastFieldsAfter', () => {
  test('adds the fields of this import to the ones filled before', () => {
    const last = { fields: { people: ['role'], deals: ['amount'] }, records: new Map() }
    expect(lastFieldsAfter(last, [table()])).toEqual({
      people: ['boss', 'phone', 'role'],
      deals: ['amount'],
    })
  })
})
