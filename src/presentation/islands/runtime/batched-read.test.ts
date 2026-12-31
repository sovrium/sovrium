/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { aggregateReadUrl, fetchBatchedRead } from './batched-read'
import { forgetReadsInFlight } from './coalesced-read'
import { ownWrites, pageReads, rememberOwnMutation } from './page-write-state'
import { seededAnswer } from './seed-page-data'

const stubFetch = (respond: () => Promise<Response>) =>
  spyOn(globalThis, 'fetch').mockImplementation((() => respond()) as unknown as typeof fetch)

/** The reads a stubbed `POST /api/reads` carried, by call. */
const batchesSent = (calls: readonly (readonly unknown[])[]) =>
  calls
    .filter(([url]) => url === '/api/reads')
    .map(
      ([, init]) =>
        (JSON.parse(String((init as RequestInit).body)) as { reads: { path: string }[] }).reads
    )

/** A batch endpoint answering every read 200 with `{ path }`. */
const answeringBatch = (input: unknown, init?: RequestInit): Promise<Response> => {
  const { reads } = JSON.parse(String(init?.body)) as {
    reads: { path: string; query: Record<string, string[]> }[]
  }
  return Promise.resolve(
    Response.json({
      answers: reads.map((read, n) => ({
        key: String(n),
        status: 200,
        body: { path: read.path, query: read.query },
      })),
    })
  )
}

/** A batch endpoint answering `batch`, and any single GET with `{ single: url }`. */
const batchAnswering = (batch: () => Promise<Response>) =>
  ((url: string) =>
    url === '/api/reads'
      ? batch()
      : Promise.resolve(Response.json({ single: url }))) as unknown as typeof fetch

/** The `POST /api/reads` a stub saw, with the signal it was sent with; it never answers until aborted. */
const holdingBatches = () => {
  const sent: AbortSignal[] = []
  const held = ((url: string, init?: RequestInit) =>
    new Promise<Response>((_, reject) => {
      if (url === '/api/reads' && init?.signal) sent.push(init.signal)
      init?.signal?.addEventListener('abort', () =>
        reject(new DOMException('The read was given up', 'AbortError'))
      )
    })) as unknown as typeof fetch
  return { sent, held }
}

/** `ms` milliseconds of the event loop. */
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** One turn of the event loop: a read with nothing mounting goes out on it. */
const nextTurn = () => new Promise((resolve) => setTimeout(resolve, 0))

const twoFigures = () =>
  Promise.all([
    fetchBatchedRead(aggregateReadUrl('deals', {}), undefined),
    fetchBatchedRead(aggregateReadUrl('deals', { aggregate: 'value:max' }), undefined),
  ])

describe('fetchBatchedRead', () => {
  const ORIGIN = 'http://app.test'
  let spy: ReturnType<typeof stubFetch> | undefined
  const hadLocation = 'location' in globalThis
  const previous = (globalThis as { location?: unknown }).location
  const hadDocument = 'document' in globalThis
  const previousDocument = (globalThis as { document?: unknown }).document
  /** The figure hosts mounted whose component has not committed yet. */
  let mounting: object[] = []
  /** The page's data block, when the page carries one. */
  let block: object | null = null
  /** The island hosts naming planned reads, and whether each committed. */
  let hosts: { readonly keys: string; ready: boolean }[] = []

  beforeEach(() => {
    mounting = []
    block = null
    hosts = []
    Object.defineProperty(globalThis, 'document', {
      value: {
        querySelector: (selector: string) =>
          selector.startsWith('script#') ? block : (mounting[0] ?? null),
        // `[data-planned-read]:not([data-island-ready])`: the hosts not committed yet.
        querySelectorAll: () =>
          hosts.filter((host) => !host.ready).map((host) => ({ getAttribute: () => host.keys })),
      },
      configurable: true,
      writable: true,
    })
    Object.defineProperty(globalThis, 'location', {
      value: { origin: ORIGIN },
      configurable: true,
      writable: true,
    })
  })

  afterEach(() => {
    spy?.mockRestore()
    forgetReadsInFlight()
    if (hadLocation) {
      Object.defineProperty(globalThis, 'location', {
        value: previous,
        configurable: true,
        writable: true,
      })
    } else {
      Reflect.deleteProperty(globalThis, 'location')
    }
    if (hadDocument) {
      Object.defineProperty(globalThis, 'document', {
        value: previousDocument,
        configurable: true,
        writable: true,
      })
    } else {
      Reflect.deleteProperty(globalThis, 'document')
    }
  })

  test('reads started together go out in one batch, each answered with its own body', async () => {
    spy = stubFetch(() => Promise.resolve(new Response('unused')))
    spy.mockImplementation(answeringBatch as unknown as typeof fetch)
    const [count, sum] = await Promise.all([
      fetchBatchedRead(aggregateReadUrl('deals', {}), undefined),
      fetchBatchedRead(aggregateReadUrl('deals', { aggregate: 'value:sum' }), undefined),
    ])
    expect(spy).toHaveBeenCalledTimes(1)
    expect(batchesSent(spy.mock.calls)).toHaveLength(1)
    expect(await count.json()).toEqual({ path: '/api/tables/deals/aggregate', query: {} })
    expect(await sum.json()).toEqual({
      path: '/api/tables/deals/aggregate',
      query: { aggregate: ['value:sum'] },
    })
  })

  test('identical reads started together are one read of the batch', async () => {
    spy = stubFetch(() => Promise.resolve(new Response('unused')))
    spy.mockImplementation(answeringBatch as unknown as typeof fetch)
    await Promise.all([
      fetchBatchedRead('/api/tables/deals/records?limit=1&page=2', undefined),
      fetchBatchedRead('/api/tables/deals/records?limit=1&page=2', undefined),
    ])
    expect(batchesSent(spy.mock.calls)).toEqual([
      [expect.objectContaining({ path: '/api/tables/deals/records' })],
    ])
  })

  test('a re-read after a write never joins a read sent before it', async () => {
    spy = stubFetch(() => Promise.resolve(new Response('unused')))
    spy.mockImplementation(answeringBatch as unknown as typeof fetch)
    const address = '/api/tables/deals/aggregate?aggregate=value%3Asum'
    const before = fetchBatchedRead(address, undefined)
    // The write runtime forgets the reads in flight before it reads again.
    expect(pageReads.batched).toBe(fetchBatchedRead)
    pageReads.forget?.()
    const after = fetchBatchedRead(address, undefined)
    await Promise.all([before, after])
    expect(batchesSent(spy.mock.calls).flat()).toHaveLength(2)
  })

  test('figures mounting from separate tasks within the window go out in one batch', async () => {
    spy = stubFetch(() => Promise.resolve(new Response('unused')))
    spy.mockImplementation(answeringBatch as unknown as typeof fetch)
    mounting = [{}]
    const first = fetchBatchedRead(aggregateReadUrl('deals', {}), undefined)
    // The second chart commits a few tasks later, once its own code has run.
    await new Promise((resolve) => setTimeout(resolve, 8))
    expect(batchesSent(spy.mock.calls)).toHaveLength(0)
    mounting = []
    const second = fetchBatchedRead(aggregateReadUrl('activities', {}), undefined)
    await Promise.all([first, second])
    expect(batchesSent(spy.mock.calls)).toEqual([
      [
        expect.objectContaining({ path: '/api/tables/deals/aggregate' }),
        expect.objectContaining({ path: '/api/tables/activities/aggregate' }),
      ],
    ])
  })

  test('a figure that never commits holds a batch no longer than the cap', async () => {
    spy = stubFetch(() => Promise.resolve(new Response('unused')))
    spy.mockImplementation(answeringBatch as unknown as typeof fetch)
    mounting = [{}]
    const read = fetchBatchedRead(aggregateReadUrl('deals', {}), undefined)
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(batchesSent(spy.mock.calls)).toHaveLength(0)
    // The host never commits: the batch goes once the cap has passed.
    await read
    expect(batchesSent(spy.mock.calls)).toHaveLength(1)
  })

  test('a read with nothing mounting goes out on the next turn', async () => {
    spy = stubFetch(() => Promise.resolve(new Response('unused')))
    spy.mockImplementation(answeringBatch as unknown as typeof fetch)
    const read = fetchBatchedRead(aggregateReadUrl('deals', { aggregate: 'value:avg' }), undefined)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(batchesSent(spy.mock.calls)).toHaveLength(1)
    await read
  })

  test('a read the batch endpoint does not answer goes out as its GET', async () => {
    spy = stubFetch(() => Promise.resolve(new Response('[]', { status: 200 })))
    await fetchBatchedRead('/api/tables/deals/export', undefined)
    expect(spy.mock.calls[0]?.[0]).toBe('/api/tables/deals/export')
  })

  test('a batch refused for the read budget answers each of its reads with that refusal, at once', async () => {
    const refusal = JSON.stringify({ success: false, message: 'Too many requests' })
    spy = stubFetch(() => Promise.resolve(new Response('unused')))
    spy.mockImplementation(
      batchAnswering(() =>
        Promise.resolve(new Response(refusal, { status: 429, headers: { 'retry-after': '30' } }))
      )
    )
    // A wait of the named 30 s would outlast the test's own timeout: answered at once.
    const answers = await twoFigures()
    for (const answer of answers) {
      expect(answer.status).toBe(429)
      expect(answer.headers.get('retry-after')).toBe('30')
      expect(await answer.text()).toBe(refusal)
    }
    // Never sent again, and never split into single reads spending the same budget.
    expect(spy.mock.calls.map(([url]) => url)).toEqual(['/api/reads'])
  })

  test('a batch failing with a 5xx answers each of its reads with that fault, never as single reads', async () => {
    spy = stubFetch(() => Promise.resolve(new Response('unused')))
    spy.mockImplementation(
      batchAnswering(() => Promise.resolve(new Response('{}', { status: 503 })))
    )
    const answers = await twoFigures()
    expect(answers.map((answer) => answer.status)).toEqual([503, 503])
    expect(spy.mock.calls.map(([url]) => url)).toEqual(['/api/reads'])
  })

  test('a batch lost to a network error fails each of its reads, never as single reads', async () => {
    spy = stubFetch(() => Promise.resolve(new Response('unused')))
    spy.mockImplementation(batchAnswering(() => Promise.reject(new TypeError('Failed to fetch'))))
    const settled = await Promise.allSettled([
      fetchBatchedRead(aggregateReadUrl('deals', {}), undefined),
      fetchBatchedRead(aggregateReadUrl('deals', { aggregate: 'value:max' }), undefined),
    ])
    expect(settled.map((read) => read.status)).toEqual(['rejected', 'rejected'])
    expect(spy.mock.calls.map(([url]) => url)).toEqual(['/api/reads'])
  })

  for (const status of [400, 403, 404, 415]) {
    test(`a batch door refused with ${String(status)} sends the same reads one by one`, async () => {
      spy = stubFetch(() => Promise.resolve(new Response('unused')))
      spy.mockImplementation(batchAnswering(() => Promise.resolve(new Response('{}', { status }))))
      const [first, second] = await twoFigures()
      expect(await first.json()).toEqual({ single: `${ORIGIN}/api/tables/deals/aggregate` })
      expect(await second.json()).toEqual({
        single: `${ORIGIN}/api/tables/deals/aggregate?aggregate=value%3Amax`,
      })
    })
  }

  test('a batch is aborted in the browser once every read it carries is given up', async () => {
    const { sent, held } = holdingBatches()
    spy = stubFetch(() => Promise.resolve(new Response('unused')))
    spy.mockImplementation(held)
    const [north, chart] = [new AbortController(), new AbortController()]
    const count = fetchBatchedRead(aggregateReadUrl('deals', {}), north.signal)
    const groups = fetchBatchedRead(aggregateReadUrl('deals', { groupBy: 'stage' }), chart.signal)
    await nextTurn()
    expect(sent).toHaveLength(1)
    north.abort()
    await expect(count).rejects.toBeDefined()
    // One reader left: the batch goes on for the other.
    expect(sent[0]?.aborted).toBe(false)
    chart.abort()
    await expect(groups).rejects.toBeDefined()
    expect(sent[0]?.aborted).toBe(true)
  })

  test('a read shared by two readers goes on until the second leaves', async () => {
    const { sent, held } = holdingBatches()
    spy = stubFetch(() => Promise.resolve(new Response('unused')))
    spy.mockImplementation(held)
    const [kpi, badge] = [new AbortController(), new AbortController()]
    const address = aggregateReadUrl('deals', { aggregate: 'count' })
    const first = fetchBatchedRead(address, kpi.signal)
    const second = fetchBatchedRead(address, badge.signal)
    await nextTurn()
    expect(batchesSent(spy.mock.calls).flat()).toHaveLength(1)
    kpi.abort()
    await expect(first).rejects.toBeDefined()
    expect(sent[0]?.aborted).toBe(false)
    badge.abort()
    await expect(second).rejects.toBeDefined()
    expect(sent[0]?.aborted).toBe(true)
  })

  test('a read given up before its batch went out is not sent, and a later one asks afresh', async () => {
    spy = stubFetch(() => Promise.resolve(new Response('unused')))
    spy.mockImplementation(answeringBatch as unknown as typeof fetch)
    const replaced = new AbortController()
    const address = aggregateReadUrl('deals', { aggregate: 'value:min' })
    const given = fetchBatchedRead(address, replaced.signal)
    replaced.abort()
    await expect(given).rejects.toBeDefined()
    await nextTurn()
    expect(batchesSent(spy.mock.calls)).toHaveLength(0)
    const again = await fetchBatchedRead(address, new AbortController().signal)
    expect(again.status).toBe(200)
    expect(batchesSent(spy.mock.calls)).toHaveLength(1)
  })

  test('a reader already gone is answered with its own abort and sends nothing', async () => {
    spy = stubFetch(() => Promise.resolve(new Response('unused')))
    const gone = new AbortController()
    gone.abort()
    await expect(fetchBatchedRead(aggregateReadUrl('deals', {}), gone.signal)).rejects.toBe(
      gone.signal.reason
    )
    await nextTurn()
    expect(spy).not.toHaveBeenCalled()
  })

  describe('after load, the reads the page left out', () => {
    const GRID = '/api/tables/deals/records'
    const CHART = '/api/tables/deals/aggregate?groupBy=stage'
    /** A page whose data block carries `carried`, its grid and chart hosts naming their reads. */
    const pageWith = (carried: Record<string, unknown>) => {
      block = { textContent: JSON.stringify({ answers: carried }) }
      const grid = { keys: GRID, ready: false }
      const chart = { keys: CHART, ready: false }
      hosts = [grid, chart]
      return { grid, chart }
    }

    test('go in one batch, which waits for the island that starts its read later', async () => {
      spy = stubFetch(() => Promise.resolve(new Response('unused')))
      spy.mockImplementation(answeringBatch as unknown as typeof fetch)
      const { grid, chart } = pageWith({})
      const rows = fetchBatchedRead(GRID, undefined)
      grid.ready = true
      // On a slow device the chart starts its read a few hundred milliseconds later.
      await wait(200)
      expect(batchesSent(spy.mock.calls)).toHaveLength(0)
      const figure = fetchBatchedRead(CHART, undefined)
      chart.ready = true
      await Promise.all([rows, figure])
      expect(batchesSent(spy.mock.calls)).toEqual([
        [
          expect.objectContaining({ path: '/api/tables/deals/records' }),
          expect.objectContaining({ path: '/api/tables/deals/aggregate' }),
        ],
      ])
    })

    test('an island that commits without asking holds the batch no longer', async () => {
      spy = stubFetch(() => Promise.resolve(new Response('unused')))
      spy.mockImplementation(answeringBatch as unknown as typeof fetch)
      const { grid, chart } = pageWith({})
      const started = Date.now()
      const rows = fetchBatchedRead(GRID, undefined)
      grid.ready = true
      await wait(50)
      chart.ready = true
      await rows
      // Ended by the commit, not by the one-second window.
      expect(Date.now() - started).toBeLessThan(1000)
      expect(batchesSent(spy.mock.calls)).toHaveLength(1)
    })

    test('an island that never asks holds the batch at most a second, and one that asks later goes alone', async () => {
      spy = stubFetch(() => Promise.resolve(new Response('unused')))
      spy.mockImplementation(answeringBatch as unknown as typeof fetch)
      const { grid } = pageWith({})
      const started = Date.now()
      const rows = fetchBatchedRead(GRID, undefined)
      grid.ready = true
      await rows
      expect(Date.now() - started).toBeGreaterThanOrEqual(900)
      expect(Date.now() - started).toBeLessThan(2000)
      const late = fetchBatchedRead(CHART, undefined)
      // Past the window it goes on the next turn, alone.
      await nextTurn()
      expect(batchesSent(spy.mock.calls)).toHaveLength(2)
      await late
    })

    test('a planned read the page carried as a refusal is owed by nobody', async () => {
      spy = stubFetch(() => Promise.resolve(new Response('unused')))
      spy.mockImplementation(answeringBatch as unknown as typeof fetch)
      // The chart's read is carried, refused: its island answers from the block, sending nothing.
      const { grid } = pageWith({ [CHART]: { status: 403, body: {} } })
      const rows = fetchBatchedRead(GRID, undefined)
      grid.ready = true
      await nextTurn()
      expect(batchesSent(spy.mock.calls)).toHaveLength(1)
      await rows
    })

    test('once the page sent a write, its block owes nothing: a read goes on the next turn', async () => {
      spy = stubFetch(() => Promise.resolve(new Response('unused')))
      spy.mockImplementation(answeringBatch as unknown as typeof fetch)
      pageWith({})
      // The block is read, then the page sends a write: the block seeds nothing any more.
      expect(seededAnswer(GRID)).toBeUndefined()
      rememberOwnMutation('mutation-of-this-test')
      try {
        // A re-read of the grid while the chart, still mounting, has asked nothing.
        const read = fetchBatchedRead(`${GRID}?page=2`, undefined)
        await nextTurn()
        expect(batchesSent(spy.mock.calls)).toHaveLength(1)
        await read
      } finally {
        ownWrites.delete('mutation-of-this-test')
      }
    })

    test('nothing is waited for when the page carried every planned read', async () => {
      spy = stubFetch(() => Promise.resolve(new Response('unused')))
      spy.mockImplementation(answeringBatch as unknown as typeof fetch)
      pageWith({ [GRID]: { status: 200, body: {} }, [CHART]: { status: 200, body: {} } })
      // An interaction read of the grid, its first read started from the block.
      const read = fetchBatchedRead(`${GRID}?page=2`, undefined)
      await nextTurn()
      expect(batchesSent(spy.mock.calls)).toHaveLength(1)
      await read
    })
  })
})
