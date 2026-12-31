/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { Effect, Exit } from 'effect'
import { upsertCreateKey } from '@/application/ports/repositories/tables/in-transaction-rule-judge'
import { BusinessRuleViolationError } from '@/domain/errors'
import { dialectOf } from '@/infrastructure/database/drizzle/layer'
import { beyondOrganizations } from '@/infrastructure/database/table-queries/statement/tenant-relation'
import { judgedCreate, judgedUpsert } from './batch-upsert-judgement'
import type {
  InTransactionRuleJudge,
  JudgedRows,
} from '@/application/ports/repositories/tables/in-transaction-rule-judge'
import type { PortableTx } from '@/infrastructure/database/drizzle/db'

// SQLite takes no per-record lock, so every statement below is a read the
// mock transaction answers in turn.
let priorDatabaseUrl: string | undefined

beforeAll(() => {
  priorDatabaseUrl = process.env.DATABASE_URL
  delete process.env.DATABASE_URL
})

afterAll(() => {
  if (priorDatabaseUrl === undefined) delete process.env.DATABASE_URL
  else process.env.DATABASE_URL = priorDatabaseUrl
})

/** A transaction answering each statement with the next result of `results`, then nothing. */
const scriptedTx = (results: readonly (readonly Record<string, unknown>[])[]) => {
  const state = { statements: 0 }
  const tx = {
    all: async () => {
      const result = results[state.statements] ?? []
      state.statements += 1
      return result
    },
  }
  return {
    tx: tx as unknown as Readonly<PortableTx>,
    dialect: beyondOrganizations(dialectOf('sqlite')),
  }
}

/**
 * A judge standing in for a table whose create rule refuses `status = closed`:
 * it records what it was handed, and refuses a create of a closed row.
 */
const closedCreateJudge = () => {
  const seen: JudgedRows[] = []
  const judge: InTransactionRuleJudge = (rows) => {
    seen.push(rows)
    const refused = [...rows].some(
      ([key, row]) => key.startsWith('create:') && row['status'] === 'closed'
    )
    return refused
      ? new BusinessRuleViolationError('tickets', [{ rule: 'no-closed-create', message: 'no' }])
      : undefined
  }
  return { judge, seen }
}

const merge = { fieldsToMergeOn: ['code'], hiddenIds: [] }

describe('judgedUpsert', () => {
  test('a row that matches no record inside the transaction is judged as a create, and refused', async () => {
    // The row matched a record before the transaction opened; that record was
    // deleted since, so the match inside the transaction finds nothing.
    const { judge, seen } = closedCreateJudge()
    const row = { code: 'T-1', status: 'closed' }
    const exit = await Effect.runPromiseExit(
      judgedUpsert(scriptedTx([[]]), 'tickets', [row], { merge, judge })
    )
    expect(Exit.isFailure(exit)).toBe(true)
    expect(seen[0]?.get(upsertCreateKey(0))).toEqual(row)
    expect(seen[0]?.has('0')).toBe(false)
  })

  test('a row that never matched is judged as a create of the row it inserts', async () => {
    const { judge, seen } = closedCreateJudge()
    const row = { code: 'T-2', status: 'open' }
    const exit = await Effect.runPromiseExit(
      judgedUpsert(scriptedTx([[]]), 'tickets', [row], { merge, judge })
    )
    expect(Exit.isSuccess(exit)).toBe(true)
    expect(seen[0]?.get(upsertCreateKey(0))).toEqual(row)
  })

  test('a row that matches a record is judged on that record, under its position', async () => {
    const { judge, seen } = closedCreateJudge()
    const stored = { id: 4, code: 'T-3', status: 'open', deleted_at: null }
    // The match, the locked read of the matched record, then the second match.
    const tx = scriptedTx([[stored], [stored], [stored]])
    const row = { code: 'T-3', status: 'closed' }
    const exit = await Effect.runPromiseExit(judgedUpsert(tx, 'tickets', [row], { merge, judge }))
    expect(Exit.isSuccess(exit)).toBe(true)
    expect(seen[0]?.get('0')).toEqual(stored)
    expect(seen[0]?.has(upsertCreateKey(0))).toBe(false)
  })
})

describe('judgedCreate', () => {
  test('judges the row a write inserts as a create, keyed by its position', async () => {
    const { judge, seen } = closedCreateJudge()
    const fields = { code: 'T-4', status: 'closed' }
    const exit = await Effect.runPromiseExit(
      judgedCreate(scriptedTx([]), 'tickets', { index: 2, fields }, judge)
    )
    expect(Exit.isFailure(exit)).toBe(true)
    expect([...(seen[0] ?? new Map())]).toEqual([[upsertCreateKey(2), fields]])
  })

  test('lets a create the rules allow through, and judges nothing without rules', async () => {
    const { judge } = closedCreateJudge()
    const fields = { code: 'T-5', status: 'open' }
    expect(
      Exit.isSuccess(
        await Effect.runPromiseExit(
          judgedCreate(scriptedTx([]), 'tickets', { index: 0, fields }, judge)
        )
      )
    ).toBe(true)
    expect(
      Exit.isSuccess(
        await Effect.runPromiseExit(
          judgedCreate(scriptedTx([]), 'tickets', { index: 0, fields }, undefined)
        )
      )
    ).toBe(true)
  })
})
