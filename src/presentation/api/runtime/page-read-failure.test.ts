/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { SystemReadFailedError } from '@/domain/errors/system-read-failed-error'
import { pageAnswerFor, watchPageRead } from './page-read-failure'

describe('pageAnswerFor', () => {
  test('a page whose own read failed is a 503 no cache may keep', () => {
    expect(pageAnswerFor(true, { status: 200, cacheControl: 'public, max-age=300' })).toEqual({
      status: 503,
      cacheControl: 'no-store',
      cacheable: false,
    })
    expect(pageAnswerFor(true, { status: 404, cacheControl: 'private, no-cache' }).status).toBe(503)
  })

  test('any other page keeps the answer its route would send', () => {
    expect(pageAnswerFor(false, { status: 404, cacheControl: 'private, no-cache' })).toEqual({
      status: 404,
      cacheControl: 'private, no-cache',
      cacheable: true,
    })
  })
})

/** A reader whose read failed. */
const failing = () => Promise.reject(new SystemReadFailedError('/api/ledger'))

describe('watchPageRead', () => {
  test("records the failure of the page's own read, the one naming its configured endpoint", async () => {
    const watched = watchPageRead(failing)
    await expect(watched.read('/api/ledger/1', 'result', '/api/ledger/:id')).rejects.toThrow()
    expect(watched.failed()).toBe(true)
  })

  test('a failed read with no configured endpoint (a graph, a matrix) is not the page’s', async () => {
    const watched = watchPageRead(failing)
    await expect(watched.read('/api/ledger', undefined)).rejects.toThrow()
    expect(watched.failed()).toBe(false)
  })

  test('a refusal or a missing record is not a failure', async () => {
    const watched = watchPageRead(() => Promise.resolve(undefined))
    expect(await watched.read('/api/ledger/1', 'result', '/api/ledger/:id')).toBeUndefined()
    expect(watched.failed()).toBe(false)
  })
})
