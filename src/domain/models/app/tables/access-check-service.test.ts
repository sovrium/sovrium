/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  accessCheckRoleNames,
  accessCheckTableOf,
  rowRuleWords,
  ruleWords,
  wordList,
  type CheckedTableInput,
} from './access-check-service'

const EMPLOYEES: CheckedTableInput = {
  display: 'Employees',
  details: [
    { name: 'full_name', display: 'Full name' },
    { name: 'salary', display: 'Salary' },
    { name: 'badge', display: 'Badge' },
  ],
  rules: {
    read: 'authenticated',
    create: ['admin'],
    fields: [
      { field: 'salary', read: ['admin'], write: ['admin'] },
      { field: 'badge', write: ['admin', 'group:hr'] },
    ],
  },
  granted: {
    table: { read: true, create: false, update: false, delete: false },
    fields: { full_name: { read: true, write: true }, badge: { read: true, write: false } },
  },
  noSignIn: false,
}

describe('wordList', () => {
  test('joins with commas and the last joiner', () => {
    expect(wordList([])).toBe('')
    expect(wordList(['a'])).toBe('a')
    expect(wordList(['a', 'b', 'c'])).toBe('a, b and c')
    expect(wordList(['a', 'b'], 'or')).toBe('a or b')
  })
})

describe('ruleWords', () => {
  test('says each rule as the configuration declares it', () => {
    expect(ruleWords('all', 'read', 'Clients')).toBe('anyone may read Clients')
    expect(ruleWords('authenticated', 'add', 'Clients')).toBe(
      'every signed-in person may add Clients'
    )
    expect(ruleWords(['admin', 'manager'], 'read', 'Salary')).toBe(
      'only admin and manager may read Salary'
    )
    expect(ruleWords([], 'delete', 'Clients')).toBe('nobody may delete Clients')
    expect(ruleWords(['group:hr'], 'read', 'Salary')).toBe('only the hr group may read Salary')
  })

  test('invents nothing for a value it cannot say', () => {
    expect(ruleWords(undefined, 'read', 'Clients')).toBeUndefined()
    expect(ruleWords({ odd: true }, 'read', 'Clients')).toBeUndefined()
  })
})

describe('accessCheckTableOf', () => {
  test('names hidden and read-only details by their label, with the rules behind them', () => {
    const table = accessCheckTableOf(EMPLOYEES)
    expect(table).toMatchObject({ name: 'Employees', hidden: false, read: true, create: false })
    expect(table.hiddenDetails).toEqual(['Salary'])
    expect(table.readOnlyDetails).toEqual(['Badge'])
    expect(table.because).toEqual([
      'every signed-in person may read Employees',
      'only admin may add Employees',
      'only admin may read Salary',
      'only admin and the hr group may change Badge',
    ])
    expect('someRecords' in table).toBe(false)
  })

  test('answers a kind of thing the use-case did not find as hidden, every verdict false', () => {
    const table = accessCheckTableOf({ ...EMPLOYEES, granted: undefined })
    expect(table).toMatchObject({
      hidden: true,
      read: false,
      create: false,
      update: false,
      delete: false,
      hiddenDetails: [],
      readOnlyDetails: [],
    })
    expect(table.because.join(' ')).toContain('not found')
  })

  test('says why a visitor of an app nobody signs in to does not see a table', () => {
    const table = accessCheckTableOf({
      ...EMPLOYEES,
      rules: undefined,
      granted: undefined,
      noSignIn: true,
    })
    expect(table.because[0]).toContain('nobody signs in')
  })

  test('says a table declares no rule rather than inventing one', () => {
    const table = accessCheckTableOf({ ...EMPLOYEES, rules: undefined })
    expect(table.because[0]).toBe('Employees declares no access rule')
  })

  test('carries the row rule note on a visible table', () => {
    const table = accessCheckTableOf({
      ...EMPLOYEES,
      someRecords: 'only the records whose Owner is this person',
    })
    expect(table.someRecords).toBe('only the records whose Owner is this person')
  })
})

describe('rowRuleWords', () => {
  const details = [{ name: 'owner_id', display: 'Owner' }]
  const ruled = {
    read: {
      when: {
        field: 'owner_id',
        operator: 'eq',
        value: { kind: 'currentUser', path: { kind: 'scalar', name: 'id' } },
      },
      exemptRoles: ['manager'],
    },
  }

  test('says the row read rule in words', () => {
    expect(rowRuleWords(ruled, details, 'member')).toBe(
      'only the records whose Owner is this person'
    )
  })

  test('says nothing for an exempt role, or a table without a row read rule', () => {
    expect(rowRuleWords(ruled, details, 'manager')).toBeUndefined()
    expect(rowRuleWords(undefined, details, 'member')).toBeUndefined()
  })

  test('joins a group of conditions with its logic', () => {
    const group = {
      read: {
        when: {
          logic: 'or',
          conditions: [
            { field: 'status', operator: 'in', value: ['open', 'won'] },
            { field: 'owner_id', operator: 'neq', value: 'x' },
          ],
        },
      },
    }
    expect(rowRuleWords(group, details, 'member')).toBe(
      'only the records whose status is one of open or won or Owner is not x'
    )
  })
})

describe('accessCheckRoleNames', () => {
  test('lists the built-in roles, then the app roles, each once', () => {
    expect(
      accessCheckRoleNames(['admin', 'member', 'viewer'], {
        auth: { roles: [{ name: 'manager' }, { name: 'member' }] },
      })
    ).toEqual(['admin', 'member', 'viewer', 'manager'])
  })
})
