/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { reserveThenRead } from './export-email-handler'

describe('reserveThenRead', () => {
  test('a refused reservation is answered without a row read', async () => {
    const reads: string[] = []
    const refusal = new Response(null, { status: 429 })
    const answer = await Effect.runPromise(
      reserveThenRead(
        Effect.succeed(refusal),
        Effect.sync(() => reads.push('read'))
      )
    )
    expect(answer).toBe(refusal)
    expect(reads).toEqual([])
  })

  test('an admitted reservation is made before the read, which then runs once', async () => {
    const order: string[] = []
    const answer = await Effect.runPromise(
      reserveThenRead(
        Effect.sync(() => {
          order.push('reserve')
          return ['caterer@example.org'] as const
        }),
        Effect.sync(() => {
          order.push('read')
          return 'rows'
        })
      )
    )
    expect(order).toEqual(['reserve', 'read'])
    expect(answer).toEqual({ recipients: ['caterer@example.org'], read: 'rows' })
  })
})
