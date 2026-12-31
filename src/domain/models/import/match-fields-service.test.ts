/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { EMPTY_APP } from '@/domain/models/app/tables/empty-app-fixture'
import { draftMatch } from './match-draft-service'
import type { CanonicalBase } from './canonical-base'
import type { ImportMatchFile } from './import-match-file'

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

const app = [
  {
    name: 'contacts',
    fields: [
      { name: 'name', type: 'single-line-text' },
      { name: 'phone', type: 'phone-number' },
      { name: 'company', type: 'relationship', relatedTable: 'companies' },
      { name: 'created', type: 'created-at' },
    ],
  },
  { name: 'companies', fields: [{ name: 'name', type: 'single-line-text' }] },
]

const words = {
  contacts: {
    fields: {
      name: ['full name', 'last name', 'first name + last name'],
      phone: ['mobile', 'tel'],
      company: ['employer'],
    },
  },
}

/** Each column of a sheet of contacts, and what became of it. */
const placed = (columns: readonly string[], decisions: ImportMatchFile['decisions'] = []) =>
  Object.fromEntries(
    draftOf([sheet('Contacts', columns)], app, { words, decisions })
      .placed.flatMap((one) => one.fields)
      .map((one) => [
        one.source.name,
        'target' in one
          ? `${one.kind} ${one.target.name}`
          : one.kind === 'added'
            ? ['added', ...one.couldBe.map((field) => field.name)].join(' ')
            : one.kind,
      ])
  )

describe('placeFields', () => {
  test('fills a field from its own name before a listed word, and adds the other beside', () => {
    expect(placed(['Mobile', 'Phone'])).toEqual({ Mobile: 'added phone', Phone: 'field phone' })
  })

  test('fills a field from the first of two listed words', () => {
    expect(placed(['Tel', 'Mobile'])).toEqual({ Tel: 'field phone', Mobile: 'added phone' })
  })

  test('puts two halves together, unless the whole is there', () => {
    expect(placed(['Last name', 'First name'])).toEqual({
      'Last name': 'field name',
      'First name': 'field name',
    })
    expect(placed(['First name', 'Last name', 'Full name'])).toEqual({
      'First name': 'added',
      'Last name': 'added',
      'Full name': 'field name',
    })
    expect(placed(['First name'])).toEqual({ 'First name': 'added' })
  })

  test('reads a text in the place of a link as a name, and never writes a computed field', () => {
    expect(placed(['Employer', 'Created'])).toEqual({ Employer: 'name company', Created: 'added' })
  })

  test('follows a decision, a field the app no longer has placed afresh', () => {
    const decision = { from: 'crm', source: 'Contacts', into: 'contacts' }
    expect(
      placed(['Tel', 'Shoe size'], [{ ...decision, fields: { 'Shoe size': 'phone', Tel: 'gone' } }])
    ).toEqual({ Tel: 'added phone', 'Shoe size': 'field phone' })
  })
})
