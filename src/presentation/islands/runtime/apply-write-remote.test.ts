/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { QueryObserver, type Query, type QueryClient } from '@tanstack/react-query'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { applyRowEvent, COALESCE_MS } from './apply-write-remote'
import { pageReads } from './page-write-state'
import { createIslandQueryClient } from './query-client'
import type { PlannedReads } from './planned-query'

/** A cached query with what it declares it reads, holding `data`. */
const seed = (client: QueryClient, key: string, meta: PlannedReads, data: unknown): Query => {
  const queryKey: readonly unknown[] = [key]
  const query: Query = client.getQueryCache().build(client, { queryKey, meta })
  client.setQueryData(queryKey, data)
  return query
}

const openJobs: PlannedReads = { reads: ['jobs'], class: 'derived' }

/** Long enough for the reads a burst gathered to be sent, and their refresh to settle. */
const flushed = () => Bun.sleep(COALESCE_MS + 50)

describe('an event handed to the page again', () => {
  test('after the flush that read for it, an element already on the page is not read again', async () => {
    const client = createIslandQueryClient()
    const figure = seed(client, 'open-jobs', openJobs, 4)
    const frame = { type: 'resync', table: 'jobs' }
    applyRowEvent(frame, client)
    // Handed again before its reads are sent, it joins them.
    applyRowEvent(frame, client)
    await flushed()
    expect(figure.state.isInvalidated).toBe(true)
    client.setQueryData(['open-jobs'], 9)
    expect(figure.state.isInvalidated).toBe(false)
    // An island coming alive: the connection hands the same event over again.
    applyRowEvent(frame, client)
    await flushed()
    expect(figure.state.isInvalidated).toBe(false)
  })

  test('an element that arrived after the flush reads, and only it', async () => {
    const client = createIslandQueryClient()
    const figure = seed(client, 'open-jobs', openJobs, 4)
    const frame = { type: 'delete', table: 'jobs', recordId: '2' }
    applyRowEvent(frame, client)
    await flushed()
    client.setQueryData(['open-jobs'], 3)
    // A board mounted late, drawn from the page's answers of before the change.
    const board = seed(client, 'board-total', openJobs, 4)
    const list = seed(
      client,
      'jobs-list',
      { reads: ['jobs'], class: 'rows', rows: { table: 'jobs' } },
      { records: [{ id: '1' }, { id: '2' }], total: 2 }
    )
    applyRowEvent(frame, client)
    await flushed()
    expect(board.state.isInvalidated).toBe(true)
    expect(figure.state.isInvalidated).toBe(false)
    // The list takes the removal in place, with no read.
    expect(client.getQueryData(['jobs-list'])).toEqual({ records: [{ id: '1' }], total: 1 })
    expect(list.state.isInvalidated).toBe(false)
  })

  test('another event with the same content is a change of its own', async () => {
    const client = createIslandQueryClient()
    const figure = seed(client, 'open-jobs', openJobs, 4)
    applyRowEvent({ type: 'resync', table: 'jobs' }, client)
    await flushed()
    client.setQueryData(['open-jobs'], 9)
    applyRowEvent({ type: 'resync', table: 'jobs' }, client)
    await flushed()
    expect(figure.state.isInvalidated).toBe(true)
  })
})

/** A board's records read: plain, but for the columns the server counts (`groupBy`). */
const boardKey = [
  'kanban-records',
  'jobs',
  undefined,
  undefined,
  undefined,
  100,
  { groupBy: 'status', fields: 'status,title', envelope: 'lean' },
]
const jobRows: PlannedReads = { reads: ['jobs'], class: 'rows', rows: { table: 'jobs' } }

/** Someone else's new open job, as the app connection carries it. */
const created = (id: string) => ({
  type: 'change',
  event: 'insert',
  table: 'jobs',
  recordId: id,
  record: { id: Number(id), fields: { title: `Job ${id}`, status: 'open' } },
})

/** The little of a document the write runtime asks: a change marks its record, a write says so. */
const held = globalThis as { document?: unknown }
const withoutDocument = held.document

/** The timers set while the document is there: one taking a mark away asks for it still. */
const realSetTimeout = globalThis.setTimeout
const pending = new Set<ReturnType<typeof setTimeout>>()
const watchTimers = () => {
  globalThis.setTimeout = Object.assign(
    (...args: Parameters<typeof setTimeout>) => {
      const timer = realSetTimeout(...args)
      pending.add(timer)
      return timer
    },
    { __promisify__: realSetTimeout.__promisify__ }
  ) as typeof setTimeout
}

const stubDocument = () => {
  watchTimers()
  held.document ??= {
    hidden: false,
    dispatchEvent: () => true,
    addEventListener: () => undefined,
    querySelector: () => null,
  }
}
/** Put the document back, and let no timer of these tests run without it. */
const restoreDocument = () => {
  globalThis.setTimeout = realSetTimeout
  pending.forEach((timer) => clearTimeout(timer))
  pending.clear()
  held.document = withoutDocument
}

/** A board holding one open job of `total`, its columns counted by the server. */
const board = (client: QueryClient, total = 1) => {
  const query = client.getQueryCache().build(client, { queryKey: boardKey, meta: jobRows })
  client.setQueryData(boardKey, {
    records: [{ id: '1', title: 'Job 1', status: 'open' }],
    total,
    countedGroups: [
      { name: 'open', path: ['open'], count: total },
      { name: 'done', path: ['done'], count: 0 },
    ],
  })
  return query
}

/** A filtered list, which the browser cannot place a new record in, counting what it sends. */
const filtered = (client: QueryClient) => {
  const queryKey = ['list-records', 'jobs', undefined, '[["status","eq","open"]]']
  const sent = { reads: 0 }
  client.setQueryData(queryKey, { records: [{ id: '1' }], total: 1 })
  const observer = new QueryObserver(client, {
    queryKey,
    meta: jobRows,
    staleTime: Infinity,
    queryFn: () => {
      sent.reads += 1
      return { records: [{ id: '1' }], total: 1 }
    },
  })
  return { sent, stop: observer.subscribe(() => undefined) }
}

describe('a list whose records the server also counts by group', () => {
  beforeAll(stubDocument)
  afterAll(restoreDocument)

  test('takes a new record without a read, its group counting it, even when handed it again', async () => {
    const client = createIslandQueryClient()
    const query = board(client)
    const frame = created('2')
    applyRowEvent(frame, client)
    applyRowEvent(frame, client)
    await flushed()
    expect(query.state.isInvalidated).toBe(false)
    expect(client.getQueryData(boardKey)).toMatchObject({
      total: 2,
      countedGroups: [{ count: 2 }, { count: 0 }],
    })
  })

  test('counts a removed record out of its group, with no read', async () => {
    const client = createIslandQueryClient()
    const query = board(client)
    applyRowEvent({ type: 'delete', table: 'jobs', recordId: '1' }, client)
    await flushed()
    expect(query.state.isInvalidated).toBe(false)
    expect(client.getQueryData(boardKey)).toMatchObject({
      records: [],
      total: 0,
      countedGroups: [{ count: 0 }, { count: 0 }],
    })
  })

  test('reads itself again when a record enters a group it does not count', async () => {
    const client = createIslandQueryClient()
    const query = board(client)
    applyRowEvent({ ...created('3'), record: { id: 3, fields: { status: 'held' } } }, client)
    await flushed()
    expect(query.state.isInvalidated).toBe(true)
  })

  test('holding one page, counts a new record once, even when handed it again', async () => {
    const client = createIslandQueryClient()
    const query = board(client, 40)
    const frame = created('2')
    applyRowEvent(frame, client)
    applyRowEvent(frame, client)
    await flushed()
    applyRowEvent(frame, client)
    expect(query.state.isInvalidated).toBe(false)
    expect(client.getQueryData(boardKey)).toMatchObject({
      total: 41,
      countedGroups: [{ count: 41 }, { count: 0 }],
    })
  })

  test('holding one page, reads itself again for a removed record it does not hold', async () => {
    const client = createIslandQueryClient()
    const query = board(client, 40)
    applyRowEvent({ type: 'delete', table: 'jobs', recordId: '7' }, client)
    await flushed()
    expect(query.state.isInvalidated).toBe(true)
  })
})

describe('a list that reads itself again after a burst', () => {
  beforeAll(stubDocument)
  afterAll(restoreDocument)

  test('is read once for a new record, the burst reading its table beside it', async () => {
    const client = createIslandQueryClient()
    const { sent, stop } = filtered(client)
    applyRowEvent(created('2'), client)
    await flushed()
    stop()
    expect(sent.reads).toBe(1)
  })

  test('is read once when the burst also reads every element of its table', async () => {
    const client = createIslandQueryClient()
    const { sent, stop } = filtered(client)
    applyRowEvent(created('2'), client)
    applyRowEvent({ type: 'resync', table: 'jobs' }, client)
    await flushed()
    stop()
    expect(sent.reads).toBe(1)
  })
})

describe('a page whose connection comes back while it is hidden', () => {
  const join = Symbol.for('sovrium-join')
  const scope = globalThis as unknown as Record<symbol, unknown>
  const batched = pageReads.batched
  const page = Object.assign(new EventTarget(), { hidden: true, querySelector: () => null })
  beforeAll(() => {
    watchTimers()
    held.document = page
    pageReads.batched = () => Promise.resolve(new Response('{}'))
  })
  afterAll(() => {
    pageReads.batched = batched
    restoreDocument()
  })

  test('reads once when shown, however many drops, its lists joining the batch for that turn only', async () => {
    const client = createIslandQueryClient()
    const joined: unknown[] = []
    const queryKey = ['list-records', 'jobs']
    client.setQueryData(queryKey, { records: [], total: 0 })
    const observer = new QueryObserver(client, {
      queryKey,
      meta: jobRows,
      staleTime: Infinity,
      queryFn: () => {
        joined.push(scope[join])
        return { records: [], total: 0 }
      },
    })
    const stop = observer.subscribe(() => undefined)
    applyRowEvent({ type: 'reconnect' }, client)
    applyRowEvent({ type: 'reconnect' }, client)
    expect(joined).toEqual([])
    page.hidden = false
    page.dispatchEvent(new Event('visibilitychange'))
    await Bun.sleep(10)
    stop()
    expect(joined).toEqual([pageReads.batched])
    expect(Object.getOwnPropertySymbols(globalThis)).not.toContain(join)
  })
})

describe('a page of lists alone whose connection comes back', () => {
  const join = Symbol.for('sovrium-join')
  const scope = globalThis as unknown as Record<symbol, unknown>
  // Unset until the batched read's module is first loaded in this process (by this test when
  // it runs alone): the reconnect loads it, then joins it.
  beforeAll(stubDocument)
  afterAll(restoreDocument)

  test('reads its lists in the batched read, loading it when no figure did', async () => {
    const client = createIslandQueryClient()
    const joined: unknown[] = []
    const queryKey = ['list-records', 'notices']
    client.setQueryData(queryKey, { records: [], total: 0 })
    const observer = new QueryObserver(client, {
      queryKey,
      meta: { reads: ['notices'], class: 'rows', rows: { table: 'notices' } },
      staleTime: Infinity,
      queryFn: () => {
        joined.push(scope[join])
        return { records: [], total: 0 }
      },
    })
    const stop = observer.subscribe(() => undefined)
    applyRowEvent({ type: 'reconnect' }, client)
    await Bun.sleep(50)
    stop()
    expect(typeof pageReads.batched).toBe('function')
    expect(joined).toEqual([pageReads.batched])
    expect(Object.getOwnPropertySymbols(globalThis)).not.toContain(join)
  })
})

/** A sheet's read of one job, counting what it sends. */
const sheet = (client: QueryClient, id: string) => {
  const queryKey = ['record-drawer', 'table-record', 'jobs', id]
  const sent = { reads: 0 }
  client.setQueryData(queryKey, { record: { id, title: `Job ${id}` }, notFound: false })
  const observer = new QueryObserver(client, {
    queryKey,
    meta: { reads: ['jobs'], class: 'rows', rows: { table: 'jobs', shape: 'record' } },
    staleTime: Infinity,
    queryFn: () => {
      sent.reads += 1
      return { record: {}, notFound: true }
    },
  })
  return { sent, stop: observer.subscribe(() => undefined) }
}

describe('a sheet open on a record someone else removes', () => {
  beforeAll(stubDocument)
  afterAll(restoreDocument)

  test('reads the record again, once, to learn it is gone', async () => {
    const client = createIslandQueryClient()
    const open = sheet(client, '1')
    applyRowEvent({ type: 'delete', table: 'jobs', recordId: '1' }, client)
    await flushed()
    open.stop()
    expect(open.sent.reads).toBe(1)
  })

  test('reads nothing for a sheet open on another record', async () => {
    const client = createIslandQueryClient()
    const open = sheet(client, '2')
    applyRowEvent({ type: 'delete', table: 'jobs', recordId: '1' }, client)
    await flushed()
    open.stop()
    expect(open.sent.reads).toBe(0)
  })
})
