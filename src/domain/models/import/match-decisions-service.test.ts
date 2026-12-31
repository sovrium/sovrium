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

const words = { contacts: { fields: { name: ['first + last'] } } }

describe('decisionsOf', () => {
  test('records names only: where each table, field and part of a field went', () => {
    const landing = landed(
      [sheet('Contacts', ['Last', 'First', 'Shoe size'], ['Lee', 'Ann', '41'])],
      app,
      { file: { words } }
    )
    expect(landing.decisions).toEqual([
      {
        from: 'crm',
        source: 'Contacts',
        into: 'contacts',
        fields: { First: 'name', Last: 'name', 'Shoe size': 'shoe_size' },
      },
    ])
    expect(Object.keys(landing.decisions[0]?.fields ?? {})).toEqual(['First', 'Last', 'Shoe size'])
  })

  test('leaves the decisions of another source, and of a field gone, as they were', () => {
    const other = { from: 'other', source: 'X', into: 'companies', fields: { A: 'name' } }
    const mine = { from: 'crm', source: 'Contacts', into: 'contacts', fields: { Fax: 'fax' } }
    const { decisions } = landed([sheet('Contacts', ['Name'])], app, {
      file: { words, decisions: [mine, other] },
    })
    expect(decisions).toEqual([{ ...mine, fields: { Fax: 'fax', Name: 'name' } }, other])
  })

  test('names what a list kept apart could be', () => {
    const file = { words: { contacts: { names: ['client'] }, companies: { names: ['client'] } } }
    expect(landed([sheet('Client', ['Name'])], app, { file }).decisions[0]).toMatchObject({
      into: 'client',
      couldBe: ['contacts', 'companies'],
    })
  })
})
