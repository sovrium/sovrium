/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  LIST_MEMBER_OPERATOR,
  LIST_NON_MEMBER_OPERATOR,
} from '@/domain/kernel/matching/held-values'
import {
  accountIdsOf,
  decodeUserListValuesIn,
  distinctAccountIds,
  isListColumnField,
  isUserListField,
  normalizeUserListValuesIn,
  readFilterOf,
  userListFieldNames,
  withListMembershipConditions,
} from './user-list-field-service'

const fields = [
  { name: 'title', type: 'single-line-text' },
  { name: 'crew', type: 'user', allowMultiple: true },
  { name: 'lead', type: 'user' },
  { name: 'reviewer', type: 'user', allowMultiple: false },
]
const tables = [{ name: 'jobs', fields }]

describe('isUserListField', () => {
  test('is a user field with allowMultiple only', () => {
    expect(isUserListField(fields[1])).toBe(true)
    expect(isUserListField(fields[2])).toBe(false)
    expect(isUserListField(fields[3])).toBe(false)
    expect(isUserListField({ name: 'tags', type: 'multi-select', allowMultiple: true })).toBe(false)
    expect(isUserListField(undefined)).toBe(false)
  })

  test('names the list fields of a table', () => {
    expect(userListFieldNames(fields)).toEqual(['crew'])
    expect(userListFieldNames(undefined)).toEqual([])
  })
})

describe('distinctAccountIds', () => {
  test('keeps the written order and each id once, where it first appears', () => {
    expect(distinctAccountIds(['tomas', 'nadia', 'tomas'])).toEqual(['tomas', 'nadia'])
  })

  test('reads a list as long as a write carries in time with its length', () => {
    const ids = Array.from({ length: 300_000 }, (_, at) => `u${at}`)
    expect(distinctAccountIds([...ids, ...ids])).toEqual(ids)
  }, 5000)

  test('drops blanks and non-ids', () => {
    expect(distinctAccountIds(['a', '', null, 3])).toEqual(['a', '3'])
  })

  test('reads a lone id as a one-person list, and a JSON list as its ids', () => {
    expect(distinctAccountIds('nadia')).toEqual(['nadia'])
    expect(distinctAccountIds('["a","b","a"]')).toEqual(['a', 'b'])
    expect(distinctAccountIds('')).toEqual([])
  })

  test('leaves null, undefined and other values as they are', () => {
    expect(distinctAccountIds(null)).toBeNull()
    expect(distinctAccountIds(undefined)).toBeUndefined()
    expect(distinctAccountIds({ id: 'a' })).toEqual({ id: 'a' })
  })

  test('accountIdsOf answers a list, empty for anything that is not one', () => {
    expect(accountIdsOf(['a', 'a'])).toEqual(['a'])
    expect(accountIdsOf(null)).toEqual([])
  })
})

describe('normalizeUserListValuesIn', () => {
  test('normalises only the list fields the write names', () => {
    expect(
      normalizeUserListValuesIn(tables, 'jobs', { crew: ['a', 'a'], lead: 'b', title: 'x' })
    ).toEqual({ crew: ['a'], lead: 'b', title: 'x' })
  })

  test('returns the write as it is when it names no list field', () => {
    const write = { title: 'x' }
    expect(normalizeUserListValuesIn(tables, 'jobs', write)).toBe(write)
    expect(normalizeUserListValuesIn(tables, 'missing', { crew: 'a' })).toEqual({ crew: 'a' })
  })
})

describe('decodeUserListValuesIn', () => {
  test('reads the JSON text SQLite stores as a list', () => {
    expect(decodeUserListValuesIn(tables, 'jobs', { crew: '["a","b"]', lead: 'c' })).toEqual({
      crew: ['a', 'b'],
      lead: 'c',
    })
  })

  test('leaves an array, as PostgreSQL returns it, untouched', () => {
    const row = { crew: ['a'] }
    expect(decodeUserListValuesIn(tables, 'jobs', row)).toBe(row)
  })
})

describe('withListMembershipConditions', () => {
  test('turns contains on a list of people into membership, through groups', () => {
    const filter = {
      and: [
        { field: 'crew', operator: 'contains', value: 'nadia' },
        { or: [{ field: 'title', operator: 'contains', value: 'dock' }] },
      ],
    }
    expect(withListMembershipConditions(filter, fields)).toEqual({
      and: [
        { field: 'crew', operator: LIST_MEMBER_OPERATOR, value: 'nadia' },
        { or: [{ field: 'title', operator: 'contains', value: 'dock' }] },
      ],
    })
  })

  test('leaves other operators and other fields as they came', () => {
    const filter = { and: [{ field: 'lead', operator: 'contains', value: 'a' }] }
    expect(withListMembershipConditions(filter, fields)).toEqual(filter)
    expect(withListMembershipConditions(filter, undefined)).toBe(filter)
  })
})

describe('readFilterOf', () => {
  test('reads contains on a list of people as membership, and leaves a text contains alone', () => {
    expect(
      readFilterOf(
        [
          { field: 'crew', operator: 'contains', value: 'u-1' },
          { field: 'title', operator: 'contains', value: 'harb' },
        ],
        fields
      )
    ).toEqual([
      { field: 'crew', operator: LIST_MEMBER_OPERATOR, value: 'u-1' },
      { field: 'title', operator: 'contains', value: 'harb' },
    ])
  })

  test('reads a checkbox literal through its field type', () => {
    expect(
      readFilterOf<{ field: string; operator: string; value: unknown }>(
        [{ field: 'done', operator: 'eq', value: 'true' }],
        [{ name: 'done', type: 'checkbox' }]
      )
    ).toEqual([{ field: 'done', operator: 'eq', value: true }])
  })

  test('is empty for no filter', () => {
    expect(readFilterOf(undefined, fields)).toEqual([])
  })
})

describe('isListColumnField', () => {
  test('is a multi-select or a list of people, never a field holding one value', () => {
    expect(isListColumnField({ name: 'topics', type: 'multi-select' })).toBe(true)
    expect(isListColumnField(fields[1])).toBe(true)
    expect(isListColumnField(fields[2])).toBe(false)
    expect(isListColumnField({ name: 'stage', type: 'single-select' })).toBe(false)
    expect(isListColumnField(undefined)).toBe(false)
  })
})

describe('withListMembershipConditions on comparisons', () => {
  const columns = [...fields, { name: 'topics', type: 'multi-select' }]
  const rewritten = (operator: string, value: unknown, field = 'topics') =>
    withListMembershipConditions({ and: [{ field, operator, value }] }, columns).and[0]

  test('equals, eq and in keep a list holding one of the values', () => {
    for (const operator of ['equals', 'eq']) {
      expect(rewritten(operator, 'Law')).toEqual({
        field: 'topics',
        operator: LIST_MEMBER_OPERATOR,
        value: ['Law'],
      })
    }
    expect(rewritten('in', ['Law', 'Tax'], 'crew')).toEqual({
      field: 'crew',
      operator: LIST_MEMBER_OPERATOR,
      value: ['Law', 'Tax'],
    })
  })

  test('notEquals, neq and notIn keep a list holding something and none of them', () => {
    for (const operator of ['notEquals', 'neq', 'notIn']) {
      expect(rewritten(operator, ['Law', 'Tax'])).toEqual({
        field: 'topics',
        operator: LIST_NON_MEMBER_OPERATOR,
        value: ['Law', 'Tax'],
      })
    }
  })

  test('contains stays a text match on a multi-select', () => {
    const condition = { field: 'topics', operator: 'contains', value: 'La' }
    expect(rewritten('contains', 'La')).toEqual(condition)
  })

  test('a field holding one value, and a value nothing compares with, are left as written', () => {
    expect(rewritten('notEquals', 'u1', 'lead')).toEqual({
      field: 'lead',
      operator: 'notEquals',
      value: 'u1',
    })
    expect(rewritten('equals', null)).toEqual({ field: 'topics', operator: 'equals', value: null })
  })

  test('is idempotent: a rewritten condition is not rewritten again', () => {
    const once = rewritten('notIn', ['Law'])
    expect(withListMembershipConditions(once, columns)).toEqual(once)
  })
})
