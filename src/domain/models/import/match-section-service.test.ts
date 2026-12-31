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
import { gainedSectionOf, labelsOf, matchSectionOf } from './match-section-service'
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
    labelPlural: 'Contacts',
    fields: [
      { name: 'name', label: 'Name', type: 'single-line-text' },
      { name: 'phone', label: 'Phone', type: 'phone-number' },
      { name: 'age', label: 'Age', type: 'integer' },
    ],
    views: [
      { name: 'Everyone', permissions: { public: true } },
      { name: 'Team', permissions: { read: 'authenticated' } },
    ],
  },
]
const words = { contacts: { fields: { phone: ['mobile'], name: ['first + last'] } } }
const landing = landed(
  [
    sheet('Contacts', ['First', 'Last', 'Phone', 'Mobile', 'Age'], ['Ann', 'Lee', '1', '2', 'old']),
    sheet('Suppliers', ['Name'], ['Mill']),
  ],
  app,
  { file: { words } }
)

describe('matchSectionOf', () => {
  const section = matchSectionOf(landing, { records: true, pathOf: (table) => `/${table}` })

  test('says where every table went, a page for the lists of their own alone', () => {
    expect(section.tables).toEqual([
      {
        source: 'Contacts',
        table: 'contacts',
        label: 'Contacts',
        outcome: 'filled',
        records: 1,
        again: 'safe',
      },
      {
        source: 'Suppliers',
        table: 'suppliers',
        label: 'Suppliers',
        outcome: 'added',
        records: 1,
        path: '/suppliers',
        again: 'safe',
      },
    ])
  })

  test('says what was added, put together, kept, and shown to everyone', () => {
    expect(section.addedFields).toEqual([
      { table: 'contacts', field: 'mobile', label: 'Mobile', source: 'Mobile', couldBe: ['phone'] },
    ])
    expect(section.joinedFields).toEqual([
      { table: 'contacts', field: 'name', sources: ['First', 'Last'] },
    ])
    expect(section.keptValues).toEqual([
      { table: 'contacts', field: 'age', keptIn: 'age_original', records: 1 },
    ])
    expect(section.shownToEveryone).toEqual([{ table: 'contacts', view: 'Everyone' }])
    expect(section).not.toHaveProperty('linkedByName')
  })

  test('counts no record in a run that brings none', () => {
    const bare = matchSectionOf(landing, { records: false, pathOf: () => undefined })
    expect(bare.tables.map((one) => one.records)).toEqual([0, 0])
    expect(bare.keptValues).toEqual([])
  })
})

describe('gainedSectionOf', () => {
  test('tells the lists of their own, and only the fields an app’s table lacked', () => {
    const { created, fields } = gainedSectionOf(landing)
    expect(created.map((one) => one.name)).toEqual(['suppliers'])
    expect(fields.filter((one) => one.table === 'contacts').map((one) => one.field)).toEqual([
      'mobile',
    ])
  })
})

describe('labelsOf', () => {
  test('names everything as the screen does, what the import adds included', () => {
    const labels = labelsOf(landing)
    expect(labels.table('contacts')).toBe('Contacts')
    expect(labels.field('contacts', 'phone')).toBe('Phone')
    expect(labels.field('contacts', 'mobile')).toBe('Mobile')
    expect(labels.field('contacts', 'age_original')).toBe('Age (original)')
    expect(labels.table('unknown')).toBe('unknown')
  })
})
