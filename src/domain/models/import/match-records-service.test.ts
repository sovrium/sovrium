/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { EMPTY_APP } from '@/domain/models/app/tables/empty-app-fixture'
import { linkKey } from './link-pairing-service'
import { draftMatch } from './match-draft-service'
import { landMatch } from './match-landing-service'
import { relinked } from './match-records-service'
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
    name: 'deals',
    fields: [
      { name: 'name', type: 'single-line-text' },
      { name: 'amount', type: 'currency' },
      { name: 'stage', type: 'single-select', options: ['Won'] },
    ],
  },
]
const words = {
  deals: { fields: { name: ['first + last'] }, choices: { stage: { Won: ['signed'] } } },
}

const recordsOf = (table: CanonicalBase['tables'][number]) =>
  landed([table], app, { file: { words } }).tables[0]?.fitted.records

describe('fitRecords', () => {
  test('converts what fits, and keeps as written what does not', () => {
    const records = recordsOf(
      sheet('Deals', ['Name', 'Amount', 'Stage'], ['A', '12.5', 'Signed'], ['B', 'a lot', ''])
    )
    expect(records?.[0]).toMatchObject({
      values: { name: 'A', amount: 12.5, stage: 'Won' },
      kept: {},
    })
    expect(records?.[1]).toMatchObject({ values: { name: 'B' }, kept: { amount: 'a lot' } })
  })

  test('puts the parts of a name together in the word’s order, an empty one leaving no space', () => {
    const records = recordsOf(sheet('Deals', ['Last', 'First'], ['Lee', 'Ann'], ['Cy', '']))
    expect(records?.map((one) => one.values['name'])).toEqual(['Ann Lee', 'Cy'])
  })

  test('leaves the values of an added field as the source had them', () => {
    expect(recordsOf(sheet('Deals', ['Notes'], ['x']))?.[0]?.gained).toEqual({ Notes: 'x' })
  })
})

describe('relinked', () => {
  test('gives every link the id its record is kept under', () => {
    const one = { kind: 'link', table: 'T', record: '1' } as const
    expect(relinked([one, 'text'], linkKey)).toEqual([
      { ...one, record: linkKey('T', '1') },
      'text',
    ])
  })
})
