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
import { HELD_ROWS } from './seed-emission-service'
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

const people = (...companies: readonly string[]) =>
  sheet('Contacts', ['Name', 'Company'], ...companies.map((company) => ['Someone', company]))

const linkOf = (landing: ReturnType<typeof landed>, record: number) =>
  landing.tables[0]?.fitted.records[record]?.values['company']

describe('tieNames', () => {
  test('ties a name to the record of the same import that shows it', () => {
    const landing = landed([sheet('Companies', ['Name'], ['Harbour']), people('HARBOUR')], app)
    expect(landing.links[0]).toMatchObject({ tied: 1, added: 0, untied: {} })
  })

  test('ties a name to a record the app holds, by its id there', () => {
    const rows = { companies: [{ id: 7, name: 'Harbour' }] }
    expect(linkOf(landed([people('harbour')], app, { rows }), 0)).toEqual([
      { kind: 'link', table: HELD_ROWS, record: '7' },
    ])
  })

  test('adds a name found nowhere once, as first written', () => {
    const landing = landed([people('Harbour Co', 'harbour co.')], app)
    expect(landing.links[0]).toMatchObject({ tied: 2, added: 1 })
    const companies = landing.mapped.find((one) => one.name === 'companies')
    expect(companies?.source.records).toEqual([
      { sourceId: 'name:harbourco', values: { name: 'Harbour Co' } },
    ])
  })

  test('finds a record an earlier import added by its name, renamed since', () => {
    const rows = { companies: [{ id: 7, name: 'New name', source_id: 'name:harbour' }] }
    expect(landed([people('Harbour')], app, { rows }).links[0]).toMatchObject({ tied: 1, added: 0 })
  })

  test('ties a name two records have to neither, and keeps it', () => {
    const rows = {
      companies: [
        { id: 1, name: 'Harbour' },
        { id: 2, name: 'Harbour' },
      ],
    }
    const landing = landed([people('Harbour')], app, { rows })
    expect(landing.links[0]).toMatchObject({ tied: 0, added: 0, untied: { several: 1 } })
    expect(landing.keeping.map((one) => one.name)).toEqual(['company_original'])
  })

  test('never adds a name to a table every organisation shares', () => {
    const landing = landed([people('Harbour')], app, { closed: ['companies'] })
    expect(landing.links[0]).toMatchObject({ tied: 0, added: 0, untied: { shared: 1 } })
    expect(landing.receiving.map((one) => one.name)).toEqual(['contacts'])
  })
})
