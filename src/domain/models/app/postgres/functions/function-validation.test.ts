/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isPostgresTypeSpelling } from '../postgres-validation'
import {
  callerRolesOf,
  declaredRoleNames,
  functionsRefusal,
  POSTGRES_RESERVED_WORDS,
} from './function-validation'
import type { PostgresFunction } from './function'

const REVENUE: PostgresFunction = {
  name: 'customer_revenue',
  arguments: [{ name: 'customer', type: 'integer' }],
  returns: 'numeric',
  language: 'sql',
  body: 'SELECT coalesce(sum(amount), 0) FROM orders WHERE customer_id = customer',
  call: ['admin', 'member'],
}

const app = { auth: { roles: [{ name: 'accountant' }] } }

const refusalOf = (changes: Partial<PostgresFunction>, onApp: object = {}) =>
  functionsRefusal([{ ...REVENUE, ...changes }], onApp, isPostgresTypeSpelling)

/** One trigger function a trigger names, declaring `volatility` or none. */
const triggerFunction = (volatility?: PostgresFunction['volatility']) =>
  functionsRefusal(
    [
      {
        ...REVENUE,
        returns: 'trigger',
        language: 'plpgsql',
        arguments: [],
        call: undefined,
        ...(volatility === undefined ? {} : { volatility }),
      },
    ],
    {},
    isPostgresTypeSpelling,
    new Set(['customer_revenue'])
  )

describe('functionsRefusal', () => {
  test('accepts the function as declared, and a 63-character name', () => {
    expect(refusalOf({})).toBeUndefined()
    expect(refusalOf({ name: `revenue_${'x'.repeat(55)}` })).toBeUndefined()
  })

  test('refuses a reserved word naming a function, an argument and a result column', () => {
    expect(refusalOf({ name: 'select' })).toBe(
      'postgres.functions: "select" is a word PostgreSQL reserves, so it cannot name a function: choose another name.'
    )
    expect(refusalOf({ arguments: [{ name: 'select', type: 'integer' }] })).toBe(
      'postgres.functions: "select" is a word PostgreSQL reserves, so it cannot name a function argument: choose another name.'
    )
    expect(refusalOf({ returns: { table: [{ name: 'select', type: 'text' }] } })).toBe(
      'postgres.functions: "select" is a word PostgreSQL reserves, so it cannot name a result column: choose another name.'
    )
    expect(POSTGRES_RESERVED_WORDS.has('user')).toBe(true)
  })

  test('refuses a name the engine keeps', () => {
    expect(refusalOf({ name: 'sovrium_x' })).toBe(
      'postgres.functions: names starting with sovrium are kept for the engine: choose another name.'
    )
  })

  test('refuses a NUL in the body at its position', () => {
    expect(refusalOf({ body: 'SELECT 1\u0000' })).toBe(
      'The body of the function "customer_revenue" holds a NUL character at position 9: remove it instead.'
    )
  })

  test('refuses call on a volatile function, and accepts it on the default', () => {
    expect(refusalOf({ volatility: 'volatile' })).toBe(
      'The function "customer_revenue" is volatile, so it cannot be called over HTTP: a function the API calls only reads. Declare it stable or immutable, or remove call.'
    )
    expect(refusalOf({ volatility: 'volatile', call: undefined })).toBeUndefined()
  })

  test('refuses a role the app does not declare, and accepts one it does', () => {
    expect(refusalOf({ call: ['admin', 'accountant'] })).toBe(
      'The function "customer_revenue" names the role "accountant" in call, which this app does not declare.'
    )
    expect(refusalOf({ call: ['admin', 'accountant'] }, app)).toBeUndefined()
  })

  test('refuses a trigger function no trigger names, and accepts one a trigger names', () => {
    expect(refusalOf({ returns: 'trigger', call: undefined })).toBe(
      'The function "customer_revenue" returns a trigger, but no entry of postgres.triggers names it: declare the trigger, or remove the function.'
    )
    expect(
      functionsRefusal(
        [{ ...REVENUE, returns: 'trigger', language: 'plpgsql', arguments: [], call: undefined }],
        {},
        isPostgresTypeSpelling,
        new Set(['customer_revenue'])
      )
    ).toBeUndefined()
  })

  test('refuses a trigger function declared stable or immutable, and accepts volatile or none', () => {
    const sentence =
      'The function "customer_revenue" runs a trigger, which Sovrium always creates volatile: remove volatility, or declare it volatile.'
    expect(triggerFunction('stable')).toBe(sentence)
    expect(triggerFunction('immutable')).toBe(sentence)
    expect(triggerFunction('volatile')).toBeUndefined()
    expect(triggerFunction()).toBeUndefined()
  })

  test('refuses void and a type outside the grammar', () => {
    expect(refusalOf({ returns: 'void' })).toBe(
      'The PostgreSQL type "void", which the function "customer_revenue" uses, is a pseudo-type: a function takes and returns a base, enum, domain or range type.'
    )
    expect(refusalOf({ arguments: [{ name: 'customer', type: 'regclass' }] })).toContain(
      'is an object identifier type'
    )
    expect(refusalOf({ returns: 'numeric default 0' })).toContain(
      'postgres.functions cannot use "numeric default 0" for the function "customer_revenue"'
    )
  })
})

describe('roles', () => {
  test('authenticated names every declared role; no call names none', () => {
    expect(declaredRoleNames(app)).toEqual(['admin', 'member', 'viewer', 'accountant'])
    expect(callerRolesOf({ call: 'authenticated' }, app)).toEqual([
      'admin',
      'member',
      'viewer',
      'accountant',
    ])
    expect(callerRolesOf({ call: undefined }, app)).toEqual([])
  })
})
