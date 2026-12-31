/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { asMinMaxAnswer, minMaxKindOf, readsAsDay } from './min-max-order-service'

const app = {
  tables: [
    {
      name: 'milestones',
      fields: [
        { name: 'name', type: 'single-line-text' },
        { name: 'deadline', type: 'date' },
      ],
    },
    {
      name: 'tasks',
      fields: [
        { name: 'title', type: 'single-line-text' },
        { name: 'due_date', type: 'date' },
        { name: 'started', type: 'datetime' },
        { name: 'estimate_hours', type: 'integer' },
        {
          name: 'milestone',
          type: 'relationship',
          relatedTable: 'milestones',
          relationType: 'many-to-one',
        },
        {
          name: 'milestones',
          type: 'relationship',
          relatedTable: 'milestones',
          relationType: 'many-to-many',
        },
        {
          name: 'milestone_deadline',
          type: 'lookup',
          relationshipField: 'milestone',
          relatedField: 'deadline',
        },
        {
          name: 'milestone_name',
          type: 'lookup',
          relationshipField: 'milestone',
          relatedField: 'name',
        },
        {
          name: 'all_deadlines',
          type: 'lookup',
          relationshipField: 'milestones',
          relatedField: 'deadline',
        },
      ],
    },
  ],
}

describe('minMaxKindOf', () => {
  test('numbers and dates are ordered', () => {
    expect(
      minMaxKindOf({ tables: [{ name: 'o', fields: [{ name: 'n', type: 'number' }] }] }, 'o', 'n')
    ).toBe('number')
    expect(minMaxKindOf(app, 'tasks', 'estimate_hours')).toBe('number')
    expect(minMaxKindOf(app, 'tasks', 'due_date')).toBe('date')
    expect(minMaxKindOf(app, 'tasks', 'started')).toBe('date-time')
  })

  test('a lookup through one record orders as the field it copies', () => {
    expect(minMaxKindOf(app, 'tasks', 'milestone_deadline')).toBe('date')
    expect(minMaxKindOf(app, 'tasks', 'milestone_name')).toBe('refused')
  })

  test('text and a lookup through many records are refused', () => {
    expect(minMaxKindOf(app, 'tasks', 'title')).toBe('refused')
    expect(minMaxKindOf(app, 'tasks', 'all_deadlines')).toBe('refused')
  })

  test('an undeclared name or a custom type is left to the query', () => {
    expect(minMaxKindOf(app, 'tasks', 'id')).toBe('unknown')
    expect(
      minMaxKindOf(
        { tables: [{ name: 'o', fields: [{ name: 'amount', type: 'custom-type' }] }] },
        'o',
        'amount'
      )
    ).toBe('unknown')
  })
})

describe('asMinMaxAnswer', () => {
  test('a date reads as its day', () => {
    expect(asMinMaxAnswer('date', '2026-10-02T00:00:00.000Z')).toBe('2026-10-02')
    expect(asMinMaxAnswer('date', '2026-10-02')).toBe('2026-10-02')
  })

  test('anything else is returned as it is', () => {
    expect(asMinMaxAnswer('date-time', '2026-10-02T10:00:00.000Z')).toBe('2026-10-02T10:00:00.000Z')
    expect(asMinMaxAnswer('number', 3)).toBe(3)
  })
})

describe('readsAsDay', () => {
  const loans = {
    tables: [
      {
        name: 'equipment',
        fields: [
          { name: 'loans', type: 'relationship', relatedTable: 'loans' },
          {
            name: 'latest_due',
            type: 'rollup',
            relationshipField: 'loans',
            relatedField: 'due_back',
            aggregation: 'MAX',
          },
          {
            name: 'loan_count',
            type: 'rollup',
            relationshipField: 'loans',
            relatedField: 'due_back',
            aggregation: 'COUNT',
          },
          {
            name: 'latest_return',
            type: 'rollup',
            relationshipField: 'loans',
            relatedField: 'returned_at',
            aggregation: 'min',
          },
        ],
      },
      {
        name: 'loans',
        fields: [
          { name: 'due_back', type: 'date' },
          { name: 'returned_at', type: 'datetime' },
        ],
      },
    ],
  }

  test('a date field and a MIN/MAX rollup over one read as a day', () => {
    expect(readsAsDay(loans, 'loans', 'due_back')).toBe(true)
    expect(readsAsDay(loans, 'equipment', 'latest_due')).toBe(true)
  })

  test('a COUNT rollup, a rollup over a datetime and an unknown name do not', () => {
    expect(readsAsDay(loans, 'equipment', 'loan_count')).toBe(false)
    expect(readsAsDay(loans, 'equipment', 'latest_return')).toBe(false)
    expect(readsAsDay(loans, 'equipment', 'nope')).toBe(false)
  })
})

describe('readsAsDay for a formula', () => {
  const meetings = {
    tables: [
      {
        name: 'meetings',
        fields: [
          { name: 'starts_at', type: 'datetime' },
          {
            name: 'start_day',
            type: 'formula',
            formula: 'CAST(starts_at AS DATE)',
            resultType: 'date',
          },
          { name: 'label', type: 'formula', formula: "title || ' x'", resultType: 'string' },
        ],
      },
    ],
  }

  test('a formula whose result is a date reads as its day; any other formula does not', () => {
    expect(readsAsDay(meetings, 'meetings', 'start_day')).toBe(true)
    expect(readsAsDay(meetings, 'meetings', 'label')).toBe(false)
    expect(readsAsDay(meetings, 'meetings', 'starts_at')).toBe(false)
  })
})
