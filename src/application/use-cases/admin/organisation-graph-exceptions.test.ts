/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { deriveExceptions } from './organisation-graph-exceptions'
import type { App } from '@/domain/models/app'

/** The literal a row predicate compares against — it must reach no field. */
const PREDICATE_LITERAL = 'ROW-SCOPE-LITERAL-UNIT'

/** One app carrying whatever tables a case needs, and nothing else. */
const appWith = (tables: unknown): App => ({ name: 'exceptions', tables }) as unknown as App

const invoices = (extra: Record<string, unknown>): unknown => ({
  id: 1,
  name: 'invoices',
  fields: [{ id: 1, name: 'reference', type: 'single-line-text' }],
  ...extra,
})

describe('deriveExceptions — field scope', () => {
  test('When a column is restricted to roles Then the roles are published verbatim', () => {
    const [exception] = deriveExceptions(
      appWith([
        invoices({
          permissions: { read: 'all', fields: [{ field: 'amount', read: ['engineer'] }] },
        }),
      ])
    )

    expect(exception?.scope).toBe('field')
    expect(exception?.op).toBe('read')
    expect(exception?.field).toBe('amount')
    expect(exception?.rung).toBe('roles')
    expect(exception?.roles).toEqual(['engineer'])
  })

  test('When the restriction names a group Then the `group:` prefix survives', () => {
    // `group:` is a convention the evaluator decodes at RUNTIME, not part of the
    // declared type — stripping it here would publish a role that does not exist.
    const [exception] = deriveExceptions(
      appWith([
        invoices({ permissions: { fields: [{ field: 'amount', write: ['group:finance'] }] } }),
      ])
    )

    expect(exception?.roles).toEqual(['group:finance'])
    expect(exception?.op).toBe('write')
  })

  test('When a column declares both read and write Then each is its own row', () => {
    const exceptions = deriveExceptions(
      appWith([
        invoices({ permissions: { fields: [{ field: 'amount', read: ['a'], write: ['b'] }] } }),
      ])
    )

    expect(exceptions.map((exception) => exception.op)).toEqual(['read', 'write'])
    expect(new Set(exceptions.map((exception) => exception.id)).size).toBe(2)
  })

  test('When the restriction is an open rung Then no roles are published', () => {
    const exceptions = deriveExceptions(
      appWith([
        invoices({
          permissions: {
            fields: [
              { field: 'amount', read: 'all' },
              { field: 'reference', read: 'authenticated' },
            ],
          },
        }),
      ])
    )

    expect(exceptions.map((exception) => exception.rung)).toEqual(['everyone', 'any-session'])
    expect(exceptions.every((exception) => exception.roles === undefined)).toBe(true)
  })

  test('When a column declares no op Then it contributes no row', () => {
    // An exceptions list that grew a row per unrestricted field would be a
    // census of the configuration rather than a list of what a cell cannot show.
    expect(
      deriveExceptions(appWith([invoices({ permissions: { fields: [{ field: 'amount' }] } })]))
    ).toEqual([])
  })

  test('When a table declares no narrowing at all Then it contributes nothing', () => {
    expect(deriveExceptions(appWith([invoices({ permissions: { read: ['engineer'] } })]))).toEqual(
      []
    )
  })

  test('When no table is declared Then the list is empty rather than absent', () => {
    expect(deriveExceptions(appWith(undefined))).toEqual([])
  })
})

/** One app whose `invoices` reads are filtered by the given `when` predicate. */
const rowApp = (when: unknown): App =>
  appWith([invoices({ rowLevelPermissions: { read: { when } } })])

describe('deriveExceptions — row scope', () => {
  test('When reads are filtered Then the field is published and the value is not', () => {
    const [exception] = deriveExceptions(
      rowApp({ field: 'reference', operator: 'eq', value: PREDICATE_LITERAL })
    )

    expect(exception?.scope).toBe('row')
    expect(exception?.op).toBe('read')
    expect(exception?.field).toBe('reference')
    expect(JSON.stringify(exception)).not.toContain(PREDICATE_LITERAL)
  })

  test('When the predicate is a row scope Then it names no rung and no roles', () => {
    // A rung on a row exception would claim the scoping is role-shaped, which a
    // predicate never is.
    const [exception] = deriveExceptions(
      rowApp({ field: 'reference', operator: 'eq', value: PREDICATE_LITERAL })
    )

    expect(exception?.rung).toBeUndefined()
    expect(exception?.roles).toBeUndefined()
  })

  test('When the predicate is a composite group Then every keyed field is a row', () => {
    const exceptions = deriveExceptions(
      rowApp({
        logic: 'or',
        conditions: [
          { field: 'client_id', operator: 'eq', value: 1 },
          {
            logic: 'and',
            conditions: [{ field: 'project.client_id', operator: 'eq', value: PREDICATE_LITERAL }],
          },
        ],
      })
    )

    expect(exceptions.map((exception) => exception.field)).toEqual([
      'client_id',
      'project.client_id',
    ])
    expect(JSON.stringify(exceptions)).not.toContain(PREDICATE_LITERAL)
  })

  test('When two conditions key on one field Then it yields one row, not two', () => {
    const exceptions = deriveExceptions(
      rowApp({
        conditions: [
          { field: 'owner_id', operator: 'eq', value: 1 },
          { field: 'owner_id', operator: 'neq', value: 2 },
        ],
      })
    )

    expect(exceptions.length).toBe(1)
  })

  test('When several ops are filtered Then each is its own row with a unique id', () => {
    const predicate = { field: 'owner_id', operator: 'eq', value: 7 }
    const exceptions = deriveExceptions(
      appWith([
        invoices({
          rowLevelPermissions: {
            read: { when: predicate },
            write: { when: predicate },
            delete: { when: predicate },
          },
        }),
      ])
    )

    expect(exceptions.map((exception) => exception.op)).toEqual(['read', 'write', 'delete'])
    expect(new Set(exceptions.map((exception) => exception.id)).size).toBe(3)
  })
})

describe('deriveExceptions — the list as a whole', () => {
  test('When both narrowings are declared Then both are published for one table', () => {
    const exceptions = deriveExceptions(
      appWith([
        invoices({
          permissions: { fields: [{ field: 'amount', read: ['engineer'] }] },
          rowLevelPermissions: {
            read: { when: { field: 'reference', operator: 'eq', value: 'x' } },
          },
        }),
      ])
    )

    expect(exceptions.map((exception) => exception.scope)).toEqual(['field', 'row'])
  })

  test('When an exception is published Then it addresses its table by node id', () => {
    const [exception] = deriveExceptions(
      appWith([invoices({ permissions: { fields: [{ field: 'amount', read: ['engineer'] }] } })])
    )

    expect(exception?.resourceNodeId).toBe('table:invoices')
    expect(exception?.resource).toBe('invoices')
  })

  test('When a column is declared twice Then the duplicate row is dropped', () => {
    // `permissions.fields` is an array, so a configuration may declare the same
    // column twice — and a duplicate id makes two narrowings one addressable row.
    const exceptions = deriveExceptions(
      appWith([
        invoices({
          permissions: {
            fields: [
              { field: 'amount', read: ['engineer'] },
              { field: 'amount', read: ['admin'] },
            ],
          },
        }),
      ])
    )

    expect(exceptions.length).toBe(1)
    expect(exceptions[0]?.roles).toEqual(['engineer'])
  })

  test('When a row is published Then its detail is a sentence naming the field', () => {
    const exceptions = deriveExceptions(
      appWith([
        invoices({
          permissions: { fields: [{ field: 'amount', read: ['engineer'] }] },
          rowLevelPermissions: { read: { when: { field: 'owner_id', operator: 'eq', value: 1 } } },
        }),
      ])
    )

    expect(exceptions[0]?.detail).toBe('Only engineer may read amount.')
    expect(exceptions[1]?.detail).toBe('Reads are filtered on owner_id.')
  })
})
