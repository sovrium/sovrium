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
import { laterSectionOf, listTallyOf } from './match-later-section-service'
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
      { name: 'source_id', label: 'Source id', type: 'single-line-text' },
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

const list = listKeyOf('crm', 'Companies')
const past = (fields: Readonly<Record<string, LastValue>>) => ({ list, fields })

/** Four companies last time: one changed on both sides, one deleted here, one deleted there. */
const last: LastImport = {
  fields: { companies: ['name', 'city'] },
  records: new Map([
    [
      'companies',
      new Map([
        ['row-1', past({ name: ['Harbour', 'Harbour'], city: ['Dinard', 'Dinard'] })],
        ['row-2', past({})],
        ['row-9', past({})],
      ]),
    ],
  ]),
}

const landing = landed(
  sheet('Companies', ['Name', 'City'], ['Harbour', 'Brest'], ['Vogt', 'Lyon'], ['Quay', 'Nice']),
  {
    last,
    rows: new Map([
      [
        'companies',
        [
          { id: 1, source_id: 'row-1', name: 'Harbour', city: 'Cancale' },
          { id: 9, source_id: 'row-9', name: 'Old', city: 'Paris' },
        ],
      ],
    ]),
  }
)

describe('laterSectionOf', () => {
  test('tells what the app keeps, and what is deleted on either side', () => {
    expect(laterSectionOf(landing, true)).toEqual({
      keptChanges: [
        {
          ...{ table: 'companies', record: 'Harbour', field: 'city' },
          ...{ kept: 'Cancale', source: 'Brest' },
        },
      ],
      leftDeleted: [{ table: 'companies', records: 1 }],
      goneFromSource: [{ table: 'companies', records: 1 }],
    })
  })

  test('says nothing of the records for a run that brings none', () => {
    expect(laterSectionOf(landing, false)).toEqual({})
  })

  test('names a field taken out of the app, and why it is left out', () => {
    const file = {
      decisions: [
        {
          ...{ from: 'crm', source: 'Companies', into: 'companies' },
          fields: { Name: 'name', Diet: 'diet' },
        },
      ],
    }
    const without = landed(
      sheet('Companies', ['Name', 'Diet'], ['Harbour', 'none']),
      { last: { ...last, fields: { companies: ['name', 'diet'] } } },
      file
    )
    expect(laterSectionOf(without, true).leftOut).toEqual([
      { source: 'Companies.Diet', reason: 'the field was taken out of the app' },
    ])
  })
})

describe('listTallyOf', () => {
  test('counts the records of a list by what the import does to them', () => {
    const [place] = landing.draft.places
    expect(place === undefined ? undefined : listTallyOf(landing, place)).toEqual({
      ...{ added: 1, changed: 0, same: 1, deleted: 1 },
    })
  })
})
