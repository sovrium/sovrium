/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { beginWrite, deleteNotice, undoDelete } from './apply-write'
import {
  PENDING_WINDOW_MS,
  applyWrite,
  concerns,
  markUnanswered,
  noteChangeEvent,
  openPendingWindow,
  refreshDerivedReads,
} from './apply-write-refresh'
import { asksBy, movedFields, rowsOf } from './apply-write-rows'
import { parseReceipt } from './apply-write-words'
import { derivedReads, isOwnMutation, pageReads } from './page-write-state'
import { createIslandQueryClient } from './query-client'
import { sendMutationId } from './write-sent'
import type { PlannedReads } from './planned-query'
import type { Query, QueryClient } from '@tanstack/react-query'

/** A cached query with what it declares it reads, holding `data`. */
const seed = (client: QueryClient, key: string, meta: PlannedReads, data: unknown) => {
  const queryKey: readonly unknown[] = [key]
  const query: Query = client.getQueryCache().build(client, { queryKey, meta })
  client.setQueryData(queryKey, data)
  return query
}

const ordersRows = (table = 'orders'): PlannedReads => ({
  reads: [table],
  class: 'rows',
  rows: { table },
})

const records = (...rows: Readonly<Record<string, unknown>>[]) => ({
  records: rows,
  total: rows.length,
})

const deskWith = (client: QueryClient) => ({
  grid: seed(
    client,
    'grid',
    ordersRows(),
    records({ id: 1, amount: 900 }, { id: 2, amount: 1400 }, { id: 3, amount: 650 })
  ),
  list: seed(client, 'list', ordersRows(), {
    pages: [records({ id: 1, amount: 900 }, { id: 2, amount: 1400 })],
    pageParams: [0],
  }),
  notes: seed(client, 'notes', ordersRows('notes'), records({ id: 9, body: 'x' })),
})

const amounts = (client: QueryClient, key: string) =>
  rowsOf(client.getQueryData([key]), 'records').map((row) => row['amount'])

describe('the patch', () => {
  test('an edit patches every cached row list holding the record, and no other', () => {
    const client = createIslandQueryClient()
    deskWith(client)
    beginWrite({ table: 'orders', kind: 'update', ids: ['2'], values: { amount: 2000 } }, client)
    expect(amounts(client, 'grid')).toEqual([900, 2000, 650])
    expect(amounts(client, 'list')).toEqual([900, 2000])
    expect(rowsOf(client.getQueryData(['notes']), 'records')).toEqual([{ id: 9, body: 'x' }])
  })

  test('a delete removes the record from each list; a create shows only in its opener', () => {
    const client = createIslandQueryClient()
    deskWith(client)
    beginWrite({ table: 'orders', kind: 'delete', ids: ['1'] }, client)
    expect(amounts(client, 'grid')).toEqual([1400, 650])
    expect(amounts(client, 'list')).toEqual([1400])
    const create = beginWrite(
      { table: 'orders', kind: 'create', values: { amount: 5 }, opener: ['grid'] },
      client
    )
    expect(amounts(client, 'grid')).toEqual([1400, 650, 5])
    expect(amounts(client, 'list')).toEqual([1400])
    expect(create.pendingId).toStartWith('pending-')
  })

  test('a picker choice takes the renamed label', () => {
    const client = createIslandQueryClient()
    seed(
      client,
      'picker',
      {
        reads: ['customers'],
        class: 'rows',
        rows: { table: 'customers', shape: 'candidates', label: 'name' },
      },
      { pages: [{ candidates: [{ value: '101', label: 'Atelier Morel' }] }], pageParams: [1] }
    )
    beginWrite(
      { table: 'customers', kind: 'update', ids: ['101'], values: { name: 'Morel & Fils' } },
      client
    )
    expect(rowsOf(client.getQueryData(['picker']), 'candidates')).toEqual([
      { value: '101', label: 'Morel & Fils' },
    ])
  })
})

describe('the snapshot', () => {
  test('a refusal puts the value back everywhere; a delete comes back at its place', async () => {
    const client = createIslandQueryClient()
    deskWith(client)
    const edit = beginWrite(
      { table: 'orders', kind: 'update', ids: ['2'], values: { amount: 14_000 }, quiet: true },
      client
    )
    expect(await edit.settle({ status: 422 })).toBe(false)
    expect(amounts(client, 'grid')).toEqual([900, 1400, 650])
    const remove = beginWrite({ table: 'orders', kind: 'delete', ids: ['2'], quiet: true }, client)
    await remove.settle({ status: undefined })
    expect(amounts(client, 'grid')).toEqual([900, 1400, 650])
    expect(amounts(client, 'list')).toEqual([900, 1400])
  })

  test('two writes in flight on one record: the second refusal restores the saved value, never the first write over it', async () => {
    const client = createIslandQueryClient()
    deskWith(client)
    const first = beginWrite(
      { table: 'orders', kind: 'update', ids: ['3'], values: { amount: 700 } },
      client
    )
    const second = beginWrite(
      { table: 'orders', kind: 'update', ids: ['3'], values: { amount: 800 }, quiet: true },
      client
    )
    await first.settle({ status: 200, body: { id: 3, fields: { amount: 700 } } })
    expect(amounts(client, 'grid')).toEqual([900, 1400, 800])
    await second.settle({ status: 400 })
    expect(amounts(client, 'grid')).toEqual([900, 1400, 700])
  })
})

describe('the refresh', () => {
  test('derived figures read only the tables they declare; an unknown read set is always concerned', () => {
    const client = createIslandQueryClient()
    const total = seed(client, 'total', { reads: ['deals'], class: 'derived' }, 7000)
    const notes = seed(client, 'count', { reads: ['notes'], class: 'derived' }, 1)
    const board = seed(client, 'board', { reads: 'answer', class: 'derived' }, { reads: ['deals'] })
    const weather = seed(
      client,
      'weather',
      { reads: 'answer', class: 'derived' },
      { kind: 'envelope' }
    )
    const write = { receipt: { tables: [{ table: 'deals', ids: ['1'] }] } }
    expect([total, notes, board, weather].map((query) => concerns(query, write))).toEqual([
      true,
      false,
      true,
      true,
    ])
  })

  test('a list already patched is not read again; a receipt without ids reads every list of the table', async () => {
    const client = createIslandQueryClient()
    const { grid, notes } = deskWith(client)
    const patched = {
      receipt: { tables: [{ table: 'orders', ids: ['2'] }] },
      patched: { table: 'orders', ids: ['2'] },
    }
    expect(concerns(grid, patched)).toBe(false)
    await applyWrite({ receipt: { tables: [{ table: 'orders' }] } }, client)
    expect(grid.state.isInvalidated).toBe(true)
    expect(notes.state.isInvalidated).toBe(false)
  })

  test('a page read ahead and not shown yet is dropped, so its turn never draws rows from before the write', async () => {
    const client = createIslandQueryClient()
    const { grid } = deskWith(client)
    seed(client, 'grid-page-2', { ...ordersRows(), ahead: true }, records({ id: 4, amount: 80 }))
    seed(client, 'notes-page-2', { ...ordersRows('notes'), ahead: true }, records({ id: 8 }))
    await applyWrite({ receipt: { tables: [{ table: 'orders' }] } }, client)
    expect(client.getQueryData(['grid-page-2'])).toBeUndefined()
    // A page the write does not concern stays, and so does the page on screen.
    expect(client.getQueryData(['notes-page-2'])).toBeDefined()
    expect(grid.state.isInvalidated).toBe(true)
  })

  test('a comment write reads again the figures of its thread alone, and no figure of a table', async () => {
    const asked: string[] = []
    const read = (address: string) => {
      asked.push(address)
      return Promise.resolve(new Response('{"count":4}', { status: 200 }))
    }
    const figure = (address: string, extra: object) => {
      const entry = {
        reads: [],
        ...extra,
        refresh: async (at: typeof read) => void (await at(address)),
      }
      derivedReads.add(entry)
      return () => derivedReads.delete(entry)
    }
    const forget = [
      figure('/orders/1/count', { thread: { table: 'Orders', recordId: '1' } }),
      figure('/orders/1/count-again', { thread: { table: 'orders', recordId: '1' } }),
      figure('/orders/2/count', { thread: { table: 'orders', recordId: '2' } }),
      figure('/deals/total', { reads: ['deals'] }),
    ]
    await Promise.all(
      refreshDerivedReads(
        { receipt: { tables: [] }, thread: { table: 'orders', recordId: '1' } },
        read
      )
    )
    forget.forEach((release) => release())
    expect(asked.toSorted()).toEqual(['/orders/1/count', '/orders/1/count-again'])
  })

  test('a figure read outside the cache is read again when the write concerns it, each address once', async () => {
    const asked: string[] = []
    const heard: string[] = []
    const read = (address: string) => {
      asked.push(address)
      return Promise.resolve(new Response('{"total":3}', { status: 200 }))
    }
    const badge = (name: string, reads: readonly string[] | undefined, address: string) => {
      const figure = {
        reads,
        refresh: async (fetchIt: (at: string) => Promise<Response>) => {
          heard.push(`${name}:${await (await fetchIt(address)).text()}`)
        },
      }
      derivedReads.add(figure)
      return () => derivedReads.delete(figure)
    }
    const forget = [
      badge('deals', ['deals'], '/api/tables/deals/records'),
      badge('deals-again', ['Deals'], '/api/tables/deals/records'),
      badge('notes', ['notes'], '/api/tables/notes/records'),
      badge('envelope', undefined, '/api/admin/attention'),
    ]
    await Promise.all(
      refreshDerivedReads({ receipt: { tables: [{ table: 'deals', ids: ['4'] }] } }, read)
    )
    forget.forEach((release) => release())
    expect(asked).toEqual(['/api/tables/deals/records', '/api/admin/attention'])
    expect(heard.toSorted()).toEqual([
      'deals-again:{"total":3}',
      'deals:{"total":3}',
      'envelope:{"total":3}',
    ])
  })

  test('the reads in flight before a write are forgotten before anything is read again', async () => {
    const client = createIslandQueryClient()
    const previous = pageReads.forget
    let forgotten = 0
    pageReads.forget = () => {
      forgotten += 1
    }
    await applyWrite({ receipt: { tables: [{ table: 'orders' }] } }, client)
    pageReads.forget = previous
    expect(forgotten).toBe(1)
  })

  test('a receipt header is read; anything else reads as none', () => {
    expect(
      parseReceipt('{"tables":[{"table":"orders","generation":3,"ids":["4"]}],"pending":true}')
    ).toEqual({
      tables: [{ table: 'orders', ids: ['4'] }],
      pending: true,
    })
    expect(parseReceipt('nope')).toBeUndefined()
    expect(parseReceipt(null)).toBeUndefined()
  })

  test('the records a write took from the writer leave every list at once, with no read', async () => {
    const client = createIslandQueryClient()
    const { grid, list } = deskWith(client)
    const receipt = parseReceipt('{"tables":[{"table":"orders","ids":["2"],"gone":["2"]}]}')
    expect(receipt?.tables).toEqual([{ table: 'orders', ids: ['2'], gone: ['2'] }])
    await applyWrite(
      { receipt: receipt!, patched: { table: 'orders', ids: ['2'] }, moved: ['amount'] },
      client
    )
    expect(amounts(client, 'grid')).toEqual([900, 650])
    expect(amounts(client, 'list')).toEqual([900])
    expect(grid.state.isInvalidated).toBe(false)
    expect(list.state.isInvalidated).toBe(false)
  })
})

describe('a run that answers before it ends', () => {
  test('its changes are applied for 30 seconds; with none, every concerned element is read once', async () => {
    const client = createIslandQueryClient()
    const { grid } = deskWith(client)
    const waits: { run: () => void; ms: number }[] = []
    openPendingWindow(
      'heard-run',
      { tables: [{ table: 'orders' }], pending: true },
      client,
      (run, ms) => waits.push({ run, ms })
    )
    expect(waits.map(({ ms }) => ms)).toEqual([PENDING_WINDOW_MS])
    waits[0]?.run()
    await Promise.resolve()
    expect(grid.state.isInvalidated).toBe(true)
  })

  test("the page's own echo outside a window changes nothing", async () => {
    const client = createIslandQueryClient()
    const { grid } = deskWith(client)
    const write = beginWrite(
      { table: 'orders', kind: 'update', ids: ['1'], values: { amount: 1 } },
      client
    )
    await noteChangeEvent(write.mutationId, 'orders', client)
    expect(grid.state.isInvalidated).toBe(false)
  })
})

describe('the answer and its own echo, in either order', () => {
  test("a page action's echo arriving before its answer is kept, then applied by its run's window", async () => {
    const client = createIslandQueryClient()
    const { grid } = deskWith(client)
    const mutationId = sendMutationId()
    await noteChangeEvent(mutationId, 'orders', client)
    expect(grid.state.isInvalidated).toBe(false)
    const waits: number[] = []
    openPendingWindow(
      mutationId,
      { tables: [{ table: 'orders' }], pending: true },
      client,
      (_run, ms) => waits.push(ms)
    )
    await Promise.resolve()
    expect(grid.state.isInvalidated).toBe(true)
    expect(waits[0]).toBeLessThanOrEqual(PENDING_WINDOW_MS)
  })

  test('a mutation id is the page own from the moment the write is sent, before any answer', () => {
    const client = createIslandQueryClient()
    deskWith(client)
    const write = beginWrite(
      { table: 'orders', kind: 'update', ids: ['1'], values: { amount: 1 } },
      client
    )
    expect(isOwnMutation(write.mutationId)).toBe(true)
  })

  test("a pending run's window is counted from when the write was sent, not from its answer", () => {
    const client = createIslandQueryClient()
    deskWith(client)
    const waits: number[] = []
    markUnanswered('sent-ten-seconds-ago', Date.now() - 10_000)
    openPendingWindow(
      'sent-ten-seconds-ago',
      { tables: [{ table: 'orders' }], pending: true },
      client,
      (_run, ms) => waits.push(ms)
    )
    expect(waits).toHaveLength(1)
    expect(waits[0]).toBeLessThanOrEqual(PENDING_WINDOW_MS - 10_000)
    expect(waits[0]).toBeGreaterThan(PENDING_WINDOW_MS - 11_000)
  })

  test('its own echo with no answer proves the write: nothing is put back, the lists read again', async () => {
    const client = createIslandQueryClient()
    const { grid } = deskWith(client)
    const edit = beginWrite(
      { table: 'orders', kind: 'update', ids: ['2'], values: { amount: 2000 }, quiet: true },
      client
    )
    await noteChangeEvent(edit.mutationId, 'orders', client)
    expect(await edit.settle({ status: undefined })).toBe(true)
    expect(amounts(client, 'grid')).toEqual([900, 2000, 650])
    expect(grid.state.isInvalidated).toBe(true)
    const remove = beginWrite({ table: 'orders', kind: 'delete', ids: ['1'], quiet: true }, client)
    await noteChangeEvent(remove.mutationId, 'orders', client)
    expect(await remove.settle({ status: undefined })).toBe(true)
    expect(amounts(client, 'list')).toEqual([2000])
  })

  test('no answer and no echo: the write is refused, and everything is put back', async () => {
    const client = createIslandQueryClient()
    deskWith(client)
    const edit = beginWrite(
      { table: 'orders', kind: 'update', ids: ['2'], values: { amount: 2000 }, quiet: true },
      client
    )
    expect(await edit.settle({ status: undefined })).toBe(false)
    expect(amounts(client, 'grid')).toEqual([900, 1400, 650])
  })

  test('an echo before a finished write is answered is never applied as a remote write', async () => {
    const client = createIslandQueryClient()
    const { notes } = deskWith(client)
    const write = beginWrite(
      { table: 'orders', kind: 'update', ids: ['1'], values: { amount: 1 } },
      client
    )
    await noteChangeEvent(write.mutationId, 'notes', client)
    expect(notes.state.isInvalidated).toBe(false)
    await write.settle({ status: 200, receipt: '{"tables":[{"table":"orders","ids":["1"]}]}' })
    await noteChangeEvent(write.mutationId, 'notes', client)
    expect(notes.state.isInvalidated).toBe(false)
  })

  test("a run's change that arrives before its pending answer is applied once the answer says so", async () => {
    const client = createIslandQueryClient()
    const { notes } = deskWith(client)
    const write = beginWrite(
      { table: 'orders', kind: 'update', ids: ['1'], values: { amount: 1 } },
      client
    )
    await noteChangeEvent(write.mutationId, 'notes', client)
    expect(notes.state.isInvalidated).toBe(false)
    await write.settle({
      status: 202,
      receipt: '{"tables":[{"table":"orders","ids":["1"]}],"pending":true}',
    })
    await Promise.resolve()
    expect(notes.state.isInvalidated).toBe(true)
  })
})

describe('the delete notice', () => {
  test('an erasure never offers Undo; a restorable delete does, one for a whole selection', () => {
    expect(deleteNotice({ erasure: true }, ['1'])).toEqual({ words: 'Deleted.', undo: false })
    expect(deleteNotice({}, ['1'])).toEqual({ words: 'Deleted.', undo: true })
    expect(deleteNotice({}, ['1', '2'])).toEqual({ words: '2 records deleted.', undo: true })
  })
})

describe('undo', () => {
  test('Undo restores through the restore route of the very record deleted, its names escaped', async () => {
    const saved = globalThis.fetch
    const asked: string[] = []
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      asked.push(String(input))
      return new Response('{}', { status: 200 })
    }) as unknown as typeof fetch
    try {
      await undoDelete('orders', ['../../admin'], createIslandQueryClient())
      await undoDelete('orders', ['1', '2'], createIslandQueryClient())
    } finally {
      globalThis.fetch = saved
    }
    expect(asked).toEqual([
      '/api/tables/orders/records/..%2F..%2Fadmin/restore',
      '/api/tables/orders/records/batch/restore',
    ])
  })
})

describe('the answer of a write of several records', () => {
  test('a bulk change keeps the values it sent: its answer names no record, so no value is taken from it', async () => {
    const client = createIslandQueryClient()
    deskWith(client)
    const write = beginWrite(
      { table: 'orders', kind: 'update', ids: ['1', '2'], values: { amount: 5 } },
      client
    )
    await write.settle({ status: 200, body: { success: true, updated: 2 } })
    expect(amounts(client, 'grid')).toEqual([5, 5, 650])
  })

  test('an answer that is the record written still speaks for it: a value it leaves out is not shown', async () => {
    const client = createIslandQueryClient()
    deskWith(client)
    const write = beginWrite(
      { table: 'orders', kind: 'update', ids: ['2'], values: { amount: 2000 } },
      client
    )
    await write.settle({ status: 200, body: { id: 2, fields: {} } })
    expect(amounts(client, 'grid')).toEqual([900, undefined, 650])
  })
})

describe('an edit the server answered with the record it saved', () => {
  test('lays the saved record whole, so a computed field shows from the answer', async () => {
    const client = createIslandQueryClient()
    deskWith(client)
    const write = beginWrite(
      { table: 'orders', kind: 'update', ids: ['2'], values: { amount: 30 } },
      client
    )
    await write.settle({ status: 200, body: { id: 2, fields: { amount: 30, total: 36 } } })
    expect(rowsOf(client.getQueryData(['grid']), 'records')[1]).toEqual({
      id: 2,
      amount: 30,
      total: 36,
    })
  })

  test('the fields it moved are the ones whose saved value differs from what the page held', () => {
    expect(
      movedFields(
        { id: 1, status: 'Quoted', due: '2026-11-10' },
        { id: 1, status: 'Confirmed', due: '2026-11-10', total: 3 }
      )
    ).toEqual(['status', 'total'])
    expect(movedFields(undefined, { id: 1 })).toEqual(['id'])
  })

  test('a list is asked again when its question names a moved field, or cannot be read', () => {
    const client = createIslandQueryClient()
    const question = (key: readonly unknown[], meta: PlannedReads) => {
      const query: Query = client.getQueryCache().build(client, { queryKey: key, meta })
      return query
    }
    const filtered = question(
      ['grid', 'orders', '{"and":[{"field":"status"}]}', 'due:asc'],
      ordersRows()
    )
    expect(asksBy(filtered, ['status'])).toBe(true)
    expect(asksBy(filtered, ['due'])).toBe(true)
    expect(asksBy(filtered, ['amount', 'stat'])).toBe(false)
    expect(asksBy(filtered, [])).toBe(false)
    expect(asksBy(question(['list', 'orders', { q: 'oak' }], ordersRows()), ['amount'])).toBe(true)
    const viewed = question(['grid', 'orders', 'open'], {
      reads: ['orders'],
      class: 'rows',
      rows: { table: 'orders', opaque: true },
    })
    expect(asksBy(viewed, ['amount'])).toBe(true)
  })

  test('a record drawer holds one record: an edit changes it, a delete leaves it to its reader', () => {
    const client = createIslandQueryClient()
    seed(
      client,
      'drawer',
      { reads: ['orders'], class: 'rows', rows: { table: 'orders', shape: 'record' } },
      { record: { id: 2, title: 'Oak' }, notFound: false }
    )
    beginWrite(
      { table: 'orders', kind: 'update', ids: ['2'], values: { title: 'Oak, 8 seats' } },
      client
    )
    expect(client.getQueryData(['drawer'])).toEqual({
      record: { id: 2, title: 'Oak, 8 seats' },
      notFound: false,
    })
    beginWrite({ table: 'orders', kind: 'delete', ids: ['2'] }, client)
    expect(rowsOf(client.getQueryData(['drawer']), 'record')).toEqual([
      { id: 2, title: 'Oak, 8 seats' },
    ])
  })
})
