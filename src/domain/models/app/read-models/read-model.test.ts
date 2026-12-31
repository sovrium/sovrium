/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AppSchema } from '../app'
import { ReadModelNameSchema, ReadModelParamSchema, ReadModelSchema, ReadModelsSchema } from '.'

const unpaidByClient = {
  name: 'unpaid-by-client',
  kind: 'query',
  table: 'invoices',
  where: [{ field: 'status', operator: 'neq', value: 'paid' }],
  groupBy: ['client'],
  metrics: [
    { name: 'unpaid_total', op: 'sum', field: 'amount' },
    { name: 'invoice_count', op: 'count' },
  ],
  sort: [{ field: 'unpaid_total', direction: 'desc' }],
} as const

const accountHealth = {
  name: 'account-health',
  kind: 'code',
  params: [{ name: 'account', type: 'id', required: true }],
  reads: ['accounts', 'tickets'],
  code: 'async function execute(context) { return [] }',
} as const

describe('ReadModelNameSchema', () => {
  test('accepts lowercase names with hyphens and digits', () => {
    // GIVEN / WHEN / THEN: the names a binding and the API address read models by
    for (const name of ['unpaid-by-client', 'q3-pipeline', 'a']) {
      expect(Schema.decodeSync(ReadModelNameSchema)(name)).toBe(name)
    }
  })

  test('refuses an uppercase, underscored, leading-digit, empty or over-long name', () => {
    // GIVEN: names that would not read as one URL segment, or start with a digit
    const refused = ['Unpaid', 'unpaid_by_client', '3-months', '', 'a'.repeat(65)]

    // WHEN / THEN: each is refused
    for (const name of refused) {
      expect(() => Schema.decodeSync(ReadModelNameSchema)(name)).toThrow()
    }
  })
})

describe('ReadModelParamSchema', () => {
  test('accepts a typed param with a default', () => {
    // GIVEN: an optional date param with a default
    const param = { name: 'from', type: 'date', default: '2026-01-01' }

    // WHEN / THEN: it round-trips
    expect(Schema.decodeUnknownSync(ReadModelParamSchema)(param) as unknown).toEqual(param)
  })

  test('refuses an unknown type', () => {
    // GIVEN: a param typed as something the engine cannot check
    const param = { name: 'filter', type: 'sql' }

    // WHEN / THEN: refused
    expect(() => Schema.decodeUnknownSync(ReadModelParamSchema)(param)).toThrow()
  })
})

describe('ReadModelSchema', () => {
  test('accepts a grouped query read model', () => {
    // GIVEN / WHEN
    const decoded = Schema.decodeSync(ReadModelSchema)(unpaidByClient)

    // THEN: the kind is kept, and so is every declared key
    expect(decoded).toEqual(unpaidByClient)
  })

  test('accepts a code read model', () => {
    // GIVEN / WHEN
    const decoded = Schema.decodeSync(ReadModelSchema)(accountHealth)

    // THEN
    expect(decoded).toEqual(accountHealth)
  })

  test('refuses an unknown kind', () => {
    // GIVEN: a kind that would be raw SQL
    const raw = { name: 'raw', kind: 'sql', table: 'invoices' }

    // WHEN / THEN: refused
    expect(() => Schema.decodeUnknownSync(ReadModelSchema)(raw)).toThrow()
  })

  test('refuses a code read model with no reads', () => {
    // GIVEN: code that declares no table it reads
    const unbounded = { ...accountHealth, reads: [] }

    // WHEN / THEN: refused, the check needs at least one table
    expect(() => Schema.decodeSync(ReadModelSchema)(unbounded)).toThrow()
  })
})

describe('ReadModelsSchema', () => {
  test('refuses two read models under one name', () => {
    // GIVEN: a list where the name is used twice
    const models = [unpaidByClient, { ...accountHealth, name: 'unpaid-by-client' }]

    // WHEN / THEN: refused, a binding would be ambiguous
    expect(() => Schema.decodeSync(ReadModelsSchema)(models)).toThrow(/unique/)
  })

  test('refuses an empty list', () => {
    expect(() => Schema.decodeSync(ReadModelsSchema)([])).toThrow()
  })

  test('is the root readModels key of an app', () => {
    // GIVEN: an app declaring one read model
    const app = { name: 'ledger', readModels: [unpaidByClient] }

    // WHEN
    const decoded = Schema.decodeSync(AppSchema)(app)

    // THEN: the read model is part of the decoded app
    expect(decoded.readModels).toEqual([unpaidByClient])
  })
})
