/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { KpiDataSourceSchema } from './component-types/data/kpi/data-source'
import { dataBoundFields } from './component-types/modules/data-bound'
import { KpiReadModelSourceSchema, ReadModelSourceSchema } from './read-model-source'

describe('ReadModelSourceSchema', () => {
  test('accepts a name with literal, route and current-user params', () => {
    // GIVEN: a client page reading its unpaid invoices
    const binding = {
      readModel: 'client-invoices',
      params: { client: '$param.client', status: 'unpaid', owner: '$currentUser.id', since: 30 },
    }

    // WHEN / THEN
    expect(Schema.decodeSync(ReadModelSourceSchema)(binding)).toEqual(binding)
  })

  test('refuses an empty name', () => {
    expect(() => Schema.decodeSync(ReadModelSourceSchema)({ readModel: '' })).toThrow()
  })
})

describe('KpiReadModelSourceSchema', () => {
  test('needs the column the tile shows', () => {
    // GIVEN: a KPI binding without value, then with it
    const withoutValue = { readModel: 'receivables' }
    const withValue = { readModel: 'receivables', value: 'unpaid_total' }

    // WHEN / THEN
    expect(() => Schema.decodeUnknownSync(KpiReadModelSourceSchema)(withoutValue)).toThrow()
    expect(Schema.decodeSync(KpiDataSourceSchema)(withValue)).toEqual(withValue)
  })
})

describe('the shared data-bound union', () => {
  test('accepts a read model binding beside the table and system forms', () => {
    // GIVEN: the dataSource field a board, a gallery, a calendar and a timeline share
    const DataBound = Schema.Struct({ dataSource: dataBoundFields.dataSource })

    // WHEN / THEN: a read model binding decodes
    expect(Schema.decodeSync(DataBound)({ dataSource: { readModel: 'open-tasks' } })).toEqual({
      dataSource: { readModel: 'open-tasks' },
    })
  })
})
