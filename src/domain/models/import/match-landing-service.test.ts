/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { EMPTY_APP } from '@/domain/models/app/tables/empty-app-fixture'
import { draftMatch } from './match-draft-service'
import { landMatch } from './match-landing-service'
import type { CanonicalBase } from './canonical-base'
import type { ImportMatchFile } from './import-match-file'

interface Held {
  readonly file?: ImportMatchFile
  readonly rows?: Readonly<Record<string, readonly Readonly<Record<string, unknown>>[]>>
  readonly closed?: readonly string[]
}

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

const landed = (
  tables: CanonicalBase['tables'],
  app: ReadonlyArray<Readonly<Record<string, unknown>>>,
  { file, rows = {}, closed = [] }: Held = {}
) =>
  landMatch(draftOf(tables, app, file), {
    rows: new Map(Object.entries(rows)),
    closed: new Set(closed),
    zone: 'UTC',
  })

const app = [
  {
    name: 'contacts',
    label: 'Contact',
    fields: [
      { name: 'name', label: 'Name', type: 'single-line-text' },
      {
        name: 'company',
        label: 'Company',
        type: 'relationship',
        relatedTable: 'companies',
        displayField: 'name',
      },
    ],
  },
  { name: 'companies', fields: [{ name: 'name', type: 'single-line-text' }] },
]

describe('landMatch', () => {
  test('gives one table per table of the app, whatever lists it receives', () => {
    const decisions = ['People', 'Guests'].map((source) => ({
      from: 'crm',
      source,
      into: 'contacts',
      fields: {},
    }))
    const landing = landed(
      [sheet('People', ['Name'], ['Ann']), sheet('Guests', ['Name'], ['Bob'])],
      app,
      { file: { words: { contacts: {} }, decisions } }
    )
    expect(landing.mapped.map((one) => one.name)).toEqual(['contacts'])
    expect(landing.mapped[0]?.source.records).toEqual([
      { sourceId: '1', values: { name: 'Ann' } },
      { sourceId: 'Guests:1', values: { name: 'Bob' } },
    ])
  })

  test('writes a list of its own as a table of its own, called as the source called it', () => {
    const landing = landed([sheet('Our suppliers', ['Name'], ['Mill'])], app)
    expect(landing.newTables).toHaveLength(1)
    expect(landing.newTables[0]).toMatchObject({ name: 'our_suppliers', label: 'Our suppliers' })
    expect(landing.changes).toEqual([])
    expect(landing.receiving).toEqual([])
  })
})
