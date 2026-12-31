/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Deferred, Effect, Fiber } from 'effect'
import { makeRefinementTurns } from './ai-refinement-turns'

const field = { appId: 'shop', tableName: 'notes', recordId: '1', fieldName: 'summary' }

/** A refinement that records when it runs and waits on `gate` before it ends. */
const held = (log: string[], name: string, gate: Deferred.Deferred<void>) =>
  Effect.gen(function* () {
    log.push(`start ${name}`)
    yield* Deferred.await(gate)
    log.push(`end ${name}`)
    return name
  })

const settle = Effect.sleep('5 millis')

describe('the turns of one field’s refinements', () => {
  test('a request arriving while one runs waits for it, and is never dropped', async () => {
    const turns = makeRefinementTurns()
    const log: string[] = []
    const first = Deferred.makeUnsafe<void>()
    const second = Deferred.makeUnsafe<void>()
    const results = await Effect.runPromise(
      Effect.gen(function* () {
        const a = yield* Effect.forkChild(turns.inTurn(field, held(log, 'a', first)))
        yield* settle
        const b = yield* Effect.forkChild(turns.inTurn(field, held(log, 'b', second)))
        yield* settle
        expect(log).toEqual(['start a'])
        expect(turns.hasSuccessor(field)).toBe(true)
        yield* Deferred.succeed(first, undefined)
        yield* settle
        expect(log).toEqual(['start a', 'end a', 'start b'])
        yield* Deferred.succeed(second, undefined)
        return [yield* Fiber.join(a), yield* Fiber.join(b)]
      })
    )
    expect(results).toEqual(['a', 'b'])
    expect(turns.hasSuccessor(field)).toBe(false)
  })

  test('a newer request replaces a waiting one: one runs, one waits, at most', async () => {
    const turns = makeRefinementTurns()
    const log: string[] = []
    const gate = Deferred.makeUnsafe<void>()
    const results = await Effect.runPromise(
      Effect.gen(function* () {
        const a = yield* Effect.forkChild(turns.inTurn(field, held(log, 'a', gate)))
        yield* settle
        const waiting = yield* Effect.forEach(['b', 'c', 'd'], (name) =>
          Effect.forkChild(turns.inTurn(field, held(log, name, gate)))
        )
        yield* settle
        yield* Deferred.succeed(gate, undefined)
        return [yield* Fiber.join(a), ...(yield* Effect.forEach(waiting, Fiber.join))]
      })
    )
    expect(results).toEqual(['a', undefined, undefined, 'd'])
    expect(log).toEqual(['start a', 'end a', 'start d', 'end d'])
  })

  test('the turn passes on when the running refinement is interrupted, or fails', async () => {
    const turns = makeRefinementTurns()
    const log: string[] = []
    const gate = Deferred.makeUnsafe<void>()
    const open = Deferred.makeUnsafe<void>()
    await Effect.runPromise(
      Effect.gen(function* () {
        const a = yield* Effect.forkChild(turns.inTurn(field, held(log, 'a', gate)))
        yield* settle
        const b = yield* Effect.forkChild(
          turns.inTurn(field, Effect.andThen(held(log, 'b', open), Effect.fail('refused')))
        )
        yield* settle
        yield* Fiber.interrupt(a)
        yield* settle
        expect(log).toEqual(['start a', 'start b'])
        yield* Deferred.succeed(open, undefined)
        yield* Effect.exit(Fiber.join(b))
        // The field is free again: a new request runs at once.
        expect(yield* turns.inTurn(field, Effect.succeed('c'))).toBe('c')
      })
    )
  })

  test('a waiter interrupted before its turn gives its place back and leaves nothing behind', async () => {
    const turns = makeRefinementTurns()
    const log: string[] = []
    const gate = Deferred.makeUnsafe<void>()
    await Effect.runPromise(
      Effect.gen(function* () {
        const a = yield* Effect.forkChild(turns.inTurn(field, held(log, 'a', gate)))
        yield* settle
        const b = yield* Effect.forkChild(turns.inTurn(field, Effect.succeed('b')))
        yield* settle
        yield* Fiber.interrupt(b)
        expect(turns.hasSuccessor(field)).toBe(false)
        yield* Deferred.succeed(gate, undefined)
        yield* Fiber.join(a)
        // Idle again: the next request runs at once, so no entry was left waiting.
        expect(yield* turns.inTurn(field, Effect.succeed('c'))).toBe('c')
      })
    )
    expect(log).toEqual(['start a', 'end a'])
  })

  test('two fields have turns of their own', async () => {
    const turns = makeRefinementTurns()
    const log: string[] = []
    const gate = Deferred.makeUnsafe<void>()
    await Effect.runPromise(
      Effect.gen(function* () {
        const a = yield* Effect.forkChild(turns.inTurn(field, held(log, 'a', gate)))
        yield* settle
        const other = { ...field, fieldName: 'title_en' }
        expect(yield* turns.inTurn(other, Effect.succeed('other'))).toBe('other')
        yield* Deferred.succeed(gate, undefined)
        yield* Fiber.join(a)
      })
    )
  })
})
