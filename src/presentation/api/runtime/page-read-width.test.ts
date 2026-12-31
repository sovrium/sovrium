/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { withReadsInTurn } from '@/presentation/render/page/page-data-reader'
import { resolvePageDataSources } from '@/presentation/render/resolve/data-source-resolver'
import { PageReadEndedError, pageReadWidth, widthUntilAnswered } from './page-read-width'
import type { App } from '@/domain/models/app'
import type { Page } from '@/domain/models/app/pages'
import type { DataSourceDb } from '@/presentation/render/resolve/data-source-contracts'

/** A read the test answers by hand, recording when it started. */
const heldRead = (started: string[], name: string) => {
  const gate: { answer?: () => void } = {}
  const answered = new Promise<string>((resolve) => {
    gate.answer = () => resolve(name)
  })
  return {
    read: () => {
      started.push(name)
      return answered
    },
    answer: () => gate.answer?.(),
  }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('pageReadWidth', () => {
  test('starts at most `width` reads, in the order asked, and the next when one is answered', async () => {
    const started: string[] = []
    const width = pageReadWidth(2)
    const reads = ['a', 'b', 'c', 'd'].map((name) => heldRead(started, name))
    const answers = reads.map((each) => width.take(each.read))
    await settle()
    expect(started).toEqual(['a', 'b'])
    reads[1]?.answer()
    await settle()
    expect(started).toEqual(['a', 'b', 'c'])
    reads.forEach((each) => each.answer())
    expect(await Promise.all(answers)).toEqual(['a', 'b', 'c', 'd'])
  })

  test('a read that rejects or throws frees its place and keeps its failure', async () => {
    const width = pageReadWidth(1)
    const failed = width.take(() => Promise.reject(new Error('source down')))
    const thrown = width.take((): Promise<string> => {
      throw new Error('read threw')
    })
    const next = width.take(() => Promise.resolve('next'))
    const [first, second, third] = await Promise.allSettled([failed, thrown, next])
    expect(first).toMatchObject({ status: 'rejected', reason: new Error('source down') })
    expect(second).toMatchObject({ status: 'rejected', reason: new Error('read threw') })
    expect(third).toEqual({ status: 'fulfilled', value: 'next' })
  })

  test('once the answer is over, a waiting read and a later one start nothing', async () => {
    const started: string[] = []
    const width = pageReadWidth(1)
    const first = heldRead(started, 'first')
    const running = width.take(first.read)
    const waiting = width.take(heldRead(started, 'waiting').read)
    await settle()
    width.end()
    await expect(waiting).rejects.toBeInstanceOf(PageReadEndedError)
    await expect(width.take(heldRead(started, 'later').read)).rejects.toBeInstanceOf(
      PageReadEndedError
    )
    first.answer()
    expect(await running).toBe('first')
    expect(started).toEqual(['first'])
  })

  test('a read its asker gave up while it waited starts nothing and frees its turn', async () => {
    const started: string[] = []
    const width = pageReadWidth(1)
    const first = heldRead(started, 'first')
    const running = width.take(first.read)
    const controller = new AbortController()
    const abandoned = width.take(heldRead(started, 'abandoned').read, controller.signal)
    const next = heldRead(started, 'next')
    const after = width.take(next.read)
    controller.abort()
    first.answer()
    await expect(abandoned).rejects.toBeInstanceOf(PageReadEndedError)
    await settle()
    next.answer()
    expect([await running, await after]).toEqual(['first', 'next'])
    expect(started).toEqual(['first', 'next'])
  })

  test('a waiting read its asker gives up leaves the line at once, before any place frees', async () => {
    const started: string[] = []
    const width = pageReadWidth(1)
    const first = heldRead(started, 'first')
    const running = width.take(first.read)
    const controller = new AbortController()
    const outcome = { left: false }
    const abandoned = width.take(heldRead(started, 'abandoned').read, controller.signal)
    void abandoned.catch(() => {
      outcome.left = true
    })
    const next = heldRead(started, 'next')
    const after = width.take(next.read)
    controller.abort()
    await settle()
    // Rejected while the first read still holds the only place.
    expect(outcome.left).toBe(true)
    await expect(abandoned).rejects.toBeInstanceOf(PageReadEndedError)
    first.answer()
    await settle()
    // The read behind it moved up: it starts as soon as the place frees.
    expect(started).toEqual(['first', 'next'])
    next.answer()
    expect([await running, await after]).toEqual(['first', 'next'])
  })

  test('a read whose signal aborted before its turn never waits', async () => {
    const started: string[] = []
    const width = pageReadWidth(1)
    const first = heldRead(started, 'first')
    const running = width.take(first.read)
    const controller = new AbortController()
    controller.abort()
    await expect(
      width.take(heldRead(started, 'late').read, controller.signal)
    ).rejects.toBeInstanceOf(PageReadEndedError)
    first.answer()
    expect(await running).toBe('first')
    expect(started).toEqual(['first'])
  })
})

/** A page database whose every read is counted while it runs: how many at once, at most. */
const countedDb = () => {
  const inFlight = { now: 0, most: 0 }
  const counted =
    <A>(value: A) =>
    async (): Promise<A> => {
      inFlight.now += 1
      inFlight.most = Math.max(inFlight.most, inFlight.now)
      await settle()
      inFlight.now -= 1
      return value
    }
  const db: DataSourceDb = {
    fetchRecords: counted([{ id: 1, title: 'row' }]),
    countRecords: counted(1),
    fetchSingleRecord: counted({ id: 1, title: 'row' }),
    fetchUserAssignments: counted([]),
    readReaderRows: counted({ admission: { kind: 'every-row' }, grants: new Map() } as const),
  }
  return { db, inFlight }
}

/** A read through the page's own API, which takes its place itself. */
const fetchSystemPage: DataSourceDb['fetchSystemPage'] = async () => ({ rows: [], total: 0 })

const TABLES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l']

/** Twelve lists, each over its own table, drawn whole through `db`. */
const drawTwelveLists = (db: DataSourceDb) =>
  resolvePageDataSources(
    {
      name: 'home',
      path: '/',
      components: TABLES.map((table) => ({ type: 'list', dataSource: { table } })),
    } as unknown as Page,
    {
      name: 'probe',
      tables: TABLES.map((name, index) => ({
        id: index + 1,
        name,
        fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
        permissions: { read: 'all' },
      })),
    } as unknown as App,
    {},
    { session: undefined, db }
  )

describe('a page drawn whole reads its data in the request read width', () => {
  test('twelve lists read at most six at once, and every place is given back', async () => {
    const { db, inFlight } = countedDb()
    const width = pageReadWidth(6)
    await drawTwelveLists(withReadsInTurn(db, (read) => width.take(read)))
    expect(inFlight.most).toBe(6)
    // Every place is free again: six more reads start at once.
    const started: string[] = []
    const six = ['1', '2', '3', '4', '5', '6'].map((name) => heldRead(started, name))
    const answers = six.map((each) => width.take(each.read))
    await settle()
    expect(started).toEqual(['1', '2', '3', '4', '5', '6'])
    six.forEach((each) => each.answer())
    await Promise.all(answers)
  })

  test('a reader with no request width reads them all at once, as before any width', async () => {
    const { db, inFlight } = countedDb()
    await drawTwelveLists(withReadsInTurn(db))
    expect(inFlight.most).toBe(12)
  })

  test('a read through the page own API is never given a second place', () => {
    const { db } = countedDb()
    const read = withReadsInTurn({ ...db, fetchSystemPage }, (each) => each())
    expect(read.fetchSystemPage).toBe(fetchSystemPage)
    expect(read.fetchRecords).not.toBe(db.fetchRecords)
  })
})

describe('widthUntilAnswered', () => {
  test('ends the width once the answer is built, whichever way', async () => {
    const width = pageReadWidth(1)
    await expect(
      widthUntilAnswered(width, undefined, () => Promise.reject(new Error('render failed')))
    ).rejects.toThrow('render failed')
    await expect(width.take(() => Promise.resolve('late'))).rejects.toBeInstanceOf(
      PageReadEndedError
    )
  })

  test('ends it as soon as nobody waits: a read still waiting starts nothing', async () => {
    const started: string[] = []
    const width = pageReadWidth(1)
    const gone = new AbortController()
    const first = heldRead(started, 'first')
    const answered = widthUntilAnswered(width, gone.signal, async () => {
      const running = width.take(first.read)
      const waiting = width.take(heldRead(started, 'waiting').read)
      await settle()
      gone.abort()
      await expect(waiting).rejects.toBeInstanceOf(PageReadEndedError)
      first.answer()
      return running
    })
    expect(await answered).toBe('first')
    expect(started).toEqual(['first'])
  })

  test('an answer that ends the width itself later keeps it open past its route', async () => {
    const width = pageReadWidth(1)
    await widthUntilAnswered(width, new AbortController().signal, (handOn) => {
      handOn()
      return Promise.resolve('first part')
    })
    expect(await width.take(() => Promise.resolve('late section'))).toBe('late section')
  })
})
