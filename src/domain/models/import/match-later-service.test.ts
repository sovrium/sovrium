/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { EMPTY_APP } from '@/domain/models/app/tables/empty-app-fixture'
import { listKeyOf, NO_LAST_IMPORT, type LastImport, type LastValue } from './last-import-service'
import { draftMatch } from './match-draft-service'
import { landMatch, type MatchHeld } from './match-landing-service'
import { linkReaderOf } from './match-later-service'
import type { CanonicalBase } from './canonical-base'
import type { ImportMatchFile } from './import-match-file'

const app = [
  {
    name: 'contacts',
    label: 'Contacts',
    fields: [
      { name: 'name', label: 'Name', type: 'single-line-text' },
      { name: 'role', label: 'Role', type: 'single-select', options: ['Owner'] },
      {
        ...{ name: 'company', label: 'Company', type: 'relationship' },
        ...{ relatedTable: 'companies', displayField: 'name' },
      },
    ],
  },
  {
    name: 'companies',
    label: 'Companies',
    fields: [
      { name: 'name', label: 'Name', type: 'single-line-text' },
      { name: 'city', label: 'City', type: 'single-line-text' },
    ],
  },
]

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
    sourceId: `row-${index + 1}`,
    values: Object.fromEntries(columns.map((column, at) => [column, row[at] ?? null] as const)),
  })),
})

const draftOf = (
  table: CanonicalBase['tables'][number],
  file: ImportMatchFile = {},
  last: LastImport = NO_LAST_IMPORT
) =>
  draftMatch({
    ...{ tool: 'csv', from: 'crm', taken: new Set(), accounts: true },
    base: {
      tool: 'csv',
      sourceId: 'b',
      name: 'b',
      users: [],
      neverImportable: [],
      tables: [table],
    },
    identities: {},
    parsed: { tables: app },
    into: { ...EMPTY_APP, tables: app },
    file,
    last,
  })

const landed = (
  table: CanonicalBase['tables'][number],
  held: Partial<MatchHeld> = {},
  file: ImportMatchFile = {}
) =>
  landMatch(draftOf(table, file, held.last), {
    ...{ rows: new Map(), closed: new Set<string>(), zone: 'UTC' },
    ...held,
  })

const contacts = (role: string) => sheet('Contacts', ['Name', 'Role'], ['Ann', role])

const remembering = (fields: Readonly<Record<string, LastValue>>): LastImport => ({
  fields: { contacts: ['name', 'role'] },
  records: new Map([
    ['contacts', new Map([['row-1', { list: listKeyOf('crm', 'Contacts'), fields }]])],
  ]),
})

const ann = { id: 1, source_id: 'row-1', name: 'Ann', role: 'Owner' }

describe('compareRecords', () => {
  test('asks for a choice the first time a record has it', () => {
    const landing = landed(contacts('Buyer'))
    expect(landing.changes[0]?.options).toHaveLength(1)
    expect(landing.seed.files[0]?.records[0]?.fields).toMatchObject({ role: 'Buyer' })
  })

  test('puts back no choice taken out of the app that nothing written has', () => {
    const last = remembering({ name: ['Ann', 'Ann'], role: ['Buyer', 'Buyer'] })
    const landing = landed(contacts('Buyer'), { rows: new Map([['contacts', [ann]]]), last })
    expect(landing.changes.flatMap((one) => one.options)).toEqual([])
    expect(landing.seed.files[0]?.records[0]?.fields).not.toHaveProperty('role')
  })
})

describe('linkReaderOf', () => {
  const [, companies] = draftOf(contacts('')).app
  const held = {
    rows: new Map([['companies', [{ id: 7, source_id: 'c-1', name: 'Harbour' }]]]),
    binned: new Map([['companies', [{ id: 8, source_id: 'c-2', name: 'Vogt' }]]]),
    last: {
      fields: {},
      records: new Map([['companies', new Map([['c-3', { fields: {} }]])]]),
    },
  }
  const arriving = [
    {
      ...{ table: 'companies', fields: [], lists: [], keeping: new Set<string>() },
      records: ['c-1', 'c-2', 'c-3', 'c-4'].map((id) => ({
        key: `key-${id}`,
        fields: { source_id: id, name: id },
      })),
    },
  ]
  const links = linkReaderOf(companies === undefined ? [] : [companies], arriving, held)

  test('leads a record to its row, in the bin or not', () => {
    const keys = ['key-c-1', 'key-c-2', 'key-c-4']
    expect(keys.map((key) => links.idOf('companies', key))).toEqual(['7', '8', undefined])
  })

  test('knows a record deleted for good from one on its way', () => {
    const isGone = (key: string) =>
      links.isGone('companies', { key } as Parameters<typeof links.isGone>[1])
    expect([isGone('key-c-1'), isGone('key-c-3'), isGone('key-c-4')]).toEqual([false, true, false])
    expect(links.isGone('companies', '9')).toBe(true)
  })

  test('calls a record by the name the app shows', () => {
    expect(links.nameOf('companies', '7')).toBe('Harbour')
  })
})
