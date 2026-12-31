/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { compileFilterTree } from '../table-queries/filter-tree'
import { compileRelationalFilter } from './lookup-view-helpers'
import type { Table } from '@/domain/models/app/tables'
import type { ViewFilterCondition } from '@/domain/models/app/tables/views/filters'

describe('compileRelationalFilter', () => {
  test('compiles a single condition against the alias', () => {
    expect(
      compileRelationalFilter(
        'postgres',
        { field: 'status', operator: 'equals', value: 'paid' },
        'r'
      )
    ).toBe(`r.status = 'paid'`)
  })

  test('joins an and group with AND, each child parenthesised', () => {
    expect(
      compileRelationalFilter(
        'postgres',
        {
          and: [
            { field: 'status', operator: 'equals', value: 'paid' },
            { field: 'amount', operator: 'greaterThan', value: 50 },
          ],
        },
        'r'
      )
    ).toBe(`((r.status = 'paid') AND (r.amount > 50))`)
  })

  test('joins an or group with OR', () => {
    expect(
      compileRelationalFilter(
        'postgres',
        {
          or: [
            { field: 'status', operator: 'equals', value: 'paid' },
            { field: 'status', operator: 'equals', value: 'pending' },
          ],
        },
        'r'
      )
    ).toBe(`((r.status = 'paid') OR (r.status = 'pending'))`)
  })

  test('a group of one is that one condition', () => {
    expect(
      compileRelationalFilter(
        'postgres',
        { and: [{ field: 'status', operator: 'equals', value: 'paid' }] },
        'r'
      )
    ).toBe(`r.status = 'paid'`)
  })

  test('an empty group restricts nothing', () => {
    expect(compileRelationalFilter('postgres', { and: [] }, 'r')).toBeUndefined()
    expect(compileRelationalFilter('postgres', { or: [{ and: [] }] }, 'r')).toBeUndefined()
  })

  test('compiles value-less operators inside a nested group', () => {
    const sql = compileRelationalFilter(
      'postgres',
      {
        and: [
          { field: 'note', operator: 'isEmpty' },
          {
            or: [
              { field: 'status', operator: 'equals', value: 'paid' },
              { field: 'amount', operator: 'lessThan', value: 10 },
            ],
          },
        ],
      },
      'r'
    )
    expect(sql).toContain(`r.note IS NULL`)
    expect(sql).toContain(`((r.status = 'paid') OR (r.amount < 10))`)
    expect(sql).toContain(') AND (')
  })

  test('escapes a quote in an inline value', () => {
    expect(
      compileRelationalFilter(
        'postgres',
        { field: 'name', operator: 'equals', value: "O'Brien" },
        'r'
      )
    ).toBe(`r.name = 'O''Brien'`)
  })
})

/** A stand-in condition compiler, so the tests read the walk alone. */
const stub = (condition: ViewFilterCondition): string => `${condition.field}:${condition.operator}`

describe('compileFilterTree', () => {
  test('a valueless condition is a leaf', () => {
    expect(compileFilterTree({ field: 'note', operator: 'isEmpty' }, stub)).toBe('note:isEmpty')
  })

  test('an empty tree compiles to undefined', () => {
    expect(compileFilterTree({ and: [] }, stub)).toBeUndefined()
    expect(compileFilterTree({ or: [{ and: [] }, { or: [] }] }, stub)).toBeUndefined()
  })

  test('a group of one is its child', () => {
    expect(compileFilterTree({ or: [{ field: 'a', operator: 'isNotEmpty' }] }, stub)).toBe(
      'a:isNotEmpty'
    )
  })

  test('empty children drop out of a group', () => {
    expect(
      compileFilterTree(
        {
          and: [
            { field: 'a', operator: 'isEmpty' },
            { or: [] },
            { field: 'b', operator: 'isNotEmpty' },
          ],
        },
        stub
      )
    ).toBe('a:isEmpty AND b:isNotEmpty')
  })

  test('the top level stays bare and nested groups are parenthesised', () => {
    expect(
      compileFilterTree(
        {
          and: [
            { field: 'a', operator: 'isEmpty' },
            {
              or: [
                { field: 'b', operator: 'isNotEmpty' },
                {
                  and: [
                    { field: 'c', operator: 'isEmpty' },
                    { field: 'd', operator: 'isEmpty' },
                  ],
                },
              ],
            },
          ],
        },
        stub
      )
    ).toBe('a:isEmpty AND (b:isNotEmpty OR (c:isEmpty AND d:isEmpty))')
  })

  test('wrapGroups parenthesises every child and every group', () => {
    expect(
      compileFilterTree(
        {
          and: [
            { field: 'a', operator: 'isEmpty' },
            {
              or: [
                { field: 'b', operator: 'isEmpty' },
                { field: 'c', operator: 'isEmpty' },
              ],
            },
          ],
        },
        stub,
        { wrapGroups: true }
      )
    ).toBe('((a:isEmpty) AND (((b:isEmpty) OR (c:isEmpty))))')
  })
})

/** A leaf compiled as `field=value`, to read what the walker hands it. */
const leaf = (condition: ViewFilterCondition) => `${condition.field}=${String(condition.value)}`

describe('checkbox literals in a filter tree', () => {
  const fields = [
    { name: 'paid', type: 'checkbox' },
    { name: 'amount', type: 'integer' },
  ] as const

  test('reads a checkbox literal as the boolean it names, at any depth', () => {
    expect(
      compileFilterTree(
        {
          or: [
            { field: 'paid', operator: 'equals', value: 1 },
            { and: [{ field: 'paid', operator: 'equals', value: 'f' }] },
          ],
        },
        (condition) => `${leaf(condition)}:${typeof condition.value}`,
        { fields }
      )
    ).toBe('paid=true:boolean OR paid=false:boolean')
  })

  test('leaves other fields, unknown names and a tree read without fields as written', () => {
    expect(
      compileFilterTree({ field: 'amount', operator: 'equals', value: 1 }, leaf, { fields })
    ).toBe('amount=1')
    expect(
      compileFilterTree({ field: 'nope', operator: 'equals', value: 1 }, leaf, { fields })
    ).toBe('nope=1')
    expect(compileFilterTree({ field: 'paid', operator: 'equals', value: 1 }, leaf)).toBe('paid=1')
  })

  test('a related filter reads the related table by config or database name', () => {
    const allTables = [
      { id: 2, name: 'Paid Invoices', fields: [{ id: 1, name: 'paid', type: 'checkbox' }] },
    ] as never
    const filter = { field: 'paid', operator: 'equals', value: 'true' } as const
    expect(
      compileRelationalFilter('postgres', filter, 'r', { allTables, relatedTable: 'Paid Invoices' })
    ).toBe('r.paid = true')
    expect(
      compileRelationalFilter('postgres', filter, 'r', { allTables, relatedTable: 'paid_invoices' })
    ).toBe('r.paid = true')
    expect(compileRelationalFilter('postgres', filter, 'r')).toBe(`r.paid = 'true'`)
    expect(compileRelationalFilter('postgres', undefined, 'r')).toBeUndefined()
  })
})

/** A condition `field > $today`. */
const afterToday = (field: string) => ({ field, operator: 'greaterThan', value: '$today' })

describe('a relative date in a computed field filter', () => {
  const scope = {
    relatedTable: 'tasks',
    allTables: [
      { id: 1, name: 'tasks', fields: [{ id: 1, name: 'due_on', type: 'date' }] },
    ] as unknown as NonNullable<Parameters<typeof compileRelationalFilter>[3]>['allTables'],
  }

  test('reads the database clock on both engines, typed by the related field', () => {
    const node = { field: 'due_on', operator: 'greaterThan', value: '$today' }
    expect(compileRelationalFilter('sqlite', node, 't', scope)).toBe(`t.due_on > date('now')`)
    expect(compileRelationalFilter('postgres', node, 't', scope)).toBe(
      `t.due_on > (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::date`
    )
  })

  test('a value outside the grammar matches no related record', () => {
    const node = { field: 'due_on', operator: 'lessThan', value: '$today+1m' }
    expect(compileRelationalFilter('postgres', node, 't', scope)).toBe('1 = 0')
  })

  test("on PostgreSQL the day is the instance zone's, and on a related moment it starts at that midnight", () => {
    const zoned = {
      relatedTable: 'tasks',
      zone: 'Europe/Paris',
      allTables: [
        {
          id: 1,
          name: 'tasks',
          fields: [
            { id: 1, name: 'due_on', type: 'date' },
            { id: 2, name: 'closed_at', type: 'datetime' },
            { id: 3, name: 'reviewed', type: 'formula', formula: 'NOW()', resultType: 'datetime' },
          ],
        },
      ] as unknown as NonNullable<Parameters<typeof compileRelationalFilter>[3]>['allTables'],
    }
    const day = `(CURRENT_TIMESTAMP AT TIME ZONE 'Europe/Paris')::date`
    const midnight = `((${day})::timestamp AT TIME ZONE 'Europe/Paris')`
    expect(compileRelationalFilter('postgres', afterToday('due_on'), 't', zoned)).toBe(
      `t.due_on > ${day}`
    )
    expect(compileRelationalFilter('postgres', afterToday('closed_at'), 't', zoned)).toBe(
      `t.closed_at > ${midnight}`
    )
    expect(compileRelationalFilter('postgres', afterToday('reviewed'), 't', zoned)).toBe(
      `t.reviewed > ${midnight}`
    )
  })
})

describe('compileRelationalFilter on a field holding several values', () => {
  const tasks = {
    id: 1,
    name: 'Open Tasks',
    fields: [
      { id: 1, name: 'topics', type: 'multi-select', options: ['law', 'tax'] },
      {
        id: 2,
        name: 'labels',
        type: 'relationship',
        relatedTable: 'labels',
        relationType: 'many-to-many',
      },
    ],
  } as unknown as Table
  const compiled = (field: string, operator: string, value: unknown) =>
    compileRelationalFilter(
      'postgres',
      { field, operator, value } as ViewFilterCondition,
      'r',
      // A reverse lookup names the related table by its derived name.
      { allTables: [tasks], relatedTable: 'open_tasks' }
    )

  test('compares a list column by the values it holds', () => {
    expect(compiled('topics', 'in', ['law', 'tax'])).toBe(
      `(('law' = ANY(r.topics)) OR ('tax' = ANY(r.topics)))`
    )
  })

  test('compares a many-to-many through its links, on the aliased row', () => {
    expect(compiled('labels', 'equals', 7)).toBe(
      `(r.id IN (SELECT link.open_task_id FROM open_tasks_labels AS link WHERE CAST(link.label_id AS TEXT) IN ('7')))`
    )
  })
})
