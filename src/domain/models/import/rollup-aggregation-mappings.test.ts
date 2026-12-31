/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */
import { describe, expect, test } from 'bun:test'
import {
  ROLLUP_AGGREGATION_MAPPINGS,
  inferRollupAggregation,
  rollupCoverage,
} from './rollup-aggregation-mappings'

describe('inferRollupAggregation', () => {
  test("reads Notion's stated function through the table", () => {
    expect(inferRollupAggregation('notion', { function: 'sum' })).toMatchObject({
      outcome: 'mapped',
      aggregation: 'SUM',
    })
    expect(inferRollupAggregation('notion', { function: 'latest_date' })).toMatchObject({
      aggregation: 'MAX',
    })
    expect(inferRollupAggregation('notion', { function: 'count_values' })).toMatchObject({
      aggregation: 'COUNTA',
      note: expect.any(String),
    })
  })

  test('refuses a Notion function no row maps', () => {
    expect(inferRollupAggregation('notion', { function: 'percent_checked' })).toMatchObject({
      outcome: 'unsupported',
    })
    expect(inferRollupAggregation('notion', { function: 'brand_new' })).toEqual({
      source: 'brand_new',
      outcome: 'unsupported',
      reason: 'The rollup aggregation "brand_new" has no Sovrium counterpart',
    })
  })

  test('an Airtable rollup from the API states no aggregation and is refused, saying why', () => {
    expect(
      inferRollupAggregation('airtable', {
        recordLinkFieldId: 'fldLink',
        fieldIdInLinkedTable: 'fldBudget',
        result: { type: 'currency' },
      })
    ).toMatchObject({ outcome: 'unsupported', reason: expect.stringContaining("Airtable's API") })
  })

  test('an Airtable rollup whose options carry its formula is read through the table', () => {
    expect(inferRollupAggregation('airtable', { formula: 'AVERAGE(values)' })).toMatchObject({
      outcome: 'mapped',
      aggregation: 'AVG',
    })
    expect(inferRollupAggregation('airtable', { formula: 'ARRAYJOIN(values)' })).toMatchObject({
      outcome: 'unsupported',
    })
  })

  test('a source with no rollup table is refused', () => {
    expect(inferRollupAggregation('retool-database', { function: 'sum' })).toMatchObject({
      outcome: 'unsupported',
    })
  })

  test('a Baserow rollup reads its rollup_function', () => {
    expect(inferRollupAggregation('baserow', { rollup_function: 'sum' })).toMatchObject({
      outcome: 'mapped',
      aggregation: 'SUM',
    })
    expect(inferRollupAggregation('baserow', { rollup_function: 'join' })).toMatchObject({
      outcome: 'unsupported',
    })
  })
})

describe('ROLLUP_AGGREGATION_MAPPINGS', () => {
  test('lists each source aggregation once', () => {
    Object.values(ROLLUP_AGGREGATION_MAPPINGS).forEach((rows) => {
      const sources = rows.map((row) => row.source)
      expect(new Set(sources).size).toBe(sources.length)
    })
  })

  test('the coverage of each table, pinned', () => {
    expect(rollupCoverage('airtable')).toEqual({ mapped: 8, degraded: 0, unsupported: 6 })
    expect(rollupCoverage('notion')).toEqual({ mapped: 9, degraded: 0, unsupported: 15 })
    expect(rollupCoverage('baserow')).toEqual({ mapped: 5, degraded: 0, unsupported: 7 })
  })
})
