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
import { withTellingColumns } from './match-identity-service'
import { heldIdsOf, withoutLeftLists } from './match-left-lists-service'
import type { CanonicalBase } from './canonical-base'
import type { ImportMatchFile } from './import-match-file'

const app = [
  {
    name: 'visits',
    fields: [
      { name: 'city', type: 'single-line-text' },
      { name: 'source_id', type: 'single-line-text' },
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

const decided = (into = 'visits', identifiedBy?: string): ImportMatchFile => ({
  decisions: [
    {
      ...{ from: 'crm', source: 'visits', into, fields: { City: 'city' } },
      ...(identifiedBy === undefined ? {} : { identifiedBy }),
    },
  ],
})

const rows = (...cities: readonly string[]) =>
  new Map([
    ['visits', cities.map((city, at) => ({ id: at + 1, source_id: `row-${at + 1}`, city }))],
  ])

const held = (live = rows(), last = NO_LAST_IMPORT) => ({ rows: live, binned: new Map(), last })

const visits = sheet('visits', ['City'], ['Dinard'], ['Cancale'])

describe('withoutLeftLists', () => {
  test('leaves out a sheet whose rows nothing tells apart, once they are in the app', () => {
    const { draft, left } = withoutLeftLists(draftOf(visits, decided()), held(rows('Dinard')))
    expect(left).toMatchObject([{ reason: 'unidentified', records: 1 }])
    expect(draft.places).toEqual([])
  })

  test('lets the same sheet land the first time', () => {
    const asked = draftOf(visits, decided())
    expect(withoutLeftLists(asked, held())).toEqual({ draft: asked, left: [] })
  })

  test('takes a column set since, unless two records there share its value', () => {
    const asked = draftMatch(withTellingColumns(draftOf(visits, decided('visits', 'City'))))
    expect(withoutLeftLists(asked, held(rows('Dinard', 'Cancale'))).left).toEqual([])
    expect(withoutLeftLists(asked, held(rows('Dinard', 'Dinard'))).left).toHaveLength(1)
  })

  test('leaves out a list whose table was taken out of the app', () => {
    const last: LastImport = { fields: { trips: ['city'] }, records: new Map() }
    const asked = draftOf(visits, decided('trips'), last)
    expect(withoutLeftLists(asked, held(rows(), last)).left).toMatchObject([
      { reason: 'table-removed', records: 0 },
    ])
  })
})

describe('heldIdsOf', () => {
  test('gives the ids of the app, of its bin and of the ones remembered', () => {
    const list = listKeyOf('crm', 'visits')
    const last: LastImport = {
      fields: {},
      records: new Map([['visits', new Map([['row-9', { list, fields: {} }]])]]),
    }
    const binned = new Map([['visits', [{ id: 5, source_id: 'row-5' }]]])
    const ids = heldIdsOf({ rows: rows('Dinard'), binned, last })
    expect([...(ids.get('visits') ?? [])]).toEqual(['row-1', 'row-5', 'row-9'])
  })
})
