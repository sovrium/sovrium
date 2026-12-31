/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { readerContextOf, scopeTablesOfRule, readerRowRule } from './reader-row-rule-service'
import type { RowLevelWhen } from './permissions'

const ownRows = { field: 'manager_id', operator: 'eq', value: '$currentUser.id' } as RowLevelWhen
const published = { field: 'status', operator: 'eq', value: 'published' } as RowLevelWhen
const byClient = {
  field: 'client_id',
  operator: 'in',
  value: '$currentUser.assignments.clients',
} as RowLevelWhen

const tableWith = (when: RowLevelWhen) => ({ rowLevelPermissions: { read: { when } } })
const member = { userId: 'u1', role: 'member' }
const none = readerContextOf(member, new Map<string, readonly string[]>())
const anonymous = readerContextOf(undefined, new Map<string, readonly string[]>())

describe('readerRowRule', () => {
  test('a table with no read rule admits every row', () => {
    expect(readerRowRule({}, member, {}).kind).toBe('all')
    expect(readerRowRule(undefined, undefined, {}).kind).toBe('all')
  })

  test('an admin or an unrestricted reader reads every row', () => {
    expect(readerRowRule(tableWith(ownRows), { userId: 'a', role: 'admin' }, {}).kind).toBe('all')
    expect(
      readerRowRule(tableWith(ownRows), { userId: 'e', role: 'member', isUnrestricted: true }, {})
        .kind
    ).toBe('all')
  })

  test('a signed-in reader is admitted only the rows the rule shows her', () => {
    const rule = readerRowRule(tableWith(ownRows), member, {})
    if (rule.kind !== 'check') throw new Error('expected a check')
    expect(rule.admits({ manager_id: 'u1' }, none)).toBe(true)
    expect(rule.admits({ manager_id: 'u2' }, none)).toBe(false)
  })

  test('an anonymous reader under a rule naming the signed-in person reads no row', () => {
    expect(readerRowRule(tableWith(ownRows), undefined, {}).kind).toBe('none')
  })

  test('an anonymous reader under a rule naming no one is judged by it like anyone else', () => {
    const rule = readerRowRule(tableWith(published), undefined, {})
    if (rule.kind !== 'check') throw new Error('expected a check')
    expect(rule.admits({ status: 'published' }, anonymous)).toBe(true)
    expect(rule.admits({ status: 'draft' }, anonymous)).toBe(false)
  })

  test('a rule over assignments names its scope tables and reads the loaded ones', () => {
    const rule = readerRowRule(tableWith(byClient), member, {})
    if (rule.kind !== 'check') throw new Error('expected a check')
    expect(rule.scopeTables).toEqual(['clients'])
    const assignments = readerContextOf(member, new Map([['clients', ['c1']]]))
    expect(rule.admits({ client_id: 'c1' }, assignments)).toBe(true)
    expect(rule.admits({ client_id: 'c2' }, assignments)).toBe(false)
  })

  test('a boolean field stored as 1/0 (SQLite) is judged as the records API reads it', () => {
    const pinned = { field: 'pinned', operator: 'eq', value: true } as RowLevelWhen
    const table = { ...tableWith(pinned), fields: [{ name: 'pinned', type: 'checkbox' }] }
    const rule = readerRowRule(table, member, {})
    if (rule.kind !== 'check') throw new Error('expected a check')
    expect(rule.admits({ pinned: 1 }, none)).toBe(true)
    expect(rule.admits({ pinned: 0 }, none)).toBe(false)
    expect(rule.admits({ pinned: true }, none)).toBe(true)
  })
})

describe('scopeTablesOfRule', () => {
  test('collects scopes across a group, in both spellings', () => {
    const group = {
      logic: 'or',
      conditions: [
        byClient,
        {
          field: 'site_id',
          operator: 'in',
          value: { kind: 'currentUser', path: { kind: 'assignment', tableSlug: 'sites' } },
        },
        published,
      ],
    } as unknown as RowLevelWhen
    expect(scopeTablesOfRule(group)).toEqual(['clients', 'sites'])
  })
})

describe('a rule on a user field holding several people', () => {
  test('is judged by the people the record names', () => {
    const table = {
      ...tableWith({
        field: 'reviewers',
        operator: 'neq',
        value: '$currentUser.id',
      } as RowLevelWhen),
      fields: [{ name: 'reviewers', type: 'user', allowMultiple: true }],
    }
    const rule = readerRowRule(table, member, {})
    if (rule.kind !== 'check') throw new Error('expected a check')
    expect(rule.admits({ reviewers: ['u2'] }, none)).toBe(true)
    expect(rule.admits({ reviewers: ['u2', 'u1'] }, none)).toBe(false)
    expect(rule.admits({ reviewers: '["u2","u1"]' }, none)).toBe(false)
    expect(rule.admits({ reviewers: [] }, none)).toBe(false)
  })
})
