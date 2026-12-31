/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { EMPTY_APP } from '@/domain/models/app/tables/empty-app-fixture'
import { NO_LAST_IMPORT, type LastImport } from './last-import-service'
import { withAdoptions } from './match-adoption-service'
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

const companies = (...rows: readonly (readonly string[])[]) =>
  sheet('Companies', ['Name', 'City'], ...rows)

const added = { id: 7, name: 'Harbour', source_id: 'name:harbour' }

describe('adoptionsOf', () => {
  test('gives a record added by its name the id it has in its own list', () => {
    const { adoptions, compared } = landed(companies(['HARBOUR', 'Dinard']), {
      rows: new Map([['companies', [added]]]),
    })
    expect(adoptions).toEqual([{ table: 'companies', from: 'name:harbour', to: 'row-1' }])
    expect(compared[0]?.records).toMatchObject([{ id: 'row-1', kind: 'held', row: 7 }])
  })

  test('knows it by the name it was added under, renamed since', () => {
    const renamed = { ...added, name: 'Harbour & Sons' }
    const { adoptions } = landed(companies(['Harbour', 'Dinard']), {
      rows: new Map([['companies', [renamed]]]),
    })
    expect(adoptions).toHaveLength(1)
  })

  test('guesses nothing when two records arrive with the name', () => {
    const { adoptions } = landed(companies(['Harbour', 'Dinard'], ['Harbour', 'Brest']), {
      rows: new Map([['companies', [added]]]),
    })
    expect(adoptions).toEqual([])
  })
})

describe('withAdoptions', () => {
  test('shows the app, its bin and what is remembered under the new ids', () => {
    const held = {
      rows: new Map([['companies', [added]]]),
      binned: new Map(),
      last: {
        fields: {},
        records: new Map([['companies', new Map([['name:harbour', { fields: {} }]])]]),
      },
    }
    const after = withAdoptions(held, [{ table: 'companies', from: 'name:harbour', to: 'c-1' }])
    expect(after.rows.get('companies')).toEqual([{ ...added, source_id: 'c-1' }])
    expect([...(after.last.records.get('companies')?.keys() ?? [])]).toEqual(['c-1'])
  })
})
