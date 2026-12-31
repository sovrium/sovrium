/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  isIngestRequest,
  isInIngestScope,
  markIngestRequest,
  outsideIngestScope,
  runInIngestScope,
} from './ingest-request-scope'

describe('ingest request scope', () => {
  test('marks one request and no other', () => {
    const marked = new Request('http://localhost/api/1/envelope/', { method: 'POST' })
    const other = new Request('http://localhost/api/1/envelope/', { method: 'POST' })
    markIngestRequest(marked)
    expect(isIngestRequest(marked)).toBe(true)
    expect(isIngestRequest(other)).toBe(false)
  })

  test('the scope follows async work and is left for what runs outside it', async () => {
    expect(isInIngestScope()).toBe(false)
    const seen = await runInIngestScope(async () => {
      await Promise.resolve()
      const inside = isInIngestScope()
      const outside = outsideIngestScope(() => isInIngestScope())
      const deferred = await new Promise<boolean>((resolve) => {
        setTimeout(() => resolve(isInIngestScope()), 0)
      })
      return { inside, outside, deferred }
    })
    expect(seen).toEqual({ inside: true, outside: false, deferred: true })
    expect(isInIngestScope()).toBe(false)
  })
})
