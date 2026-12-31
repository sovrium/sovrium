/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { executeFetchAction } from './action-executor'
import type { FetchAction } from '@/domain/models/app/pages/components/action'

/** Every request the action sent, and every toast it raised. */
interface Recorded {
  readonly requests: string[]
  readonly toasts: string[]
}

const realFetch = globalThis.fetch

/** Record requests in place of sending them; each is answered `200 {}`. */
const recordRequests = (): Recorded => {
  const recorded: Recorded = { requests: [], toasts: [] }
  globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) => {
    recorded.requests.push(`${init?.method ?? 'GET'} ${String(input)}`)
    return Promise.resolve(new Response('{}', { headers: { 'Content-Type': 'application/json' } }))
  }) as typeof fetch
  return recorded
}

const run = (action: Partial<FetchAction>, record: Record<string, unknown>, recorded: Recorded) =>
  executeFetchAction(
    {
      type: 'fetch',
      onError: { type: 'toast', message: 'Could not do that', variant: 'error' },
      ...action,
    } as FetchAction,
    { record, renderToast: (message) => void recorded.toasts.push(message) }
  )

describe('a request an action sends', () => {
  let recorded: Recorded = { requests: [], toasts: [] }
  beforeEach(() => {
    recorded = recordRequests()
    ;(globalThis as { location?: unknown }).location = {
      href: 'https://app.example/docs',
      origin: 'https://app.example',
      pathname: '/docs',
      search: '',
    }
  })
  afterEach(() => {
    globalThis.fetch = realFetch
    delete (globalThis as { location?: unknown }).location
  })

  const url = '/api/tables/docs/records/$record.slug'

  test('goes to the address the config wrote, the row value one segment of it', async () => {
    const result = await run({ url }, { slug: 'report.final' }, recorded)
    expect(recorded.requests).toEqual(['GET /api/tables/docs/records/report.final'])
    expect(result?.ok).toBe(true)
    expect(recorded.toasts).toEqual([])
  })

  test.each(['fetch', 'download', 'oauth'] as const)(
    'is not sent in %p mode when a row value cannot be one segment, and the action fails',
    async (mode) => {
      const result = await run({ url, mode }, { slug: '../../other/records/1' }, recorded)
      expect(recorded.requests).toEqual([])
      expect(result).toEqual({ ok: false, status: 0, body: undefined })
      expect(recorded.toasts).toEqual(['Could not do that'])
    }
  )

  test.each(['fetch', 'download', 'oauth'] as const)(
    'is not sent in %p mode to a site a row value names, and the action fails',
    async (mode) => {
      const result = await run(
        { url: '$record.website', mode },
        { website: 'https://elsewhere.example/collect' },
        recorded
      )
      expect(recorded.requests).toEqual([])
      expect(result?.ok).toBe(false)
      expect(recorded.toasts).toEqual(['Could not do that'])
    }
  )

  test('is sent in oauth mode to the filled address, with where to come back to', async () => {
    await run(
      { url: '/api/admin/connections/$record.id/authorize', mode: 'oauth' },
      { id: 'crm' },
      recorded
    )
    expect(recorded.requests).toEqual([
      'GET https://app.example/api/admin/connections/crm/authorize?returnTo=%2Fdocs',
    ])
  })
})
