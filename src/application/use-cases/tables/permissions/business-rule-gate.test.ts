/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { BusinessRuleViolationError } from '@/domain/errors'
import { transactionConflictOf } from '@/domain/errors/transaction-conflict-error'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { prepareRuleJudge, type RuleWrite } from './business-rule-gate'
import type { JudgedRows } from '@/application/ports/repositories/tables/in-transaction-rule-judge'
import type { App } from '@/domain/models/app'
import type { FormulaAsk } from '@/domain/models/app/tables/rule-formulas-service'

describe('prepareRuleJudge on a rule reading a parent', () => {
  const app = {
    name: 'billing',
    tables: [
      { id: 1, name: 'invoices', fields: [{ id: 1, name: 'status', type: 'single-line-text' }] },
      {
        id: 2,
        name: 'lines',
        fields: [
          {
            id: 1,
            name: 'invoice',
            type: 'relationship',
            relatedTable: 'invoices',
            relationType: 'many-to-one',
          },
        ],
        rules: [
          {
            name: 'draft-only',
            kind: 'validate',
            require: { field: 'invoice.status', operator: 'eq', value: 'draft' },
            message: 'Not a draft.',
          },
        ],
      },
    ],
  } as unknown as App

  /** The gate over invoices of which only `drafts` are drafts, and the statements it made, in order. */
  const judgeOver = (drafts: readonly number[], early: readonly RuleWrite[]) => {
    const calls: unknown[] = []
    const repository = {
      holdRecords: (input: { readonly tableName: string; readonly ids: readonly string[] }) =>
        Effect.sync(() => void calls.push(['hold', input.tableName, input.ids])),
      fetchRecords: (table: string, options: { readonly filter: readonly unknown[] }) =>
        Effect.sync(() => {
          calls.push(['read', table, options.filter[0]])
          return drafts.map((id) => ({ id }))
        }),
    } as unknown as (typeof DataSourceRepository)['Service']
    const writesOf = (rows: JudgedRows): readonly RuleWrite[] =>
      [...rows.values()].map((existing) => ({ op: 'update', existing, change: {} }))
    const prepared = prepareRuleJudge({ app, tableName: 'lines', userId: 'u1' }, early, writesOf)
    return {
      calls,
      judge: prepared.pipe(
        Effect.provideService(DataSourceRepository, repository),
        withinReach(NEUTRAL_REACH)
      ),
    }
  }

  test('holds the parents its writes name before reading them, and reads no other', async () => {
    const { calls, judge } = judgeOver(
      [1, 2],
      [{ op: 'update', existing: { invoice: 2 }, change: { invoice: 1 } }]
    )
    await Effect.runPromise(judge)
    expect(calls).toEqual([
      ['hold', 'invoices', ['1', '2']],
      ['read', 'invoices', { field: 'id', operator: 'in', value: ['2', '1'] }],
    ])
  })

  test('refuses a write whose parent breaks the rule', async () => {
    const { judge } = judgeOver([], [{ op: 'create', change: { invoice: 1 } }])
    expect(await Effect.runPromise(Effect.flip(judge))).toBeInstanceOf(BusinessRuleViolationError)
  })

  test('answers a conflict for a row moved meanwhile under a parent it did not hold', async () => {
    const early = [{ op: 'update', existing: { invoice: 1 }, change: {} }] as const
    const inTransaction = await Effect.runPromise(judgeOver([1], early).judge)
    expect(inTransaction?.(new Map([['7', { id: 7, invoice: 1 }]]))).toBeUndefined()
    const moved = inTransaction?.(new Map([['7', { id: 7, invoice: 3 }]]))
    expect(transactionConflictOf(moved)).toBe('40001')
  })
})

describe('prepareRuleJudge on a rule reading a formula', () => {
  const app = {
    name: 'workshop',
    tables: [
      {
        id: 1,
        name: 'parcels',
        fields: [
          { id: 1, name: 'weight', type: 'integer' },
          { id: 2, name: 'size', type: 'formula', formula: "IF(weight > 20, 'heavy', 'light')" },
        ],
        rules: [
          {
            name: 'light-only',
            kind: 'validate',
            require: { field: 'size', operator: 'eq', value: 'light' },
            message: 'Too heavy.',
          },
        ],
      },
    ],
  } as unknown as App

  /** The gate over a database that works the size out of the weight. */
  const prepared = (
    early: readonly RuleWrite[],
    change: Readonly<Record<string, unknown>> = {}
  ) => {
    const sizes = (rows: readonly Readonly<Record<string, unknown>>[]) =>
      rows.map((row) => ({ size: Number(row['weight']) > 20 ? 'heavy' : 'light' }))
    const repository = {
      workOutFormulas: (ask: FormulaAsk) => Effect.succeed(sizes(ask.rows)),
    } as unknown as (typeof DataSourceRepository)['Service']
    const writesOf = (rows: JudgedRows): readonly RuleWrite[] =>
      [...rows.values()].map((existing) => ({ op: 'update', existing, change }))
    const judge = prepareRuleJudge({ app, tableName: 'parcels', userId: 'u1' }, early, writesOf)
    return {
      sizes,
      judge: judge.pipe(
        Effect.provideService(DataSourceRepository, repository),
        withinReach(NEUTRAL_REACH)
      ),
    }
  }

  test('judges the value the write gives, not the one the record holds', async () => {
    const heavy = { weight: 30, size: 'heavy' }
    const light = { weight: 5, size: 'light' }
    const refused = prepared([{ op: 'update', existing: light, change: { weight: 30 } }]).judge
    expect(await Effect.runPromise(Effect.flip(refused))).toBeInstanceOf(BusinessRuleViolationError)
    const passed = prepared([{ op: 'update', existing: heavy, change: { weight: 5 } }]).judge
    expect(await Effect.runPromise(passed)).toBeDefined()
    const created = prepared([{ op: 'create', change: { weight: 5 } }]).judge
    expect(await Effect.runPromise(created)).toBeDefined()
  })

  test('asks for the formulas again on the rows the transaction reads', async () => {
    const change = { size: undefined }
    const { judge, sizes } = prepared([], change)
    const inTransaction = await Effect.runPromise(judge)
    const rows: JudgedRows = new Map([['7', { id: 7, weight: 30, size: 'light' }]])
    const ask = inTransaction?.formulas?.(rows)
    expect(ask?.formulas).toEqual(['size'])
    const refusal = inTransaction?.(rows, sizes(ask?.rows ?? []))
    expect(refusal).toBeInstanceOf(BusinessRuleViolationError)
  })
})
