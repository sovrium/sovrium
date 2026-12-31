/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { fetchBatchedRead } from './batched-read'
import { readKeyOfAddress, seededAnswer, takeSeededRefusal } from './seed-page-data'

/** A write of the page answered now, as the write runtime notes it (`apply-write-refresh.ts`). */
const noteWriteAnswered = (at = Date.now()): number =>
  ((globalThis as Record<symbol, unknown>)[Symbol.for('sovrium-answered-at')] = at)

/** A page whose data block carries `answers`, as the browser exposes it, asked for at `askedAt`. */
const withBlock = (
  answers: Readonly<Record<string, { status: number; body: unknown }>>,
  askedAt?: number
) => {
  // The region a navigation swapped in carries when it was asked for.
  const region = { dataset: { asked: `${askedAt}` } }
  const block = {
    textContent: JSON.stringify({ answers }),
    closest: (selector: string) =>
      askedAt !== undefined && selector === '[data-asked]' ? region : null,
  }
  Object.defineProperty(globalThis, 'document', {
    value: { querySelector: (selector: string) => (selector.startsWith('script#') ? block : null) },
    configurable: true,
    writable: true,
  })
}

describe('seed-page-data: a refusal is an answer', () => {
  const hadDocument = 'document' in globalThis
  const previousDocument = (globalThis as { document?: unknown }).document
  const hadLocation = 'location' in globalThis
  const previousLocation = (globalThis as { location?: unknown }).location

  beforeEach(() => {
    Object.defineProperty(globalThis, 'location', {
      value: { origin: 'http://app.test' },
      configurable: true,
      writable: true,
    })
  })

  afterEach(() => {
    if (hadDocument) Object.assign(globalThis, { document: previousDocument })
    else Reflect.deleteProperty(globalThis, 'document')
    if (hadLocation) Object.assign(globalThis, { location: previousLocation })
    else Reflect.deleteProperty(globalThis, 'location')
  })

  test('a carried refusal answers the island’s first read, and nothing is sent at mount', async () => {
    const address = '/api/tables/hidden/aggregate?aggregate=count'
    withBlock({ [readKeyOfAddress(address)]: { status: 404, body: { error: 'Not Found' } } })
    const fetchSpy = spyOn(globalThis, 'fetch')
    const answer = await fetchBatchedRead(address, undefined)
    expect(answer.status).toBe(404)
    expect((await answer.json()) as unknown).toEqual({ error: 'Not Found' })
    expect(fetchSpy).not.toHaveBeenCalled()
    fetchSpy.mockRestore()
  })

  test('a refusal seeds no success, and is handed out once', () => {
    const address = '/api/tables/hidden/records?limit=10&page=1'
    withBlock({ [readKeyOfAddress(address)]: { status: 403, body: { error: 'Forbidden' } } })
    expect(seededAnswer(address)).toBeUndefined()
    expect(takeSeededRefusal(address)?.status).toBe(403)
    expect(takeSeededRefusal(address)).toBeUndefined()
  })

  test('a success is no refusal', () => {
    const address = '/api/tables/deals/records'
    withBlock({ [address]: { status: 200, body: { records: [] } } })
    expect(takeSeededRefusal(address)).toBeUndefined()
    expect(seededAnswer(address)?.body).toEqual({ records: [] })
  })
})

describe('seed-page-data: a page asked for before a write was answered', () => {
  const address = '/api/tables/projects/records'
  const answers = { [address]: { status: 200, body: { records: [{ name: 'Oak kitchen' }] } } }
  const previousDocument = (globalThis as { document?: unknown }).document
  const previousLocation = (globalThis as { location?: unknown }).location

  beforeEach(() => {
    Object.defineProperty(globalThis, 'location', {
      value: { origin: 'http://app.test' },
      configurable: true,
      writable: true,
    })
  })

  afterEach(() => {
    Object.assign(globalThis, { document: previousDocument, location: previousLocation })
  })

  test('seeds nothing once a write was answered after the page was asked for', () => {
    const askedAt = Date.now() - 1000
    noteWriteAnswered()
    withBlock(answers, askedAt)
    expect(seededAnswer(address)).toBeUndefined()
  })

  test('seeds a page asked for after the last answered write', () => {
    const answeredAt = noteWriteAnswered()
    withBlock(answers, answeredAt + 1)
    expect(seededAnswer(address)?.body).toEqual(answers[address]?.body)
  })

  test('a write answered after the page was asked for spends a block already read', () => {
    withBlock(answers, noteWriteAnswered() + 1)
    expect(seededAnswer(address)).toBeDefined()
    noteWriteAnswered(Date.now() + 2)
    expect(seededAnswer(address)).toBeUndefined()
  })

  test('a page the document opened on carries no ask time and seeds as before', () => {
    noteWriteAnswered()
    withBlock(answers)
    expect(seededAnswer(address)?.body).toEqual(answers[address]?.body)
  })
})
