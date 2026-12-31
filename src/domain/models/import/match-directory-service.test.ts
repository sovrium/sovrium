/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { EMPTY_APP } from '@/domain/models/app/tables/empty-app-fixture'
import { listKeyOf, NO_LAST_IMPORT, type LastImport } from './last-import-service'
import { draftMatch } from './match-draft-service'
import { landMatch, type MatchHeld } from './match-landing-service'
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

const ann = sheet('Contacts', ['Name', 'Company'], ['Ann', 'harbour'])

const company = { id: 7, name: 'Harbour', source_id: 'c-1' }

/** The company the last import brought, deleted for good since. */
const remembered: LastImport = {
  fields: {},
  records: new Map([
    [
      'companies',
      new Map([
        ['c-1', { list: listKeyOf('crm', 'Companies'), fields: { name: ['Harbour'] as const } }],
      ]),
    ],
  ]),
}

const linkOf = (held: Partial<MatchHeld>) => landed(ann, held).links[0]

describe('directoryOf', () => {
  test('finds a live record before one in the bin', () => {
    const live = { ...company, id: 8, source_id: 'c-2' }
    const held = {
      rows: new Map([['companies', [live]]]),
      binned: new Map([['companies', [company]]]),
    }
    expect(linkOf(held)).toMatchObject({ tied: 1, tiedInBin: 0 })
    expect(landed(ann, held).compared.flatMap((one) => one.records)).toMatchObject([
      { fields: { company: { value: 8 } } },
    ])
  })

  test('ties a name to the record in the bin, and adds none', () => {
    const binned = new Map([['companies', [company]]])
    expect(linkOf({ binned })).toMatchObject({ tied: 1, tiedInBin: 1, added: 0 })
  })

  test('adds no record again that was deleted for good', () => {
    expect(linkOf({ rows: new Map([['companies', []]]), last: remembered })).toMatchObject({
      tied: 0,
      added: 0,
      untied: { deleted: 1 },
    })
  })
})
