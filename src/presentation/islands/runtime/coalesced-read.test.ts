/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterEach, describe, expect, spyOn, test } from 'bun:test'
import { coalescingKey, fetchCoalesced, forgetReadsInFlight } from './coalesced-read'

const stubFetch = (respond: () => Promise<Response>) =>
  spyOn(globalThis, 'fetch').mockImplementation((() => respond()) as unknown as typeof fetch)

describe('fetchCoalesced', () => {
  let spy: ReturnType<typeof stubFetch> | undefined

  afterEach(() => {
    spy?.mockRestore()
  })

  test('sends one request for identical reads in flight together, and each caller reads its own body', async () => {
    spy = stubFetch(() =>
      Promise.resolve(new Response('{"browsers":[1]}', { status: 200, headers: { 'X-Id': 'one' } }))
    )
    const [first, second] = await Promise.all([
      fetchCoalesced('/api/analytics/devices?from=a', undefined),
      fetchCoalesced('/api/analytics/devices?from=a', undefined),
    ])
    expect(spy).toHaveBeenCalledTimes(1)
    expect(await first.json()).toEqual({ browsers: [1] })
    expect(await second.json()).toEqual({ browsers: [1] })
    expect(second.headers.get('X-Id')).toBe('one')
  })

  test('asks again once the first read has settled', async () => {
    spy = stubFetch(() => Promise.resolve(new Response('[]', { status: 200 })))
    await fetchCoalesced('/api/admin/forms', undefined)
    await fetchCoalesced('/api/admin/forms', undefined)
    expect(spy).toHaveBeenCalledTimes(2)
  })

  test('shares one request for the same query written in a different order', async () => {
    spy = stubFetch(() => Promise.resolve(new Response('{"items":[]}', { status: 200 })))
    const [first, second] = await Promise.all([
      fetchCoalesced('/api/admin/links?limit=25&page=1', undefined),
      fetchCoalesced('/api/admin/links?page=1&limit=25', undefined),
    ])
    expect(spy).toHaveBeenCalledTimes(1)
    expect(spy.mock.calls[0]?.[0]).toBe('/api/admin/links?limit=25&page=1')
    expect(await second.json()).toEqual(await first.json())
  })

  test('the sharing key sorts the query and leaves a bare path as it is', () => {
    expect(coalescingKey('/x?b=2&a=1')).toBe('/x?a=1&b=2')
    expect(coalescingKey('/x')).toBe('/x')
  })

  test('keeps different addresses apart', async () => {
    spy = stubFetch(() => Promise.resolve(new Response('[]', { status: 200 })))
    await Promise.all([fetchCoalesced('/a?x=1', undefined), fetchCoalesced('/a?x=2', undefined)])
    expect(spy).toHaveBeenCalledTimes(2)
  })

  test('hands every caller the status of a refused read', async () => {
    spy = stubFetch(() => Promise.resolve(new Response('nope', { status: 404 })))
    const [first, second] = await Promise.all([
      fetchCoalesced('/b', undefined),
      fetchCoalesced('/b', undefined),
    ])
    expect([first.status, second.status]).toEqual([404, 404])
    expect(await second.text()).toBe('nope')
  })

  test('rejects every caller when the network fails, then lets the next read try again', async () => {
    spy = stubFetch(() => Promise.reject(new TypeError('Failed to fetch')))
    const results = await Promise.allSettled([
      fetchCoalesced('/c', undefined),
      fetchCoalesced('/c', undefined),
    ])
    expect(results.map((r) => r.status)).toEqual(['rejected', 'rejected'])
    spy.mockRestore()
    spy = stubFetch(() => Promise.resolve(new Response(null, { status: 204 })))
    expect((await fetchCoalesced('/c', undefined)).status).toBe(204)
  })

  test('a read made after forgetReadsInFlight asks again, and the forgotten request settles without unsharing it', async () => {
    const answers = ['before', 'after', 'later']
    const releases: (() => void)[] = []
    spy = stubFetch(
      () =>
        new Promise<Response>((resolve) => {
          const body = answers.shift() ?? ''
          releases.push(() => resolve(new Response(body, { status: 200 })))
        })
    )
    const stale = fetchCoalesced('/api/admin/buckets/uploads/files', undefined)
    forgetReadsInFlight()
    const fresh = fetchCoalesced('/api/admin/buckets/uploads/files', undefined)
    expect(spy).toHaveBeenCalledTimes(2)
    releases[0]?.()
    expect(await (await stale).text()).toBe('before')
    // The forgotten request settling must not drop the fresh one: a third
    // reader still joins the request in flight.
    const joined = fetchCoalesced('/api/admin/buckets/uploads/files', undefined)
    expect(spy).toHaveBeenCalledTimes(2)
    releases[1]?.()
    expect(await (await fresh).text()).toBe('after')
    expect(await (await joined).text()).toBe('after')
  })

  test('a caller giving up stops waiting, and the request goes on for the caller still waiting', async () => {
    const sent: AbortSignal[] = []
    const answers: (() => void)[] = []
    spy = spyOn(globalThis, 'fetch').mockImplementation(
      ((_url: string, init?: RequestInit) =>
        new Promise<Response>((resolve, reject) => {
          if (init?.signal) sent.push(init.signal)
          init?.signal?.addEventListener('abort', () =>
            reject(new DOMException('The read was given up', 'AbortError'))
          )
          answers.push(() => resolve(new Response('{"count":3}', { status: 200 })))
        })) as unknown as typeof fetch
    )
    const [grid, badge] = [new AbortController(), new AbortController()]
    const left = fetchCoalesced('/api/admin/runs?limit=5', grid.signal)
    const stayed = fetchCoalesced('/api/admin/runs?limit=5', badge.signal)
    expect(spy).toHaveBeenCalledTimes(1)
    grid.abort()
    await expect(left).rejects.toBe(grid.signal.reason)
    expect(sent[0]?.aborted).toBe(false)
    answers[0]?.()
    expect(await (await stayed).json()).toEqual({ count: 3 })
  })

  test('the request is aborted in the browser when its last caller gives up, and the next read asks afresh', async () => {
    const sent: AbortSignal[] = []
    spy = spyOn(globalThis, 'fetch').mockImplementation(
      ((_url: string, init?: RequestInit) =>
        new Promise<Response>((resolve, reject) => {
          if (init?.signal) sent.push(init.signal)
          init?.signal?.addEventListener('abort', () =>
            reject(new DOMException('The read was given up', 'AbortError'))
          )
          if (sent.length > 1) resolve(new Response('[]', { status: 200 }))
        })) as unknown as typeof fetch
    )
    const [first, second] = [new AbortController(), new AbortController()]
    // Each caller's rejection is heard at once, as a query hears its own.
    const one = fetchCoalesced('/api/admin/runs?page=2', first.signal).catch((error) => error)
    const two = fetchCoalesced('/api/admin/runs?page=2', second.signal).catch((error) => error)
    first.abort()
    second.abort()
    expect(await one).toBe(first.signal.reason)
    expect(await two).toBe(second.signal.reason)
    expect(sent[0]?.aborted).toBe(true)
    const again = await fetchCoalesced('/api/admin/runs?page=2', new AbortController().signal)
    expect(again.status).toBe(200)
    expect(spy).toHaveBeenCalledTimes(2)
  })

  test('a caller already gone sends nothing', async () => {
    spy = stubFetch(() => Promise.resolve(new Response('[]', { status: 200 })))
    const gone = new AbortController()
    gone.abort()
    await expect(fetchCoalesced('/api/admin/forms', gone.signal)).rejects.toBe(gone.signal.reason)
    expect(spy).not.toHaveBeenCalled()
  })
})
