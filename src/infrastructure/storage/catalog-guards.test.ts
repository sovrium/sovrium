/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { withSpellingLock } from './catalog-guards'

/** A write that records when it starts and ends, and yields in between. */
const tracedWrite = (log: string[], name: string): Effect.Effect<void> =>
  Effect.gen(function* () {
    yield* Effect.sync(() => log.push(`${name}:start`))
    yield* Effect.sleep('20 millis')
    yield* Effect.sync(() => log.push(`${name}:end`))
  })

describe('withSpellingLock', () => {
  test('runs two writes of spellings of one key one after the other', async () => {
    const log: string[] = []
    await Effect.runPromise(
      Effect.all(
        [
          tracedWrite(log, 'a').pipe(withSpellingLock('Briefs/Café.txt')),
          tracedWrite(log, 'b').pipe(withSpellingLock('briefs/café.TXT')),
        ],
        { concurrency: 'unbounded' }
      )
    )
    expect(log).toEqual(['a:start', 'a:end', 'b:start', 'b:end'])
  })

  test('leaves writes of unrelated keys concurrent', async () => {
    const log: string[] = []
    await Effect.runPromise(
      Effect.all(
        [
          tracedWrite(log, 'a').pipe(withSpellingLock('a.txt')),
          tracedWrite(log, 'b').pipe(withSpellingLock('b.txt')),
        ],
        { concurrency: 'unbounded' }
      )
    )
    expect(log.slice(0, 2)).toEqual(['a:start', 'b:start'])
  })

  test('a failed write releases the lock for the next one', async () => {
    const failed = await Effect.runPromise(
      Effect.fail('boom').pipe(withSpellingLock('x.txt'), Effect.flip)
    )
    expect(failed).toBe('boom')
    const after = await Effect.runPromise(Effect.succeed('ok').pipe(withSpellingLock('X.txt')))
    expect(after).toBe('ok')
  })
})
