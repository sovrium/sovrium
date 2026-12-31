/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Fiber, Ref } from 'effect'
import { KeyedTurns } from '@/application/ports/services/keyed-turns'
import { KeyedTurnsLive } from './keyed-turns-live'

const run = <A, E>(effect: Effect.Effect<A, E, KeyedTurns>) =>
  Effect.runPromise(effect.pipe(Effect.provide(KeyedTurnsLive)))

/** Work that records when it starts and ends, around a short pause. */
const work = (log: Ref.Ref<readonly string[]>, name: string) =>
  Effect.gen(function* () {
    yield* Ref.update(log, (entries) => [...entries, `${name}:start`])
    yield* Effect.sleep('20 millis')
    yield* Ref.update(log, (entries) => [...entries, `${name}:end`])
  })

describe('KeyedTurnsLive', () => {
  test('runs work under one key one after the other', async () => {
    const log = await run(
      Effect.gen(function* () {
        const { inTurn } = yield* KeyedTurns
        const entries = yield* Ref.make<readonly string[]>([])
        const first = yield* Effect.forkChild(inTurn('a@example.com')(work(entries, 'one')))
        const second = yield* Effect.forkChild(inTurn('a@example.com')(work(entries, 'two')))
        yield* Fiber.join(first)
        yield* Fiber.join(second)
        return yield* Ref.get(entries)
      })
    )
    expect(log).toEqual(['one:start', 'one:end', 'two:start', 'two:end'])
  })

  test('runs work under different keys at once', async () => {
    const log = await run(
      Effect.gen(function* () {
        const { inTurn } = yield* KeyedTurns
        const entries = yield* Ref.make<readonly string[]>([])
        const first = yield* Effect.forkChild(inTurn('a@example.com')(work(entries, 'one')))
        const second = yield* Effect.forkChild(inTurn('b@example.com')(work(entries, 'two')))
        yield* Fiber.join(first)
        yield* Fiber.join(second)
        return yield* Ref.get(entries)
      })
    )
    expect(log.slice(0, 2).toSorted()).toEqual(['one:start', 'two:start'])
  })

  test('releases a key whose work failed', async () => {
    const answer = await run(
      Effect.gen(function* () {
        const { inTurn } = yield* KeyedTurns
        yield* Effect.ignore(inTurn('a@example.com')(Effect.fail('refused')))
        return yield* inTurn('a@example.com')(Effect.succeed('next'))
      })
    )
    expect(answer).toBe('next')
  })

  test('places in line keep the order they were taken in, whatever order the work arrives', async () => {
    const log = await run(
      Effect.gen(function* () {
        const { placesInLine } = yield* KeyedTurns
        const entries = yield* Ref.make<readonly string[]>([])
        const [first] = yield* placesInLine(['record:parcels:1'])
        const [second] = yield* placesInLine(['record:parcels:1'])
        // The later place's work arrives first, and still waits for the earlier one.
        const late = yield* Effect.forkChild(second!.run(work(entries, 'labelled')))
        yield* Effect.sleep('10 millis')
        const early = yield* Effect.forkChild(first!.run(work(entries, 'received')))
        yield* Fiber.join(late)
        yield* Fiber.join(early)
        return yield* Ref.get(entries)
      })
    )
    expect(log).toEqual(['received:start', 'received:end', 'labelled:start', 'labelled:end'])
  })

  test('a place left while the one ahead still runs keeps the places behind it waiting', async () => {
    const log = await run(
      Effect.gen(function* () {
        const { placesInLine } = yield* KeyedTurns
        const entries = yield* Ref.make<readonly string[]>([])
        const [first] = yield* placesInLine(['record:parcels:4'])
        const [skipped] = yield* placesInLine(['record:parcels:4'])
        const [third] = yield* placesInLine(['record:parcels:4'])
        const early = yield* Effect.forkChild(first!.run(work(entries, 'received')))
        // Left without running, while the first place still holds the line.
        yield* skipped!.leave
        const late = yield* Effect.forkChild(third!.run(work(entries, 'labelled')))
        yield* Fiber.join(early)
        yield* Fiber.join(late)
        return yield* Ref.get(entries)
      })
    )
    expect(log).toEqual(['received:start', 'received:end', 'labelled:start', 'labelled:end'])
  })

  test('a place stopped while it waits keeps the places behind it waiting', async () => {
    const log = await run(
      Effect.gen(function* () {
        const { placesInLine } = yield* KeyedTurns
        const entries = yield* Ref.make<readonly string[]>([])
        const [first] = yield* placesInLine(['record:parcels:5'])
        const [stopped] = yield* placesInLine(['record:parcels:5'])
        const [third] = yield* placesInLine(['record:parcels:5'])
        const early = yield* Effect.forkChild(first!.run(work(entries, 'received')))
        const waiting = yield* Effect.forkChild(stopped!.run(work(entries, 'never')))
        const late = yield* Effect.forkChild(third!.run(work(entries, 'labelled')))
        yield* Effect.sleep('5 millis')
        yield* Fiber.interrupt(waiting)
        yield* Fiber.join(early)
        yield* Fiber.join(late)
        return yield* Ref.get(entries)
      })
    )
    expect(log).toEqual(['received:start', 'received:end', 'labelled:start', 'labelled:end'])
  })

  test('a line emptied after an early leave lets the next place start at once', async () => {
    const answer = await run(
      Effect.gen(function* () {
        const { placesInLine } = yield* KeyedTurns
        const [first] = yield* placesInLine(['record:parcels:6'])
        const [skipped] = yield* placesInLine(['record:parcels:6'])
        yield* skipped!.leave
        yield* first!.run(Effect.void)
        yield* Effect.yieldNow
        // Both places are left: a place taken now has nobody ahead of it.
        const [next] = yield* placesInLine(['record:parcels:6'])
        return yield* next!.run(Effect.succeed('at once')).pipe(Effect.timeout('1 second'))
      })
    )
    expect(answer).toBe('at once')
  })

  test('a place left unrun frees the line, and places under other keys never wait', async () => {
    const answers = await run(
      Effect.gen(function* () {
        const { placesInLine } = yield* KeyedTurns
        const [skipped, other] = yield* placesInLine(['record:parcels:2', 'record:parcels:3'])
        const [next] = yield* placesInLine(['record:parcels:2'])
        const otherAnswer = yield* other!.run(Effect.succeed('other at once'))
        yield* skipped!.leave
        return [otherAnswer, yield* next!.run(Effect.succeed('next after leave'))]
      })
    )
    expect(answers).toEqual(['other at once', 'next after leave'])
  })
})
