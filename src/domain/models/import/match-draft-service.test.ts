/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { EMPTY_APP } from '@/domain/models/app/tables/empty-app-fixture'
import { draftMatch } from './match-draft-service'
import type { CanonicalBase } from './canonical-base'
import type { ImportMatchFile } from './import-match-file'

/** A sheet as the reader gives it: one text field per column, one record per row. */
const sheet = (
  name: string,
  columns: readonly string[],
  ...rows: readonly (readonly string[])[]
): CanonicalBase['tables'][number] => ({
  sourceId: name,
  name,
  views: [],
  fields: columns.map((column) => ({ sourceId: column, name: column, sourceType: 'text' })),
  records: rows.map((row, index) => ({
    sourceId: String(index + 1),
    values: Object.fromEntries(columns.map((column, at) => [column, row[at] ?? null] as const)),
  })),
})

const draftOf = (
  tables: CanonicalBase['tables'],
  app: ReadonlyArray<Readonly<Record<string, unknown>>>,
  file: ImportMatchFile = {}
) =>
  draftMatch({
    tool: 'csv',
    base: { tool: 'csv', sourceId: 'b', name: 'b', users: [], neverImportable: [], tables },
    identities: {},
    parsed: { tables: app },
    file,
    from: 'crm',
    taken: new Set(),
    into: { ...EMPTY_APP, tables: app },
    accounts: true,
  })

const app = [
  {
    name: 'contacts',
    fields: [
      { name: 'name', type: 'single-line-text' },
      { name: 'email', type: 'email', unique: true },
      { name: 'company', type: 'relationship', relatedTable: 'companies', displayField: 'name' },
    ],
  },
  { name: 'companies', fields: [{ name: 'name', type: 'single-line-text' }] },
]

describe('draftMatch', () => {
  test('names the fields a table gains, and never one two lists would both add', () => {
    const file = {
      words: { contacts: { names: ['people'] } },
      decisions: [
        { from: 'crm', source: 'People', into: 'contacts', fields: {} },
        { from: 'crm', source: 'Guests', into: 'contacts', fields: {} },
      ],
    }
    const draft = draftOf(
      [sheet('People', ['Name', 'Shoe size']), sheet('Guests', ['Name', 'Shoe size'])],
      app,
      file
    )
    expect(draft.placed.map((one) => [...one.gained.values()])).toEqual([
      ['shoe_size'],
      ['shoe_size_2'],
    ])
  })

  test('asks for the names a link is looked up in, and every field of the tables that receive', () => {
    const draft = draftOf([sheet('Contacts', ['Name', 'Company'], ['Ann', 'Harbour'])], app)
    expect(draft.lookedUp).toEqual(['companies'])
    expect(Object.fromEntries(draft.reads)).toEqual({
      companies: ['source_id', 'name'],
      contacts: ['source_id', 'name', 'email', 'company'],
    })
  })

  test('looks nothing up for a column that holds no name', () => {
    expect(draftOf([sheet('Contacts', ['Name', 'Company'])], app).lookedUp).toEqual([])
  })

  test('plans a list the app has no table for as a table of its own', () => {
    const draft = draftOf([sheet('Suppliers', ['Name'])], app)
    expect(draft.placed).toEqual([])
    expect(draft.plan.tables.map((one) => one.name)).toEqual(['suppliers'])
  })
})
