/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { EMPTY_APP } from '@/domain/models/app/tables/empty-app-fixture'
import { NO_LAST_IMPORT, type LastImport } from './last-import-service'
import { draftMatch } from './match-draft-service'
import { identifiedFieldOf, withTellingColumns } from './match-identity-service'
import type { CanonicalBase } from './canonical-base'
import type { ImportMatchFile } from './import-match-file'

const app = [
  {
    name: 'contacts',
    fields: [
      { name: 'name', type: 'single-line-text' },
      { name: 'email', type: 'email', unique: true },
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
    identities: { [table.sourceId]: 'row-position' },
    parsed: { tables: app },
    into: { ...EMPTY_APP, tables: app },
    file,
    last,
  })

const people = (...rows: readonly (readonly string[])[]) =>
  sheet('Contacts', ['Name', 'Email'], ...rows)

const idsOf = (draft: ReturnType<typeof draftOf>) =>
  withTellingColumns(draft).base.tables[0]?.records.map((record) => record.sourceId)

const decided = (identifiedBy?: string): ImportMatchFile => ({
  decisions: [
    {
      ...{ from: 'crm', source: 'Contacts', into: 'contacts', fields: {} },
      ...(identifiedBy === undefined ? {} : { identifiedBy }),
    },
  ],
})

describe('withTellingColumns', () => {
  test('knows the rows of a new list by the column the app never repeats', () => {
    const draft = draftOf(people(['Ann', 'ann@x.example'], ['Bob', 'bob@x.example']))
    expect(idsOf(draft)).toEqual(['ann@x.example', 'bob@x.example'])
    const told = withTellingColumns(draft)
    expect(told.identifiedBy?.get('Contacts')).toBe('Email')
    expect(told.identities['Contacts']).not.toBe('row-position')
  })

  test('leaves the rows known by their number when a value is empty or repeated', () => {
    const repeated = draftOf(people(['Ann', 'a@x.example'], ['Bob', 'a@x.example']))
    expect(withTellingColumns(repeated)).toBe(repeated.input)
    const empty = draftOf(people(['Ann', 'a@x.example'], ['Bob', '']))
    expect(withTellingColumns(empty)).toBe(empty.input)
  })

  test('follows the column a decision names, and picks none itself for a list that landed', () => {
    const rows = people(['Ann', 'ann@x.example'], ['Bob', 'bob@x.example'])
    expect(idsOf(draftOf(rows, decided('Name')))).toEqual(['Ann', 'Bob'])
    const undecided = draftOf(rows, decided())
    expect(withTellingColumns(undecided)).toBe(undecided.input)
  })
})

describe('identifiedFieldOf', () => {
  test('gives the field of the app the column fills', () => {
    const rows = people(['Ann', 'ann@x.example'])
    const draft = draftMatch(withTellingColumns(draftOf(rows)))
    const [place] = draft.places
    expect(place === undefined ? '' : identifiedFieldOf(draft, place.source)).toBe('email')
  })
})
