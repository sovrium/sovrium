/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { StatementStoppedError } from '@/domain/errors/statement-stopped-error'
import { sharedStatementWork } from './shared-statement-work'
import {
  abandonableStatement,
  closeStatementScope,
  currentStatementScope,
  markWriteStarted,
  openStatementScope,
  outsideStatementScope,
  runInStatementScope,
  stopStatements,
  type TransactionWrites,
} from './statement-abandonment'
import { statementFigures } from './statement-figures'

/** A driver query that answers only when told to, and records whether it was sent and cancelled. */
const fakeQuery = () => {
  const seen = { sent: 0, cancelled: 0 }
  const answer: { resolve?: (rows: unknown) => void; reject?: (error: unknown) => void } = {}
  const pending = new Promise<unknown>((resolve, reject) => {
    answer.resolve = resolve
    answer.reject = reject
  })
  const run = () => {
    seen.sent += 1
    return {
      then: pending.then.bind(pending),
      values: () => pending,
      cancel: () => {
        seen.cancelled += 1
        answer.reject?.(
          Object.assign(new Error('canceling statement'), { code: 'ERR_POSTGRES_QUERY_CANCELLED' })
        )
      },
    }
  }
  return { seen, run, answer }
}

/** Await a statement now: its `then` is called on the spot, as drizzle's `await` does. */
const sendNow = (statement: PromiseLike<unknown>): Promise<unknown> =>
  new Promise((resolve, reject) => void statement.then(resolve, reject))

const readRequest = () => openStatementScope({ readRequest: true, deadlineStops: true })

describe('abandonableStatement', () => {
  test('outside a request, the statement is the driver call itself', () => {
    const { run } = fakeQuery()
    expect(abandonableStatement('select 1', run)).toBe(run)
  })

  test('a read whose request was abandoned before it started is never sent', async () => {
    const scope = readRequest()
    const { seen, run } = fakeQuery()
    const send = runInStatementScope(scope, () => abandonableStatement('select * from orders', run))
    stopStatements(scope, 'left')

    const outcome = await sendNow(send()).then(
      () => 'answered',
      (error: unknown) => error
    )

    expect(outcome).toBeInstanceOf(StatementStoppedError)
    expect(seen.sent).toBe(0)
  })

  test('a read running when its reader leaves is cancelled, and its program is interrupted', async () => {
    const scope = readRequest()
    const { seen, run } = fakeQuery()
    const running = runInStatementScope(scope, () =>
      sendNow(abandonableStatement('select * from orders', run)())
    )
    const program = runInStatementScope(scope, () =>
      Effect.runPromiseExit(Effect.never, { signal: currentStatementScope()!.interrupt })
    )
    expect(seen.sent).toBe(1)

    stopStatements(scope, 'left')

    await expect(running).rejects.toThrow('canceling statement')
    expect(seen.cancelled).toBe(1)
    const exit = await program
    expect(exit._tag).toBe('Failure')
    expect(JSON.stringify(exit)).toContain('Interrupt')
  })

  test('a write that has gone out is never cancelled, and its program is not interrupted', async () => {
    const scope = readRequest()
    const { seen, run, answer } = fakeQuery()
    const writing = runInStatementScope(scope, () =>
      sendNow(abandonableStatement('update orders set paid = true', run)())
    )

    stopStatements(scope, 'left')
    answer.resolve?.([])

    await expect(writing).resolves.toEqual([])
    expect(seen.cancelled).toBe(0)
    expect(currentStatementScope()).toBeUndefined()
    expect(scope.interrupt.signal.aborted).toBe(false)
  })

  test('a read of a transaction that already wrote is never cancelled either', async () => {
    const scope = readRequest()
    const transaction: TransactionWrites = {}
    const write = fakeQuery()
    const read = fakeQuery()
    const wrote = runInStatementScope(scope, () =>
      sendNow(abandonableStatement('insert into orders values (1)', write.run, transaction)())
    )
    write.answer.resolve?.([])
    await wrote

    const reading = runInStatementScope(scope, () =>
      sendNow(abandonableStatement('select * from orders', read.run, transaction)())
    )
    stopStatements(scope, 'left')
    read.answer.resolve?.([{ id: 1 }])

    await expect(reading).resolves.toEqual([{ id: 1 }])
    expect(read.seen.cancelled).toBe(0)
  })

  test('a request that writes is not stopped when its reader leaves', () => {
    const scope = openStatementScope({ readRequest: false, deadlineStops: true })
    stopStatements(scope, 'left')
    expect(scope.statements.signal.aborted).toBe(false)
  })

  test('the deadline stops reads only when no statement timeout of the operator applies', () => {
    const withOverride = openStatementScope({ readRequest: true, deadlineStops: false })
    stopStatements(withOverride, 'deadline')
    expect(withOverride.statements.signal.aborted).toBe(false)

    const byDeadline = readRequest()
    stopStatements(byDeadline, 'deadline')
    expect(byDeadline.statements.signal.aborted).toBe(true)
    expect(byDeadline.interrupt.signal.aborted).toBe(false)
  })

  test('a request answered in its place stops its reads whatever statement timeout applies', async () => {
    const scope = openStatementScope({ readRequest: true, deadlineStops: false })
    const { seen, run } = fakeQuery()
    const running = runInStatementScope(scope, () =>
      sendNow(abandonableStatement('select * from orders', run)())
    )
    stopStatements(scope, 'deadline', true)
    await expect(running).rejects.toThrow('canceling statement')
    expect(seen.cancelled).toBe(1)
    // A request served in process for it follows it, under the same answer.
    const parent = openStatementScope({ readRequest: true, deadlineStops: false })
    const child = runInStatementScope(parent, () =>
      openStatementScope({ readRequest: true, deadlineStops: false })
    )
    stopStatements(parent, 'deadline', true)
    expect(child.statements.signal.aborted).toBe(true)
    expect(child.interrupt.signal.aborted).toBe(false)
  })

  test('a read cancelled at the deadline is counted as a timeout', async () => {
    const scope = readRequest()
    const { run } = fakeQuery()
    const before = statementFigures().timeouts
    const running = runInStatementScope(scope, () =>
      sendNow(abandonableStatement('select * from orders', run)())
    )
    stopStatements(scope, 'deadline')
    await running.catch(() => undefined)
    expect(statementFigures().timeouts).toBe(before + 1)
  })

  test('a write still running after its request was abandoned is counted until it ends', async () => {
    const scope = readRequest()
    const { run, answer } = fakeQuery()
    const before = statementFigures().abandonedRunning
    const writing = runInStatementScope(scope, () =>
      sendNow(abandonableStatement('delete from orders', run)())
    )
    stopStatements(scope, 'left')
    expect(statementFigures().abandonedRunning).toBe(before + 1)

    answer.resolve?.([])
    await writing
    expect(statementFigures().abandonedRunning).toBe(before)
  })

  test('a read sent before a write of its transaction went out is not cancelled once it did', async () => {
    const scope = readRequest()
    const transaction: TransactionWrites = {}
    const read = fakeQuery()
    const write = fakeQuery()
    const reading = runInStatementScope(scope, () =>
      sendNow(abandonableStatement('select * from orders', read.run, transaction)())
    )
    const writing = runInStatementScope(scope, () =>
      sendNow(abandonableStatement('insert into orders values (1)', write.run, transaction)())
    )

    stopStatements(scope, 'deadline')
    read.answer.resolve?.([{ id: 1 }])
    write.answer.resolve?.([])

    await expect(reading).resolves.toEqual([{ id: 1 }])
    await expect(writing).resolves.toEqual([])
    expect(read.seen.cancelled).toBe(0)
  })

  test('once a request wrote, outside any transaction, none of its later reads is stopped', async () => {
    const scope = readRequest()
    const write = fakeQuery()
    const running = fakeQuery()
    const later = fakeQuery()
    const wrote = runInStatementScope(scope, () =>
      sendNow(abandonableStatement('insert into orders values (1)', write.run)())
    )
    write.answer.resolve?.([])
    await wrote
    const reading = runInStatementScope(scope, () =>
      sendNow(abandonableStatement('select * from automations', running.run)())
    )

    stopStatements(scope, 'deadline')
    const next = runInStatementScope(scope, () =>
      sendNow(abandonableStatement('select * from webhooks', later.run)())
    )
    running.answer.resolve?.([])
    later.answer.resolve?.([])

    await expect(reading).resolves.toEqual([])
    await expect(next).resolves.toEqual([])
    expect(running.seen.cancelled).toBe(0)
    expect(later.seen.sent).toBe(1)
  })

  test('a statement that lasts past its cancel counts as a write: it ends every stop', async () => {
    const scope = readRequest()
    const sequence = fakeQuery()
    const read = fakeQuery()
    const advanced = runInStatementScope(scope, () =>
      sendNow(abandonableStatement("select nextval('orders_id_seq')", sequence.run)())
    )
    sequence.answer.resolve?.([{ nextval: 2 }])
    await advanced

    stopStatements(scope, 'left')
    const reading = runInStatementScope(scope, () =>
      sendNow(abandonableStatement('select * from orders', read.run)())
    )
    read.answer.resolve?.([])

    await expect(reading).resolves.toEqual([])
    expect(scope.interrupt.signal.aborted).toBe(false)
  })

  test('a request served in process for another is abandoned with it, unless that one wrote', () => {
    const outer = readRequest()
    const inner = runInStatementScope(outer, () => readRequest())
    stopStatements(outer, 'left')
    expect(inner.statements.signal.reason).toBe('left')
    expect(inner.interrupt.signal.aborted).toBe(true)

    const writing = readRequest()
    writing.writeStarted = true
    const served = runInStatementScope(writing, () => readRequest())
    stopStatements(writing, 'deadline')
    expect(served.statements.signal.aborted).toBe(false)

    const answered = readRequest()
    const closed = runInStatementScope(answered, () => readRequest())
    closeStatementScope(closed)
    stopStatements(answered, 'left')
    expect(closed.statements.signal.aborted).toBe(false)
  })

  test('a background run is never stopped by the request that started it', async () => {
    const scope = readRequest()
    stopStatements(scope, 'left')
    const background = fakeQuery()

    const ran = runInStatementScope(scope, () =>
      Effect.runPromise(
        outsideStatementScope(
          Effect.promise(() => {
            const seen = currentStatementScope()
            const sent = sendNow(abandonableStatement('select * from orders', background.run)())
            background.answer.resolve?.([{ id: 1 }])
            return sent.then((rows) => ({ seen, rows }))
          })
        )
      )
    )

    await expect(ran).resolves.toEqual({ seen: undefined, rows: [{ id: 1 }] })
    expect(background.seen.sent).toBe(1)
  })

  test('work several readers wait on stops only once every one of them left', async () => {
    const first = readRequest()
    const second = readRequest()
    const work = sharedStatementWork()
    runInStatementScope(first, work.join)
    runInStatementScope(second, work.join)
    const probe = fakeQuery()
    const probing = work.run(() =>
      sendNow(abandonableStatement('select column_name from columns', probe.run)())
    )

    stopStatements(first, 'left')
    expect(probe.seen.cancelled).toBe(0)
    expect(work.abandoned()).toBe(false)

    stopStatements(second, 'deadline')
    await expect(probing).rejects.toThrow('canceling statement')
    expect(probe.seen.cancelled).toBe(1)
    expect(work.abandoned()).toBe(true)
  })

  test('work a waiter outside any request needs is never stopped', () => {
    const reader = readRequest()
    const work = sharedStatementWork()
    runInStatementScope(reader, work.join)
    work.join()
    stopStatements(reader, 'left')
    expect(work.abandoned()).toBe(false)
  })

  test('a statement the database stopped for time is counted, whatever its language; a cancel the engine asked for a reader who left is not', async () => {
    const scope = readRequest()
    const timedOut = fakeQuery()
    const left = fakeQuery()
    const before = statementFigures().timeouts
    const byDatabase = runInStatementScope(scope, () =>
      sendNow(abandonableStatement('select * from orders', timedOut.run)())
    )
    timedOut.answer.reject?.(
      Object.assign(new Error("annulation de la requête à cause du délai d'attente"), {
        errno: '57014',
      })
    )
    await byDatabase.catch(() => undefined)
    expect(statementFigures().timeouts).toBe(before + 1)

    const reading = runInStatementScope(scope, () =>
      sendNow(abandonableStatement('select * from orders', left.run)())
    )
    stopStatements(scope, 'left')
    await reading.catch(() => undefined)
    expect(left.seen.cancelled).toBe(1)
    expect(statementFigures().timeouts).toBe(before + 1)
  })
})

const abandonedAfter = (
  options: { readonly readRequest: boolean; readonly deadlineStops: boolean },
  act: (scope: ReturnType<typeof openStatementScope>) => Promise<void> | void
) => {
  const scope = openStatementScope(options)
  return runInStatementScope(scope, async () => {
    await act(scope)
    return currentStatementScope()?.abandoned
  })
}

describe('the scope abandoned', () => {
  test('is aborted, with its reason, when the reader of a read request leaves', async () => {
    const abandoned = await abandonedAfter(
      { readRequest: true, deadlineStops: true },
      (scope) => void stopStatements(scope, 'left')
    )
    expect(abandoned?.aborted).toBe(true)
    expect(abandoned?.reason).toBe('left')
  })

  test('is aborted at the deadline, unless the database bounds the statements', async () => {
    const byDeadline = await abandonedAfter(
      { readRequest: true, deadlineStops: true },
      (scope) => void stopStatements(scope, 'deadline')
    )
    expect(byDeadline?.reason).toBe('deadline')
    const byDatabase = await abandonedAfter(
      { readRequest: true, deadlineStops: false },
      (scope) => void stopStatements(scope, 'deadline')
    )
    expect(byDatabase?.aborted).toBe(false)
  })

  test('is never aborted once a write of the request went out', async () => {
    const { run, answer } = fakeQuery()
    const abandoned = await abandonedAfter(
      { readRequest: true, deadlineStops: true },
      async (scope) => {
        const write = sendNow(abandonableStatement('update "session" set "x" = 1', run)())
        answer.resolve?.([])
        await write
        stopStatements(scope, 'left')
        stopStatements(scope, 'deadline')
      }
    )
    expect(abandoned?.aborted).toBe(false)
  })

  test('a request served in process for an abandoned one is abandoned with it', async () => {
    const parent = readRequest()
    const child = await runInStatementScope(parent, async () => {
      const opened = openStatementScope({ readRequest: true, deadlineStops: true })
      stopStatements(parent, 'left')
      return runInStatementScope(opened, () => currentStatementScope()?.abandoned)
    })
    expect(child?.aborted).toBe(true)
    closeStatementScope(parent)
  })
})

describe('markWriteStarted', () => {
  test('a read running when the request ends is not cancelled once its write was said to begin', async () => {
    const scope = readRequest()
    const { seen, run, answer } = fakeQuery()
    const read = runInStatementScope(scope, () => {
      const sent = sendNow(abandonableStatement('select * from orders', run)())
      markWriteStarted()
      return sent
    })
    stopStatements(scope, 'deadline')
    answer.resolve?.(['order'])
    expect(await read).toEqual(['order'])
    expect(seen.cancelled).toBe(0)
  })

  test('outside a request there is nothing to mark', () => {
    expect(markWriteStarted()).toBeUndefined()
  })
})
