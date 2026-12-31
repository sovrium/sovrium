/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { EMPTY_APP } from '@/domain/models/app/tables/empty-app-fixture'
import { withTableChanges } from './match-changes-service'
import { draftMatch } from './match-draft-service'
import { landMatch } from './match-landing-service'
import type { CanonicalBase } from './canonical-base'
import type { ImportMatchFile } from './import-match-file'
import type { StoredNames } from '@/domain/models/app/tables/added-identity-service'

interface Held {
  readonly file?: ImportMatchFile
  readonly rows?: Readonly<Record<string, readonly Readonly<Record<string, unknown>>[]>>
  readonly closed?: readonly string[]
  readonly stored?: StoredNames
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
  file: ImportMatchFile = {},
  stored: StoredNames = { kind: 'none' }
) =>
  draftMatch({
    tool: 'csv',
    base: { tool: 'csv', sourceId: 'b', name: 'b', users: [], neverImportable: [], tables },
    identities: {},
    parsed: { tables: app },
    file,
    from: 'crm',
    taken: new Set(),
    into: { ...EMPTY_APP, tables: app, stored },
    accounts: true,
  })

const landed = (
  tables: CanonicalBase['tables'],
  app: ReadonlyArray<Readonly<Record<string, unknown>>>,
  { file, rows = {}, closed = [], stored }: Held = {}
) =>
  landMatch(draftOf(tables, app, file, stored), {
    rows: new Map(Object.entries(rows)),
    closed: new Set(closed),
    zone: 'UTC',
  })

const contacts = (...more: readonly unknown[]) => [
  {
    id: 1,
    name: 'contacts',
    fields: [
      { id: 1, name: 'email', label: 'Email', type: 'email', unique: true },
      { id: 4, name: 'age', label: 'Age', type: 'integer' },
      { id: 5, name: 'role', label: 'Role', type: 'single-select', options: ['Owner'] },
      ...more,
    ],
  },
]
const list = sheet(
  'Contacts',
  ['Email', 'Age', 'Role', 'Shoe size'],
  ['a@x.example', 'forty', 'Buyer', '41'],
  ['a@x.example', '30', 'Owner', '42']
)

describe('tableChangesOf', () => {
  const [change] = landed([list], contacts()).changes

  test('adds the fields the table lacked, each with a number none of its fields had', () => {
    expect(change?.fields.map((one) => one['name'])).toEqual([
      'shoe_size',
      'age_original',
      'source_id',
    ])
    const numbers = change?.fields.map((one) => Number(one['id'])) ?? []
    expect(new Set(numbers).size).toBe(3)
    expect(Math.min(...numbers)).toBeGreaterThan(1000)
  })

  test('gives a field another name while the database still holds that one', () => {
    const stored: StoredNames = {
      kind: 'read',
      relations: new Map([['contacts', ['id', 'email', 'age', 'role', 'shoe_size']]]),
      recordedTables: [],
    }
    const [over] = landed([list], contacts(), { stored }).changes
    expect(over?.fields.map((one) => one['name'])).toEqual([
      'shoe_size_2',
      'age_original',
      'source_id',
    ])
    expect(over?.fields[0]?.['label']).toBe('Shoe size')
  })

  test('adds the choices, and takes off the rule two records break', () => {
    expect(change?.options).toEqual([{ field: 'role', options: ['Buyer'] }])
    expect(change?.lifted).toEqual([{ field: 'email', rule: 'unique' }])
  })

  test('keeps a value again where an earlier import kept one', () => {
    const app = contacts({
      id: 6,
      name: 'age_original',
      label: 'Age (original)',
      type: 'long-text',
    })
    const landing = landed([list], app)
    expect(landing.keeping[0]).toMatchObject({ name: 'age_original', held: true })
    expect(landing.changes[0]?.fields.map((one) => one['name'])).not.toContain('age_original')
  })
})

describe('withTableChanges', () => {
  test('gives the config as it will be read', () => {
    const { changes } = landed([list], contacts())
    const changed = withTableChanges({ name: 'app', tables: contacts() }, changes) as {
      readonly tables: readonly {
        readonly fields: readonly Readonly<Record<string, unknown>>[]
      }[]
    }
    const fields = changed.tables[0]?.fields ?? []
    expect(fields[0]).toMatchObject({ name: 'email', unique: false })
    expect(fields[2]).toMatchObject({ name: 'role', options: ['Owner', 'Buyer'] })
    expect(fields).toHaveLength(6)
  })

  test('is the config itself when nothing changes', () => {
    const app = { tables: [] }
    expect(withTableChanges(app, [])).toBe(app)
  })
})
