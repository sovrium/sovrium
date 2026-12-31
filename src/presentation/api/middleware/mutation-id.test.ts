/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Hono } from 'hono'
import {
  WRITE_CONTEXT_VARIABLE,
  type WriteContextShape,
} from '@/application/ports/services/write-context'
import { markAnswered } from '@/presentation/api/runtime/request-answered'
import { applyWriteContract } from './mutation-id'
import type { App } from '@/domain/models/app'

/** What a route under the write contract sees of its write context, before and after a deadline. */
const contextSeenAt = async (method: string, path: string) => {
  const hono = applyWriteContract(new Hono(), { name: 'press-kit', tables: [] } as unknown as App)
  const seen: { installed: boolean; before?: number; after?: number } = { installed: false }
  hono.on(method, path, (c) => {
    const context = c.get(WRITE_CONTEXT_VARIABLE as never) as WriteContextShape | undefined
    seen.installed = context !== undefined
    seen.before = context?.answered?.instead()?.status
    markAnswered(c, 504)
    seen.after = context?.answered?.instead()?.status
    return c.body(null, 204)
  })
  await hono.request(path, { method })
  return seen
}

describe('the write contract hands every request under its paths the answered signal', () => {
  test('a write route: its context carries the signal', async () => {
    const seen = await contextSeenAt('POST', '/api/tables/contracts/records')
    expect(seen).toEqual({ installed: true, before: undefined, after: 504 })
  })

  test('a write outside the contract (a booking cancel): no id, but the signal all the same', async () => {
    const seen = await contextSeenAt('POST', '/api/forms/visits/booking/abc/cancel')
    expect(seen).toEqual({ installed: true, before: undefined, after: 504 })
  })
})
