/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Fiber } from 'effect'
import {
  indexBuildInProgress,
  isIndexBeingBuilt,
  untilIndexBuildsEnd,
  waitForIndexBuilds,
} from './index-build-in-progress'

describe('isIndexBeingBuilt', () => {
  test("reads the database's build progress for the table, never its own session", async () => {
    const asked: { statement: string; params: readonly unknown[] }[] = []
    const building = await isIndexBeingBuilt(async (statement, params) => {
      asked.push({ statement, params })
      return [{ building: 1 }]
    }, 'tickets')
    expect(building).toBe(true)
    expect(asked).toHaveLength(1)
    expect(asked[0]?.params).toEqual(['tickets'])
    expect(asked[0]?.statement).toContain('pg_stat_progress_create_index')
    expect(asked[0]?.statement).toContain('pg_backend_pid()')
  })

  test('answers false when no session is building on the table', async () => {
    expect(await isIndexBeingBuilt(async () => [], 'tickets')).toBe(false)
  })
})

describe('untilIndexBuildsEnd', () => {
  test("takes the build's own lock mode in a transaction of its own, and lets it go at once", async () => {
    const statements: string[] = []
    await untilIndexBuildsEnd(async (statement) => {
      statements.push(statement)
    }, '"tickets"')
    expect(statements).toEqual([
      'BEGIN',
      'LOCK TABLE "tickets" IN SHARE UPDATE EXCLUSIVE MODE',
      'COMMIT',
    ])
  })

  test('rolls back and rethrows when the wait is refused', async () => {
    const statements: string[] = []
    const refused = untilIndexBuildsEnd(async (statement) => {
      statements.push(statement)
      if (statement.startsWith('LOCK')) throw new Error('canceling statement')
    }, '"tickets"')
    await expect(refused).rejects.toThrow('canceling statement')
    expect(statements.at(-1)).toBe('ROLLBACK')
  })
})

describe('the Effect forms', () => {
  test('a progress read the database refuses answers undefined, so the table is left as it is', async () => {
    const answer = await Effect.runPromise(
      indexBuildInProgress(
        async () => {
          throw new Error('permission denied')
        },
        'tickets',
        '[test]'
      )
    )
    expect(answer).toBeUndefined()
  })

  test('a refused wait still lets the reconciliation read the table again, without saying the build ended', async () => {
    const said: string[] = []
    await expect(
      Effect.runPromise(
        waitForIndexBuilds(
          async () => {
            throw new Error('canceling statement')
          },
          'tickets',
          '[test]',
          (line) => said.push(line)
        )
      )
    ).resolves.toBeUndefined()
    expect(said).toEqual([
      '[test] the server waits for the index build of another session on "tickets"',
    ])
  })
})

describe('the wait is never silent', () => {
  test.each(['[command-search]', '[derived-indexes]'])(
    '%s says once which table it waits on, and once that the build ended, only after it ended',
    async (label) => {
      const said: string[] = []
      const order: string[] = []
      await Effect.runPromise(
        waitForIndexBuilds(
          async (statement) => {
            order.push(statement)
            return []
          },
          'tickets',
          label,
          (line) => {
            said.push(line)
            order.push(line)
          }
        )
      )
      const waiting = `${label} the server waits for the index build of another session on "tickets"`
      const ended = `${label} the index build of another session on "tickets" ended`
      expect(said).toEqual([waiting, ended])
      expect(order).toEqual([
        waiting,
        'BEGIN',
        'LOCK TABLE tickets IN SHARE UPDATE EXCLUSIVE MODE',
        'COMMIT',
        ended,
      ])
    }
  )

  test('a wait a stop interrupts says nothing after its first line', async () => {
    const said: string[] = []
    await Effect.runPromise(
      Effect.gen(function* () {
        const fiber = yield* Effect.forkChild(
          waitForIndexBuilds(
            (statement) =>
              statement.startsWith('LOCK') ? new Promise(() => undefined) : Promise.resolve([]),
            'tickets',
            '[derived-indexes]',
            (line) => said.push(line)
          )
        )
        yield* Effect.sleep('10 millis')
        yield* Fiber.interrupt(fiber)
      })
    )
    expect(said).toEqual([
      '[derived-indexes] the server waits for the index build of another session on "tickets"',
    ])
  })
})
