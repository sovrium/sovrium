/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateRowRuleTypes } from './row-rule-types-validation'
import type { RowLevelWhen } from './row-level-permissions'

const fields = [
  { name: 'title', type: 'single-line-text' },
  { name: 'status', type: 'single-select' },
  { name: 'tags', type: 'multi-select' },
  { name: 'unit_price', type: 'decimal' },
  { name: 'quantity', type: 'integer' },
  { name: 'visit_day', type: 'date' },
  { name: 'starts_at', type: 'datetime' },
  { name: 'pinned', type: 'checkbox' },
  { name: 'owner', type: 'created-by' },
  { name: 'teams', type: 'relationship', relationType: 'many-to-many' },
  { name: 'managers', type: 'user', allowMultiple: true },
  { name: 'assignee', type: 'user' },
]

const readRule = (when: RowLevelWhen) => validateRowRuleTypes({ read: { when } }, fields)

describe('validateRowRuleTypes', () => {
  test('accepts the shapes every template writes', () => {
    expect(readRule({ field: 'status', operator: 'eq', value: 'Published' })).toBeUndefined()
    expect(readRule({ field: 'status', operator: 'neq', value: 'draft' })).toBeUndefined()
    expect(readRule({ field: 'owner', operator: 'eq', value: '$currentUser.id' })).toBeUndefined()
    expect(
      readRule({
        logic: 'or',
        conditions: [
          { field: 'status', operator: 'eq', value: 'Published' },
          { field: 'owner', operator: 'eq', value: '$currentUser.id' },
        ],
      })
    ).toBeUndefined()
  })

  test('accepts each typed field compared with its stored type', () => {
    expect(readRule({ field: 'unit_price', operator: 'neq', value: 12.5 })).toBeUndefined()
    expect(readRule({ field: 'quantity', operator: 'in', value: [1, 2] })).toBeUndefined()
    expect(readRule({ field: 'visit_day', operator: 'eq', value: '2026-10-01' })).toBeUndefined()
    expect(
      readRule({ field: 'starts_at', operator: 'eq', value: '2026-10-01T09:30:00.000Z' })
    ).toBeUndefined()
    expect(readRule({ field: 'pinned', operator: 'eq', value: true })).toBeUndefined()
  })

  test('accepts a $currentUser value and a field the table does not declare', () => {
    expect(
      readRule({ field: 'quantity', operator: 'eq', value: '$currentUser.id' })
    ).toBeUndefined()
    expect(
      readRule({ field: 'id', operator: 'in', value: '$currentUser.assignments.projects' })
    ).toBeUndefined()
    expect(readRule({ field: 'project.client_id', operator: 'eq', value: 'c1' })).toBeUndefined()
  })

  test('refuses a rule on a multi-select field, naming it', () => {
    expect(readRule({ field: 'tags', operator: 'neq', value: 'a' })?.message).toContain(
      '"tags" is a multi-select field'
    )
    expect(
      readRule({ field: 'tags', operator: 'eq', value: '$currentUser.id' })?.message
    ).toContain('multi-select')
  })

  test('refuses text on a number field, saying which number to write', () => {
    expect(readRule({ field: 'unit_price', operator: 'neq', value: '12.50' })?.message).toContain(
      'write 12.5 as a number'
    )
    expect(readRule({ field: 'quantity', operator: 'in', value: ['3', 'x'] })?.message).toContain(
      'write 3 as a number'
    )
    expect(readRule({ field: 'quantity', operator: 'eq', value: 'many' })?.message).toContain(
      'write a number'
    )
  })

  test('refuses a non-date on a date field, saying how to write the date', () => {
    expect(readRule({ field: 'visit_day', operator: 'eq', value: '1 October' })?.message).toContain(
      'write the date as YYYY-MM-DD, e.g. 2026-10-01'
    )
    expect(
      readRule({ field: 'visit_day', operator: 'eq', value: '2026-10-01T00:00:00Z' })?.message
    ).toContain('e.g. 2026-10-01')
    expect(readRule({ field: 'visit_day', operator: 'eq', value: '2026-02-30' })).toBeDefined()
  })

  test('refuses a date-and-time that is not the stored UTC instant, giving the instant', () => {
    expect(
      readRule({ field: 'starts_at', operator: 'eq', value: '2026-10-01T11:30:00+02:00' })?.message
    ).toContain('write the UTC instant as stored: 2026-10-01T09:30:00.000Z')
    expect(
      readRule({ field: 'starts_at', operator: 'eq', value: '2026-10-01 09:30' })?.message
    ).toContain('2026-10-01T09:30:00.000Z')
    expect(readRule({ field: 'starts_at', operator: 'eq', value: 'tomorrow' })?.message).toContain(
      'e.g. 2026-10-01T09:30:00.000Z'
    )
  })

  test('refuses text on a checkbox, saying to write the boolean', () => {
    expect(readRule({ field: 'pinned', operator: 'eq', value: 'true' })?.message).toContain(
      'write true as a boolean'
    )
  })

  test('refuses the active scope in either form, on any field, saying to use the assignments', () => {
    const dotted = readRule({
      field: 'title',
      operator: 'in',
      value: '$currentUser.activeAssignment',
    })
    expect(dotted?.message).toContain('names $currentUser.activeAssignment')
    expect(dotted?.message).toContain('use $currentUser.assignments.<table>')
    expect(dotted?.path).toEqual(['rowLevelPermissions', 'read', 'when'])
    const structured = readRule({
      field: 'id',
      operator: 'in',
      value: { kind: 'currentUser', path: { kind: 'activeAssignment' } },
    } as unknown as RowLevelWhen)
    expect(structured?.message).toContain('row rule on "id" names $currentUser.activeAssignment')
    const nested = validateRowRuleTypes(
      {
        write: {
          when: {
            logic: 'or',
            conditions: [
              { field: 'owner', operator: 'eq', value: '$currentUser.id' },
              {
                field: 'project.client_id',
                operator: 'in',
                value: '$currentUser.activeAssignment',
              },
            ],
          },
        },
      },
      fields
    )
    expect(nested?.path).toEqual(['rowLevelPermissions', 'write', 'when'])
  })

  test('walks every operation and every nested condition', () => {
    const error = validateRowRuleTypes(
      {
        read: { when: { field: 'status', operator: 'eq', value: 'Published' } },
        delete: {
          when: {
            logic: 'and',
            conditions: [
              { field: 'owner', operator: 'eq', value: '$currentUser.id' },
              { logic: 'or', conditions: [{ field: 'unit_price', operator: 'eq', value: '9' }] },
            ],
          },
        },
      },
      fields
    )
    expect(error?.message).toContain('write 9 as a number')
    expect(error?.path).toEqual(['rowLevelPermissions', 'delete', 'when'])
    expect(validateRowRuleTypes(undefined, fields)).toBeUndefined()
  })
})

describe('validateRowRuleTypes — contains', () => {
  test('accepts contains on a field holding several values, and on a chain', () => {
    expect(readRule({ field: 'teams', operator: 'contains', value: 2 })).toBeUndefined()
    expect(
      readRule({ field: 'managers', operator: 'contains', value: '$currentUser.id' })
    ).toBeUndefined()
    expect(readRule({ field: 'project.teams', operator: 'contains', value: 'abc' })).toBeUndefined()
  })

  test('refuses contains on a field holding one value, naming it and pointing at eq', () => {
    const refused = readRule({ field: 'assignee', operator: 'contains', value: '$currentUser.id' })
    expect(refused?.message).toContain('"assignee"')
    expect(refused?.message).toContain('use eq')
    expect(readRule({ field: 'title', operator: 'contains', value: 'x' })).toBeDefined()
  })

  test('keeps refusing a multi-select field with its own message', () => {
    expect(readRule({ field: 'tags', operator: 'contains', value: 'x' })?.message).toContain(
      'multi-select'
    )
  })
})
