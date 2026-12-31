/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { StatementStoppedError } from '@/domain/errors/statement-stopped-error'
import {
  openStatementScope,
  queuedStatementRefusal,
  runInStatementScope,
  stopStatements,
} from '@/infrastructure/database/sql/statement-abandonment'
import { makeSqliteConnectionGate } from './sqlite-connection-gate'

/** A transaction holding the gate until it is released. */
const holdGate = (gate: ReturnType<typeof makeSqliteConnectionGate>) => {
  const held: { release?: () => void } = {}
  const started = new Promise<void>((begun) => {
    void gate.exclusive(
      () =>
        new Promise<void>((resolve) => {
          held.release = resolve
          begun()
        })
    )
  })
  return {
    release: async (): Promise<void> => {
      await started
      held.release?.()
    },
  }
}

const readRequest = () => openStatementScope({ readRequest: true, deadlineStops: true })

/** The refusal `statement` is admitted with when it is issued under `scope`. */
const issuedUnder = (scope: ReturnType<typeof readRequest>, statement: string) =>
  runInStatementScope(scope, () => queuedStatementRefusal(statement))

describe('the SQLite connection gate and an abandoned request', () => {
  test('a read queued behind a transaction whose request was abandoned is dropped before it starts', async () => {
    const gate = makeSqliteConnectionGate()
    const transaction = holdGate(gate)
    const scope = readRequest()
    const ran: string[] = []

    const queued = gate.admit(() => ran.push('read'), issuedUnder(scope, 'select * from orders'))
    stopStatements(scope, 'left')
    await transaction.release()

    await expect(queued).rejects.toBeInstanceOf(StatementStoppedError)
    expect(ran).toEqual([])
  })

  test('a statement that started completes, whatever happens to its request after', async () => {
    const gate = makeSqliteConnectionGate()
    const scope = readRequest()

    const started = gate.admit(() => 'rows', issuedUnder(scope, 'select * from orders'))
    stopStatements(scope, 'left')

    await expect(started).resolves.toBe('rows')
  })

  test('a queued statement with no refusal (a read inside a transaction) always runs', async () => {
    const gate = makeSqliteConnectionGate()
    const transaction = holdGate(gate)
    const queued = gate.admit(() => 'written')
    await transaction.release()

    await expect(queued).resolves.toBe('written')
  })

  test('a write is never refused, and once it went out no read of its request is', async () => {
    const gate = makeSqliteConnectionGate()
    const transaction = holdGate(gate)
    const scope = readRequest()

    expect(issuedUnder(scope, 'insert into orders (id) values (1)')).toBeUndefined()
    const read = gate.admit(() => 'rows', issuedUnder(scope, 'select * from orders'))
    stopStatements(scope, 'deadline')
    await transaction.release()

    await expect(read).resolves.toBe('rows')
  })

  test('a read queued before a write of its request went out is kept once it did', async () => {
    const gate = makeSqliteConnectionGate()
    const transaction = holdGate(gate)
    const scope = readRequest()

    const read = gate.admit(() => 'rows', issuedUnder(scope, 'select * from orders'))
    issuedUnder(scope, 'update orders set paid = 1')
    stopStatements(scope, 'deadline')
    await transaction.release()

    await expect(read).resolves.toBe('rows')
  })

  test('a read dropped at the deadline says so', async () => {
    const gate = makeSqliteConnectionGate()
    const transaction = holdGate(gate)
    const scope = readRequest()
    const queued = gate.admit(() => 'rows', issuedUnder(scope, 'select * from orders'))
    stopStatements(scope, 'deadline')
    await transaction.release()

    const refusal = await queued.catch((error: unknown) => error)
    expect(refusal).toBeInstanceOf(StatementStoppedError)
    expect((refusal as StatementStoppedError).reason).toBe('deadline')
  })
})

describe('the SQLite connection gate figures', () => {
  test('count what waits while a transaction holds the gate, keep the peak, and read 0 after', async () => {
    const gate = makeSqliteConnectionGate()
    const held = holdGate(gate)
    await Promise.resolve()
    const reads = [gate.admit(() => 1), gate.admit(() => 2)]
    const busy = gate.figures()
    await held.release()
    await Promise.all(reads)
    expect(busy).toEqual({ waiting: 2, peak: 2 })
    expect(gate.figures()).toEqual({ waiting: 0, peak: 2 })
  })
})
