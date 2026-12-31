/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { appTablesOf } from './match-app-service'
import { liftedRulesOf, uniqueFieldsOf } from './match-rules-service'

const [contacts] = appTablesOf(
  {
    tables: [
      {
        name: 'contacts',
        fields: [
          { name: 'name', type: 'single-line-text', required: true },
          { name: 'email', type: 'email', unique: true },
          { name: 'code', type: 'single-line-text', unique: { across: 'all-organizations' } },
          { name: 'status', type: 'single-line-text', required: true, default: 'New' },
        ],
      },
    ],
  },
  undefined
)

const record = (id: string, values: Readonly<Record<string, unknown>>) => ({ id, values })
const lifted = (
  records: readonly ReturnType<typeof record>[],
  held: readonly Readonly<Record<string, unknown>>[] = []
) => liftedRulesOf([{ table: contacts!, records }], new Map([['contacts', held]]))

describe('liftedRulesOf', () => {
  test('lifts nothing the records follow, a default filling an empty field', () => {
    expect(lifted([record('1', { name: 'A', email: 'a@x' }), record('2', { name: 'B' })])).toEqual(
      []
    )
  })

  test('lifts a rule broken, with how many records break it', () => {
    expect(
      lifted([record('1', { email: 'a@x' }), record('2', { name: 'B', email: 'a@x' })])
    ).toEqual([
      { table: 'contacts', field: 'name', rule: 'required', records: 1 },
      { table: 'contacts', field: 'email', rule: 'unique', records: 2 },
    ])
  })

  test('counts a value the app already holds, but not the record it is imported over', () => {
    const held = [{ source_id: '1', email: 'a@x' }]
    expect(lifted([record('1', { name: 'A', email: 'a@x' })], held)).toEqual([])
    expect(lifted([record('2', { name: 'A', email: 'a@x' })], held)).toHaveLength(1)
  })

  test('never lifts a rule held between organisations', () => {
    const same = { name: 'A', code: 'X' }
    expect(lifted([record('1', same), record('2', same)])).toEqual([])
    expect(uniqueFieldsOf(contacts!).map((one) => one.name)).toEqual(['email'])
  })
})
