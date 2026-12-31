/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Fiber } from 'effect'
import {
  derivedIndexesAfterListen,
  planDerivedIndexes,
  reconcileTables,
  type CatalogIndex,
} from './derived-indexes-step'
import type { DerivedIndex } from '@/domain/models/app/tables/derived-index-service'

const wanted = (name: string, columns: readonly string[]): DerivedIndex => ({
  name,
  columns,
  reads: ['view "v"'],
})

const held = (name: string, columns: readonly string[], extra: Partial<CatalogIndex> = {}) => ({
  name,
  columns,
  partialOrExpression: false,
  valid: true,
  ...extra,
})

describe('planDerivedIndexes', () => {
  test('never drops an index the engine made for a table named like a derived index', () => {
    const plan = planDerivedIndexes(
      [
        held('sovrium_log_pkey', ['id']),
        held('sovrium_log_reference_key', ['reference'], { partialOrExpression: true }),
        held('sovrium_log_stale', ['stale']),
      ],
      [],
      (name) => name === 'sovrium_log_pkey' || name === 'sovrium_log_reference_key'
    )
    expect(plan).toEqual({ drops: ['sovrium_log_stale'], creates: [] })
  })

  test('creates a wanted index the catalogue lacks', () => {
    expect(planDerivedIndexes([], [wanted('sovrium_orders_status', ['status'])])).toEqual({
      drops: [],
      creates: [wanted('sovrium_orders_status', ['status'])],
    })
  })

  test('adopts an index of any name over exactly the wanted columns', () => {
    const plan = planDerivedIndexes(
      [held('idx_orders_status', ['status'])],
      [wanted('sovrium_orders_status', ['status'])]
    )
    expect(plan).toEqual({ drops: [], creates: [] })
  })

  test('adopts neither a partial index nor one over more columns', () => {
    const plan = planDerivedIndexes(
      [
        held('open_status', ['status'], { partialOrExpression: true }),
        held('idx_orders_status_total', ['status', 'total']),
      ],
      [wanted('sovrium_orders_status', ['status'])]
    )
    expect(plan.creates.map((index) => index.name)).toEqual(['sovrium_orders_status'])
  })

  test('drops a derived index no longer wanted and never touches any other index', () => {
    const plan = planDerivedIndexes(
      [held('sovrium_orders_status', ['status']), held('hand_orders_total', ['total'])],
      []
    )
    expect(plan).toEqual({ drops: ['sovrium_orders_status'], creates: [] })
  })

  test('drops an invalid derived index and builds it again', () => {
    const plan = planDerivedIndexes(
      [held('sovrium_orders_status', ['status'], { valid: false })],
      [wanted('sovrium_orders_status', ['status'])]
    )
    expect(plan.drops).toEqual(['sovrium_orders_status'])
    expect(plan.creates.map((index) => index.name)).toEqual(['sovrium_orders_status'])
  })

  test('drops a derived index holding a wanted name over other columns, and builds the wanted one', () => {
    const plan = planDerivedIndexes(
      [held('sovrium_t_a_b', ['a_b'])],
      [wanted('sovrium_t_a_b', ['a', 'b'])]
    )
    expect(plan.drops).toEqual(['sovrium_t_a_b'])
    expect(plan.creates.map((index) => index.columns)).toEqual([['a', 'b']])
  })

  test('never adopts an invalid index nor one that is not a b-tree, and never drops them', () => {
    const plan = planDerivedIndexes(
      [
        held('hand_orders_status', ['status'], { valid: false }),
        held('hash_orders_status', ['status'], { partialOrExpression: true }),
      ],
      [wanted('sovrium_orders_status', ['status'])]
    )
    expect(plan).toEqual({ drops: [], creates: [wanted('sovrium_orders_status', ['status'])] })
  })
})

/** A runner that records each statement and answers an empty catalogue. */
const recording = () => {
  const statements: string[] = []
  const run = async (statement: string) => {
    statements.push(statement)
    return []
  }
  return { statements, run }
}

/**
 * A database where another session builds `sovrium_orders_status` on the
 * orders: the catalogue shows it unusable until the wait for that build ends,
 * then `afterWait` tells how the build ended.
 */
const anotherBuilder = (afterWait: 'usable' | 'cut-off') => {
  const statements: string[] = []
  const state = { waited: false }
  const run = async (statement: string, params: readonly unknown[] = []) => {
    statements.push(statement)
    if (statement.startsWith('LOCK TABLE')) state.waited = true
    if (statement.includes('pg_stat_progress_create_index')) {
      return state.waited || params[0] !== 'orders' ? [] : [{ building: 1 }]
    }
    if (statement.includes('FROM pg_index') && params[0] === 'orders') {
      const valid = state.waited && afterWait === 'usable'
      return [
        { name: 'sovrium_orders_status', columns: 'status', valid, partial_or_expression: false },
      ]
    }
    return []
  }
  return { statements, run }
}

describe('reconcileTables', () => {
  const work = [{ relation: 'orders', wanted: [wanted('sovrium_orders_status', ['status'])] }]

  test('bounds no lock wait: a build waits for the transactions open on its table', async () => {
    const { statements, run } = recording()
    await Effect.runPromise(reconcileTables(run, work, true))
    expect(statements.some((statement) => statement.includes('lock_timeout'))).toBe(false)
    expect(statements.at(-1)).toStartWith('CREATE INDEX CONCURRENTLY IF NOT EXISTS')
  })

  test('builds without CONCURRENTLY on SQLite', async () => {
    const { statements, run } = recording()
    await Effect.runPromise(reconcileTables(run, work, false))
    expect(statements.at(-1)).toStartWith('CREATE INDEX IF NOT EXISTS')
  })

  test('a refused statement is logged and the reconciliation goes on to the next table', async () => {
    const statements: string[] = []
    const run = async (statement: string) => {
      statements.push(statement)
      if (statement.startsWith('CREATE')) throw new Error('refused')
      return []
    }
    const two = [...work, { relation: 'shipments', wanted: [wanted('sovrium_s_a', ['a'])] }]
    await Effect.runPromise(reconcileTables(run, two, true))
    expect(statements.filter((statement) => statement.startsWith('CREATE'))).toHaveLength(2)
  })

  const twoTables = [...work, { relation: 'shipments', wanted: [wanted('sovrium_s_a', ['a'])] }]

  test('leaves a table another session builds on, reconciles the next, then waits and needs nothing', async () => {
    const { statements, run } = anotherBuilder('usable')
    await Effect.runPromise(reconcileTables(run, twoTables, true))
    const changes = statements.filter((statement) => /^(CREATE|DROP|LOCK)/.test(statement))
    expect(changes).toEqual([
      'CREATE INDEX CONCURRENTLY IF NOT EXISTS sovrium_s_a ON shipments (a)',
      'LOCK TABLE orders IN SHARE UPDATE EXCLUSIVE MODE',
    ])
  })

  test('builds again an index the other session left unusable once its build ended', async () => {
    const { statements, run } = anotherBuilder('cut-off')
    await Effect.runPromise(reconcileTables(run, twoTables, true))
    const afterWait = statements.slice(
      statements.findIndex((statement) => statement.startsWith('LOCK TABLE'))
    )
    expect(afterWait.filter((statement) => /^(CREATE|DROP)/.test(statement))).toEqual([
      'DROP INDEX CONCURRENTLY IF EXISTS sovrium_orders_status',
      'CREATE INDEX CONCURRENTLY IF NOT EXISTS sovrium_orders_status ON orders (status)',
    ])
  })

  test('an interrupted reconciliation aborts the statement it is waiting on', async () => {
    const aborted: string[] = []
    const run = (statement: string, _params?: readonly unknown[], signal?: AbortSignal) =>
      statement.startsWith('CREATE')
        ? new Promise<readonly Record<string, unknown>[]>(() => {
            signal?.addEventListener('abort', () => aborted.push(statement))
          })
        : Promise.resolve([])
    await Effect.runPromise(
      Effect.gen(function* () {
        const fiber = yield* Effect.forkChild(reconcileTables(run, work, true))
        yield* Effect.sleep('10 millis')
        yield* Fiber.interrupt(fiber)
      })
    )
    expect(aborted).toHaveLength(1)
    expect(aborted[0]).toStartWith('CREATE INDEX CONCURRENTLY')
  })
})

describe('derivedIndexesAfterListen', () => {
  test('leaves the PostgreSQL indexes to a server that listens', () => {
    expect(derivedIndexesAfterListen('postgres', true)).toBe(true)
  })

  test('builds them inline on SQLite, even for a server', () => {
    expect(derivedIndexesAfterListen('sqlite', true)).toBe(false)
  })

  test('builds them inline for a command that never serves', () => {
    expect(derivedIndexesAfterListen('postgres', undefined)).toBe(false)
    expect(derivedIndexesAfterListen('postgres', false)).toBe(false)
  })
})
