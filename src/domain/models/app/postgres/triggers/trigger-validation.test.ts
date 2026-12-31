/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validatePostgresDeclarations } from '../postgres-validation'
import { triggerFunctionNames, triggersRefusal } from './trigger-validation'

const NORMALISE = {
  name: 'normalise_email',
  returns: 'trigger',
  language: 'plpgsql',
  body: 'BEGIN NEW.email := lower(NEW.email); RETURN NEW; END',
}

const TRIGGER: { readonly name: string; readonly table: string; readonly function: string } = {
  name: 'contacts_normalise',
  table: 'contacts',
  function: 'normalise_email',
}

const TABLES = [
  { name: 'contacts', fields: [] },
  { name: 'remote', fields: [], source: {} },
]

const refusalOf = (
  trigger: Partial<typeof TRIGGER> = {},
  declared: Partial<typeof NORMALISE> & Record<string, unknown> = {}
) => triggersRefusal([{ ...TRIGGER, ...trigger }], TABLES, [{ ...NORMALISE, ...declared }])

describe('triggersRefusal', () => {
  test('accepts a trigger on a declared table running a declared plpgsql trigger function', () => {
    expect(refusalOf()).toBeUndefined()
  })

  test('refuses a name the engine keeps', () => {
    expect(refusalOf({ name: 'sovrium_audit' })).toBe(
      'postgres.triggers: names starting with sovrium are kept for the engine: choose another name.'
    )
  })

  test('refuses a table the app does not declare, and one whose records live elsewhere', () => {
    expect(refusalOf({ table: 'memos' })).toBe(
      'postgres.triggers: the trigger "contacts_normalise" fires on "memos", which this app does not declare.'
    )
    expect(refusalOf({ table: 'remote' })).toBe(
      'postgres.triggers: the trigger "contacts_normalise" fires on "remote", whose records live in another database: a trigger runs on a table of this database.'
    )
  })

  test('refuses a function that is undeclared, returns a value, is written in sql or takes arguments or a call', () => {
    expect(refusalOf({ function: 'stamp_memo' })).toBe(
      'postgres.triggers: the trigger "contacts_normalise" runs the function "stamp_memo", which postgres.functions does not declare.'
    )
    expect(refusalOf({}, { returns: 'integer' })).toBe(
      'postgres.triggers: the trigger "contacts_normalise" runs the function "normalise_email", which does not return a trigger.'
    )
    expect(refusalOf({}, { language: 'sql' })).toBe(
      'postgres.triggers: the trigger "contacts_normalise" runs the function "normalise_email", which is written in sql: a trigger function is written in plpgsql.'
    )
    const signature =
      'The function "normalise_email" returns a trigger, so it takes no arguments and no call: a trigger passes it the record instead.'
    expect(refusalOf({}, { arguments: [{ name: 'prefix', type: 'text' }] })).toBe(signature)
    expect(refusalOf({}, { call: ['admin'] })).toBe(signature)
  })

  test('names the functions the triggers run', () => {
    expect([...triggerFunctionNames([TRIGGER, { ...TRIGGER, function: 'other' }])]).toEqual([
      'normalise_email',
      'other',
    ])
  })
})

describe('validatePostgresDeclarations with triggers', () => {
  test('checks a trigger before the functions, and lifts the trigger refusal for a function a trigger names', () => {
    const app = (triggers: readonly unknown[]) =>
      ({
        tables: [{ name: 'contacts', fields: [] }],
        postgres: { functions: [NORMALISE], triggers },
      }) as Parameters<typeof validatePostgresDeclarations>[0]
    expect(validatePostgresDeclarations(app([TRIGGER]))).toBe(true)
    expect(validatePostgresDeclarations(app([]))).toBe(
      'The function "normalise_email" returns a trigger, but no entry of postgres.triggers names it: declare the trigger, or remove the function.'
    )
    expect(validatePostgresDeclarations(app([{ ...TRIGGER, function: 'stamp_memo' }]))).toBe(
      'postgres.triggers: the trigger "contacts_normalise" runs the function "stamp_memo", which postgres.functions does not declare.'
    )
  })
})
