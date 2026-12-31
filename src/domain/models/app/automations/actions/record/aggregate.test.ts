/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { RECORD_AGGREGATE_OPS, RecordAggregateActionSchema } from './aggregate'

const decode = Schema.decodeUnknownSync(RecordAggregateActionSchema)
const base = { name: 'rollup', type: 'record', operator: 'aggregate' } as const

describe('RecordAggregateActionSchema', () => {
  test('should accept a grouped rollup over a filter, with a count and a percentile', () => {
    const action = decode({
      ...base,
      props: {
        table: 'transactions',
        filter: {
          logic: 'and',
          conditions: [
            { field: 'received_at', operator: 'greaterThan', value: '{{steps.since.result}}' },
          ],
        },
        groupBy: 'name',
        aggregations: [
          { field: 'duration_ms', op: 'count' },
          { field: 'duration_ms', op: 'p95' },
        ],
      },
    })
    expect(action.props.groupBy).toBe('name')
    expect(action.props.aggregations.map((a) => a.op)).toEqual(['count', 'p95'])
  })

  test('should accept every operation the records API aggregate read answers', () => {
    for (const op of RECORD_AGGREGATE_OPS) {
      const action = decode({
        ...base,
        props: { table: 'orders', aggregations: [{ field: 'total', op }] },
      })
      expect(action.props.aggregations[0]?.op).toBe(op)
    }
  })

  test('should reject an operation the records API does not answer, and an empty list', () => {
    expect(() =>
      decode({ ...base, props: { table: 'orders', aggregations: [{ field: 'total', op: 'p97' }] } })
    ).toThrow()
    expect(() =>
      decode({
        ...base,
        props: { table: 'orders', aggregations: [{ field: 'total', op: 'median' }] },
      })
    ).toThrow()
    expect(() => decode({ ...base, props: { table: 'orders', aggregations: [] } })).toThrow()
    expect(() => decode({ ...base, props: { table: 'orders' } })).toThrow()
  })
})
