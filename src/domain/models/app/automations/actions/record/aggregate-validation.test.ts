/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateRecordAggregates } from './aggregate-validation'

/** A monitoring app whose one automation aggregates `transactions` with `props`. */
const appWith = (props: Readonly<Record<string, unknown>>, nested = false) => {
  const step = { name: 'rollup', type: 'record', operator: 'aggregate', props }
  return {
    name: 'monitoring',
    tables: [
      {
        name: 'transactions',
        fields: [
          { name: 'name', type: 'single-line-text' },
          { name: 'duration_ms', type: 'number' },
          { name: 'received_at', type: 'datetime' },
        ],
      },
    ],
    automations: [
      {
        name: 'route-latency',
        actions: nested
          ? [{ name: 'each', type: 'loop', operator: 'each', props: { actions: [step] } }]
          : [step],
      },
    ],
  }
}

/** The monitoring app, with fields named `count` and `duration_ms_p95` too. */
const collidingApp = (groupBy: string) => {
  const app = appWith({
    table: 'transactions',
    groupBy,
    aggregations: [{ field: 'duration_ms', op: 'p95' }],
  })
  const [table] = app.tables
  return {
    ...app,
    tables: [
      {
        ...table!,
        fields: [
          ...table!.fields,
          { name: 'count', type: 'integer' },
          { name: 'duration_ms_p95', type: 'single-line-text' },
          { name: 'duration_ms_sum', type: 'single-line-text' },
        ],
      },
    ],
  }
}

describe('validateRecordAggregates', () => {
  test('accepts figures over numbers, and count, min and max over any field', () => {
    expect(
      validateRecordAggregates(
        appWith({
          table: 'transactions',
          groupBy: 'name',
          aggregations: [
            { field: 'duration_ms', op: 'p95' },
            { field: 'duration_ms', op: 'sum' },
            { field: 'name', op: 'count' },
            { field: 'name', op: 'max' },
            { field: 'created_at', op: 'min' },
          ],
        })
      )
    ).toEqual([])
  })

  test('refuses a field the table does not have, naming the automation, the step and the field', () => {
    const [refusal] = validateRecordAggregates(
      appWith({ table: 'transactions', aggregations: [{ field: 'duration', op: 'p95' }] })
    )
    expect(refusal).toContain("Automation 'route-latency', step 'rollup'")
    expect(refusal).toContain("'duration'")
  })

  test('refuses a number figure over a field that holds no number', () => {
    const refusals = validateRecordAggregates(
      appWith({
        table: 'transactions',
        aggregations: [
          { field: 'name', op: 'p95' },
          { field: 'received_at', op: 'avg' },
        ],
      })
    )
    expect(refusals).toHaveLength(2)
    expect(refusals[0]).toContain("'name' is a single-line-text field")
    expect(refusals[1]).toContain("'received_at' is a datetime field")
  })

  test('refuses a groupBy the table does not have, inside a loop too', () => {
    const refusals = validateRecordAggregates(
      appWith(
        {
          table: 'transactions',
          groupBy: 'route',
          aggregations: [{ field: 'duration_ms', op: 'count' }],
        },
        true
      )
    )
    expect(refusals).toEqual([
      "Automation 'route-latency', step 'rollup' (record/aggregate on 'transactions'): groupBy names the field 'route', which the table does not have.",
    ])
  })

  test('leaves a templated or undeclared table to the run', () => {
    expect(
      validateRecordAggregates(
        appWith({ table: '{{trigger.data.table}}', aggregations: [{ field: 'x', op: 'sum' }] })
      )
    ).toEqual([])
  })

  describe('a groupBy field sharing a key with a figure', () => {
    test('refuses grouping by a field named count, naming the field and the figure', () => {
      const [refusal] = validateRecordAggregates(collidingApp('count'))
      expect(refusal).toContain("Automation 'route-latency', step 'rollup'")
      expect(refusal).toContain(
        "groupBy names the field 'count', which is also the name of the 'count' figure in every row; group by a field with another name"
      )
    })

    test("refuses grouping by a field named like one of the step's own figures", () => {
      const [refusal] = validateRecordAggregates(collidingApp('duration_ms_p95'))
      expect(refusal).toContain("groupBy names the field 'duration_ms_p95'")
      expect(refusal).toContain("the 'duration_ms_p95' figure")
    })

    test('accepts a field named like a figure the step does not compute', () => {
      expect(validateRecordAggregates(collidingApp('duration_ms_sum'))).toEqual([])
    })
  })
})
