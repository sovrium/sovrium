/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  projectRowRule,
  rowReadClauseOf,
  rowRuleBatchFilter,
} from './row-level-rule-projection-service'
import type { CurrentUserContext } from './row-level-evaluator-service'
import type { RowLevelPermissions } from '@/domain/models/app/tables/permissions'

const ctx = (overrides: Partial<CurrentUserContext> = {}): CurrentUserContext => ({
  userId: 'user-1',
  email: 'alice@example.com',
  role: 'member',
  isUnrestricted: false,
  assignments: new Map([['clients', ['c1', 'c2']]]),
  heldFields: new Map(),
  ...overrides,
})

const owned: RowLevelPermissions = {
  read: { when: { field: 'owner_id', operator: 'eq', value: '$currentUser.id' } },
  write: {
    when: { field: 'client_id', operator: 'in', value: '$currentUser.assignments.clients' },
  },
}

describe('projectRowRule', () => {
  test('a table without a rule for the operation is not scoped', () => {
    expect(projectRowRule(undefined, 'read', ctx())).toBe('no-rlp')
    expect(projectRowRule(owned, 'delete', ctx())).toBe('no-rlp')
  })

  test('an unrestricted caller bypasses the rule', () => {
    expect(projectRowRule(owned, 'read', ctx({ isUnrestricted: true }))).toBe('bypass')
  })

  test('a single triple projects to a leaf over the resolved value', () => {
    expect(projectRowRule(owned, 'read', ctx())).toEqual({
      field: 'owner_id',
      operator: 'equals',
      value: 'user-1',
    })
  })

  test('an empty `in` list matches nothing', () => {
    expect(projectRowRule(owned, 'write', ctx({ assignments: new Map([['clients', []]]) }))).toBe(
      'empty'
    )
  })

  test('a composite rule projects to a tree', () => {
    const rlp: RowLevelPermissions = {
      read: {
        when: {
          logic: 'or',
          conditions: [
            { field: 'owner_id', operator: 'eq', value: '$currentUser.id' },
            { field: 'public', operator: 'eq', value: true },
          ],
        },
      },
    }
    const projected = projectRowRule(rlp, 'read', ctx())
    expect(projected).toHaveProperty('or')
  })
})

describe('rowRuleBatchFilter', () => {
  test('ANDs the ids with the read and mutation rules', () => {
    expect(rowRuleBatchFilter(['1', '2'], owned, ctx(), 'write')).toEqual({
      and: [
        { field: 'id', operator: 'in', value: ['1', '2'] },
        { field: 'owner_id', operator: 'equals', value: 'user-1' },
        { field: 'client_id', operator: 'in', value: ['c1', 'c2'] },
      ],
    })
  })

  test('a rule that does not apply adds no clause', () => {
    expect(rowRuleBatchFilter(['1'], owned, ctx(), 'delete')).toEqual({
      and: [
        { field: 'id', operator: 'in', value: ['1'] },
        { field: 'owner_id', operator: 'equals', value: 'user-1' },
      ],
    })
  })

  test('a rule admitting nothing makes the whole batch empty', () => {
    const noClients = ctx({ assignments: new Map([['clients', []]]) })
    expect(rowRuleBatchFilter(['1'], owned, noClients, 'write')).toBe('empty')
  })
})

describe('rowReadClauseOf', () => {
  test('no rule, or an unrestricted reader, reads every row', () => {
    expect(rowReadClauseOf(undefined, ctx())).toEqual({ kind: 'every-row' })
    expect(rowReadClauseOf(owned, ctx({ isUnrestricted: true }))).toEqual({ kind: 'every-row' })
  })

  test('a rule the reader resolves is the clause the read ANDs on', () => {
    expect(rowReadClauseOf(owned, ctx())).toEqual({
      kind: 'clause',
      node: { field: 'owner_id', operator: 'equals', value: 'user-1' },
    })
  })

  test('an in over no assignment, or a rule that cannot be projected, admits no row', () => {
    const assigned: RowLevelPermissions = {
      read: {
        when: { field: 'client_id', operator: 'in', value: '$currentUser.assignments.sites' },
      },
    }
    expect(rowReadClauseOf(assigned, ctx())).toEqual({ kind: 'no-row' })
    const unknown = {
      read: { when: { field: 'x', operator: 'like', value: 'y' } },
    } as unknown as RowLevelPermissions
    expect(rowReadClauseOf(unknown, ctx())).toEqual({ kind: 'no-row' })
  })

  test('inside a group, a leaf that cannot be resolved matches no row and its sibling answers', () => {
    const either = {
      read: {
        when: {
          logic: 'or',
          conditions: [
            { field: 'x', operator: 'like', value: 'y' },
            { field: 'status', operator: 'eq', value: 'published' },
          ],
        },
      },
    } as unknown as RowLevelPermissions
    expect(rowReadClauseOf(either, ctx())).toEqual({
      kind: 'clause',
      node: {
        or: [
          { field: 'id', operator: 'in', value: [] },
          { field: 'status', operator: 'equals', value: 'published' },
        ],
      },
    })
  })
})
