/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { comparableRow, isNotThereYet, judgeCells } from './import-cells-service'
import type { ImportedLink, NamesFound } from './import-links-service'

const keyOf = (text: string): string => text.toLowerCase().replace(/[^a-z0-9]/g, '')

const company: ImportedLink = {
  field: 'company',
  relatedTable: 'companies',
  many: false,
  shownFields: ['name'],
}

const names = (found: Partial<NamesFound> = {}): NamesFound => ({
  holders: new Map(),
  ids: new Map(),
  writtenAsId: () => false,
  refused: new Map(),
  ...found,
})

const found = new Map([
  ['company', names({ holders: new Map([['horizon', { total: 1, id: 7 }]]) })],
])

describe('comparableRow', () => {
  test('holds the ids the names tie to, and nothing for a name that ties to nothing', () => {
    expect(comparableRow(keyOf, [company], found, { name: 'Ana', company: 'Horizon' })).toEqual({
      name: 'Ana',
      company: 7,
    })
    const several = new Map([
      ['company', names({ holders: new Map([['x', { total: 2, id: 1 }]]) })],
    ])
    expect(comparableRow(keyOf, [company], several, { company: 'X' })['company']).toBeUndefined()
    expect(comparableRow(keyOf, [company], found, { company: 'New' })['company']).toContain('new')
  })
})

describe('comparableRow, for a link to several', () => {
  const many = { ...company, many: true }
  const held = new Map([
    ['horizon', { total: 1, id: 7 }],
    ['moreau', { total: 1, id: 9 }],
  ])
  const known = new Map([['company', names({ holders: held })]])
  const compared = (cell: string) =>
    comparableRow(keyOf, [many], known, { company: cell })['company']

  test('holds every record named, and is equal to no stored list once one is to be added', () => {
    expect(compared('Horizon; Moreau, HORIZON')).toEqual([7, 9])
    expect(isNotThereYet(compared('Horizon, Nordic Timber'))).toBe(true)
    expect(compared('')).toBeUndefined()
  })
})

describe('judgeCells', () => {
  const rows = [{ name: 'Ana', boss: 'Bo' }, { name: 'Bo' }, { name: 'bo.' }]
  const boss: ImportedLink = { ...company, field: 'boss', relatedTable: 'contacts' }
  const input = {
    keyOf,
    tableName: 'contacts',
    links: [boss],
    found: new Map([['boss', names()]]),
    rows,
    rowsAreRecords: false,
    writes: () => true,
  }

  test('two rows of one name tie the third to neither', () => {
    const { cells } = judgeCells({ ...input, added: [0, 1, 2] })
    expect(cells[0]?.[0]?.verdict).toEqual({ kind: 'untied', why: { reason: 'several', count: 2 } })
  })

  test('only the rows that become records can be named', () => {
    const { cells, order } = judgeCells({ ...input, added: [0, 1] })
    expect(cells[0]?.[0]?.verdict).toEqual({ kind: 'row', row: 1 })
    expect(order.ordered).toEqual([1, 0])
  })

  test('a file that overwrites names the record itself, not the row writing it', () => {
    const held = new Map([['boss', names({ holders: new Map([['bo', { total: 1, id: 4 }]]) })]])
    const both = { ...input, found: held, added: [0, 1] }
    expect(judgeCells({ ...both, rowsAreRecords: true }).cells[0]?.[0]?.verdict).toEqual({
      kind: 'record',
      id: 4,
    })
    expect(judgeCells(both).cells[0]?.[0]?.verdict.kind).toBe('untied')
  })
})
