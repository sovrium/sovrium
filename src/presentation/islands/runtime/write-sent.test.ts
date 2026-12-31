/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import * as contract from '@/domain/models/api/write-receipt'
import * as words from './apply-write-words'
import { sendPress } from './automation-press-headers'
import { subscribe } from './event-bus'
import { isOwnMutation } from './page-write-state'
import { MUTATION_ID_HEADER, announceWrite, sendMutationId } from './write-sent'
import type { CrudSuccessDetail } from './event-bus'

/** What the page's write entry point would have been handed, through the bus. */
const heard: CrudSuccessDetail[] = []
const bus: { stop?: () => void } = {}

// The bus runs on `document`: an event target stands in for it under bun:test.
beforeAll(() => {
  Object.assign(globalThis, { document: new EventTarget() })
  bus.stop = subscribe('sovrium:crud-success', (detail) => heard.push(detail))
})

afterAll(() => {
  bus.stop?.()
  Reflect.deleteProperty(globalThis, 'document')
})

afterEach(() => {
  heard.splice(0)
})

const receiptOf = (receipt: string | undefined): Response =>
  new Response(null, receipt === undefined ? {} : { headers: { 'X-Sovrium-Wrote': receipt } })

describe('the headers of a write', () => {
  test('are spelled by the browser as the server names them', () => {
    expect(MUTATION_ID_HEADER).toBe(contract.MUTATION_ID_HEADER)
    expect(words.MUTATION_ID_HEADER).toBe(contract.MUTATION_ID_HEADER)
    expect(words.WRITE_RECEIPT_HEADER).toBe(contract.WRITE_RECEIPT_HEADER)
  })
})

describe('the answer of a page action or an automation press', () => {
  test('its receipt reaches the page write entry point with the id it was sent with', () => {
    const sent = { [MUTATION_ID_HEADER]: sendMutationId() }
    const receipt = JSON.stringify({ tables: [{ table: 'orders' }], pending: true })
    announceWrite(sent, receiptOf(receipt))
    expect(heard).toEqual([{ mutationId: sent[MUTATION_ID_HEADER], receipt, close: false }])
    expect(isOwnMutation(sent[MUTATION_ID_HEADER])).toBe(true)
  })

  test('nothing is announced for a refused write or a read', () => {
    const sent = { [MUTATION_ID_HEADER]: sendMutationId() }
    announceWrite(sent, false)
    announceWrite({}, receiptOf('{"tables":[]}'))
    announceWrite({}, receiptOf(undefined))
    expect(heard).toEqual([])
  })

  test('an accepted write whose answer carries no receipt is announced as one naming nothing', () => {
    const sent = { [MUTATION_ID_HEADER]: sendMutationId() }
    announceWrite(sent, receiptOf(undefined))
    expect(heard).toEqual([{ mutationId: sent[MUTATION_ID_HEADER], receipt: '{}', close: false }])
  })
})

describe('every press of an automation', () => {
  const realFetch = globalThis.fetch
  afterEach(() => {
    globalThis.fetch = realFetch
  })

  /** Answer every press with `status` and the receipt `receipt`, keeping the request headers. */
  const answerWith = (status: number, receipt: string | undefined) => {
    const sent: Record<string, string>[] = []
    globalThis.fetch = Object.assign(
      (_url: unknown, init?: { readonly headers?: Record<string, string> }) => {
        sent.push(init?.headers ?? {})
        return Promise.resolve(
          new Response('{}', {
            status,
            headers: receipt === undefined ? {} : { 'X-Sovrium-Wrote': receipt },
          })
        )
      },
      { preconnect: realFetch.preconnect }
    ) as typeof fetch
    return sent
  }

  test("is named with its own mutation id, the page's own from the send, apart from its idempotency key", async () => {
    const sent = answerWith(200, undefined)
    await sendPress('book-fitting', '{}')
    await sendPress('book-fitting', '{}')
    const mutationId = sent[0]?.[MUTATION_ID_HEADER] ?? ''
    expect(mutationId).toMatch(/^\d+(-\d+){3}$/)
    expect(sent[0]?.['Idempotency-Key']).toMatch(/^\d+(-\d+){3}$/)
    expect(sent[0]?.['Idempotency-Key']).not.toBe(mutationId)
    expect(isOwnMutation(mutationId)).toBe(true)
    expect(sent[1]?.[MUTATION_ID_HEADER]).not.toBe(mutationId)
  })

  // A button, a row action, a menu item, a dialog confirm, a drawer action and an
  // automation form all press through `sendPress`: one table of what each answer does.
  test.each([
    { case: 'an accepted press', status: 200, after: {}, heard: 1 },
    { case: 'a run still going', status: 202, after: { reload: true }, heard: 1 },
    { case: 'a page drawn again', status: 200, after: { reload: true }, heard: 0 },
    { case: 'a refused press', status: 403, after: {}, heard: 0 },
  ])('$case hands its receipt over: $heard', async ({ status, after, heard: count }) => {
    const receipt = '{"tables":[{"table":"projects","ids":["7"]}]}'
    const sent = answerWith(status, receipt)
    await sendPress('book-fitting', '{"inputData":{}}', after)
    expect(sent[0]?.[MUTATION_ID_HEADER]).toMatch(/^\d+(-\d+){3}$/)
    expect(heard).toHaveLength(count)
    if (count > 0) {
      expect(heard[0]).toMatchObject({ mutationId: sent[0]?.[MUTATION_ID_HEADER], receipt })
    }
  })
})
