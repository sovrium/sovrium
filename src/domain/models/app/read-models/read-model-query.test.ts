/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  ReadModelComputedSchema,
  ReadModelConditionSchema,
  ReadModelIncludeSchema,
  ReadModelMetricSchema,
  readModelQueryFields,
} from './read-model-query'

const QueryFields = Schema.Struct(readModelQueryFields)

describe('readModelQueryFields', () => {
  test('accepts a row read with linked records, a rollup and a computed column', () => {
    // GIVEN: each client with its country, its open projects and its unpaid total
    const query = {
      table: 'clients',
      fields: ['name', 'country'],
      include: [
        {
          field: 'projects',
          as: 'open_projects',
          fields: ['title'],
          where: [{ field: 'status', operator: 'eq', value: 'open' }],
        },
        {
          field: 'invoices',
          as: 'billing',
          metrics: [{ name: 'unpaid', op: 'sum', field: 'amount' }],
        },
      ],
      computed: [{ name: 'label', formula: "CONCAT(name, ' (', country, ')')" }],
      where: [{ field: 'country', operator: 'eq', value: '$params.country' }],
      limit: 50,
    }

    // WHEN / THEN: every key round-trips
    expect(Schema.decodeUnknownSync(QueryFields)(query) as unknown).toEqual(query)
  })

  test('accepts a monthly grouping of a date field', () => {
    // GIVEN: revenue per month
    const query = {
      table: 'invoices',
      groupBy: [{ field: 'issued_on', bucket: 'month' }],
      metrics: [{ name: 'revenue', op: 'sum', field: 'amount' }],
    }

    // WHEN / THEN
    expect(Schema.decodeUnknownSync(QueryFields)(query) as unknown).toEqual(query)
  })

  test('refuses more than three groupings and a zero limit', () => {
    // GIVEN: four groupings, then a limit of nothing
    const fourGroups = { table: 'invoices', groupBy: ['a', 'b', 'c', 'd'] }
    const noRows = { table: 'invoices', limit: 0 }

    // WHEN / THEN: both refused
    expect(() => Schema.decodeSync(QueryFields)(fourGroups)).toThrow()
    expect(() => Schema.decodeSync(QueryFields)(noRows)).toThrow()
  })

  test('refuses a query with no base table', () => {
    expect(() => Schema.decodeUnknownSync(QueryFields)({ fields: ['name'] })).toThrow()
  })
})

describe('ReadModelConditionSchema', () => {
  test('refuses an operator outside the page filter vocabulary', () => {
    // GIVEN: an automation-style operator
    const condition = { field: 'status', operator: 'equals', value: 'open' }

    // WHEN / THEN: refused, a read model filters as a bound component does
    expect(() => Schema.decodeUnknownSync(ReadModelConditionSchema)(condition)).toThrow()
  })
})

describe('ReadModelMetricSchema', () => {
  test('accepts a percentile and refuses an unknown op', () => {
    expect(
      Schema.decodeSync(ReadModelMetricSchema)({
        name: 'p95_hours',
        op: 'p95',
        field: 'hours',
      })
    ).toEqual({ name: 'p95_hours', op: 'p95', field: 'hours' })
    expect(() =>
      Schema.decodeUnknownSync(ReadModelMetricSchema)({ name: 'm', op: 'median', field: 'hours' })
    ).toThrow()
  })

  test('refuses a metric name that is not a column name', () => {
    expect(() =>
      Schema.decodeSync(ReadModelMetricSchema)({ name: 'unpaid total', op: 'count' })
    ).toThrow()
  })
})

describe('ReadModelIncludeSchema and ReadModelComputedSchema', () => {
  test('an include needs a relationship field', () => {
    expect(() => Schema.decodeUnknownSync(ReadModelIncludeSchema)({ fields: ['name'] })).toThrow()
  })

  test('a computed column needs a formula', () => {
    expect(() => Schema.decodeSync(ReadModelComputedSchema)({ name: 'x', formula: '' })).toThrow()
  })
})
