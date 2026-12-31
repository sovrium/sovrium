/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { dropLeavingFieldTriggers, leavingTriggerNames } from './leaving-field-triggers'
import type { Table } from '@/domain/models/app/tables'

const NAME = { id: 1, name: 'full_name', type: 'single-line-text' }
const NUMBER = { id: 2, name: 'number', type: 'autonumber' }
const BADGE = {
  ...{ id: 3, name: 'badge', type: 'formula' },
  ...{ formula: "CONCAT('Member: ', full_name)", resultType: 'text' },
}

const members = (...fields: readonly object[]) =>
  ({ id: 1, name: 'members', fields }) as unknown as Table

const NUMBERS = 'trigger_members_autonumber_immutable'
const FORMULAS = 'trigger_compute_members_formulas'

const leaving = (now: Table, before: Table | undefined, formulasChanged = false) =>
  [...leavingTriggerNames(now, before?.fields, formulasChanged)].toSorted()

describe('leavingTriggerNames', () => {
  test('nothing leaves a table whose autonumber and formula stay', () => {
    const table = members(NAME, NUMBER, BADGE)
    expect(leaving(table, table)).toEqual([])
  })

  test('the trigger of a removed autonumber leaves', () => {
    expect(leaving(members(NAME, BADGE), members(NAME, NUMBER, BADGE))).toEqual([NUMBERS])
  })

  test('the trigger of a renamed autonumber leaves, to be written again', () => {
    const renamed = members(NAME, { ...NUMBER, name: 'card' }, BADGE)
    expect(leaving(renamed, members(NAME, NUMBER, BADGE))).toEqual([NUMBERS])
  })

  test('the trigger of a removed text formula leaves', () => {
    expect(leaving(members(NAME, NUMBER), members(NAME, NUMBER, BADGE), true)).toEqual([FORMULAS])
  })

  test('one an earlier version left behind leaves too, though no formula changed', () => {
    expect(leaving(members(NAME), members(NAME))).toEqual([FORMULAS, NUMBERS])
  })

  test('with no previous definition, the autonumber trigger is written again', () => {
    expect(leaving(members(NAME, NUMBER, BADGE), undefined)).toEqual([NUMBERS])
  })
})

/** What is run on a table whose autonumber leaves, beside a formula that stays. */
const statementsOn = async (dialect: 'postgres' | 'sqlite') => {
  const run: string[] = []
  const triggers = [
    { name: NUMBERS, function: 'prevent_members_autonumber_update', elsewhere: false },
    { name: FORMULAS, function: 'compute_members_formulas', elsewhere: false },
  ]
  const tx = {
    dialect,
    unsafe: async (sql: string) => {
      if (sql.includes('pg_trigger')) return triggers
      run.push(sql)
      return []
    },
  }
  await Effect.runPromise(dropLeavingFieldTriggers(tx, members(NAME, BADGE), new Set([NUMBERS])))
  return run
}

describe('dropLeavingFieldTriggers', () => {
  test('takes away the trigger that leaves and its function, and no other', async () => {
    expect(await statementsOn('postgres')).toEqual([
      `DROP TRIGGER IF EXISTS ${NUMBERS} ON members`,
      'DROP FUNCTION IF EXISTS prevent_members_autonumber_update()',
    ])
  })

  test('has nothing to do on SQLite', async () => {
    expect(await statementsOn('sqlite')).toEqual([])
  })
})
