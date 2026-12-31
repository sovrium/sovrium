/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { assertOnAllowedPage, establishedAddress } from './browser-page-address'
import { newPageState } from './browser-page-state'
import type { CdpSend } from './browser-cdp'

const ORDERS = 'https://portal.example.com/orders'
const NEW_ORDER = 'https://portal.example.com/orders/new'
const ELSEWHERE = 'https://elsewhere.example.org/form'

/** What a document standing at `address` answers an expression that reads only `location`. */
const answeredAt = (address: string, expression: string): unknown =>
  new Function('location', `return (${expression})`)({ href: address })

/**
 * A page standing at `at`, whose browser last recorded `recorded`. `answers`
 * rewrites every answer the page gives, as a page may.
 */
const pageAt = (options: {
  readonly at: string
  readonly recorded: string
  readonly answers?: (answer: unknown) => unknown
  readonly send?: CdpSend
}) => {
  const page = { at: options.at, asked: 0 }
  const view = {
    url: options.recorded,
    evaluate: (expression: string) => {
      page.asked += 1
      const answer = answeredAt(page.at, expression)
      return Promise.resolve(options.answers === undefined ? answer : options.answers(answer))
    },
  }
  const state = newPageState(view as never, options.send, ['portal.example.com'])
  return { state, page, view }
}

describe('establishedAddress', () => {
  test('is where the document stands, before its load completed too', async () => {
    const { state } = pageAt({ at: NEW_ORDER, recorded: ORDERS })
    expect(await establishedAddress(state, 0)).toBe(NEW_ORDER)
  })

  test('is the page off the list, though the browser still records the one before it', async () => {
    const { state } = pageAt({ at: ELSEWHERE, recorded: ORDERS })
    expect(await establishedAddress(state, 0)).toBe(ELSEWHERE)
  })

  test("never takes the page's word: an address it does not stand at is not established", async () => {
    const { state } = pageAt({ at: ELSEWHERE, recorded: ORDERS, answers: () => ORDERS })
    await expect(establishedAddress(state, 150)).rejects.toMatchObject({
      code: 'host_not_allowed',
    })
  })

  test("is the browser's record once the load of such a page completed", async () => {
    const { state } = pageAt({ at: ELSEWHERE, recorded: ELSEWHERE, answers: () => ORDERS })
    expect(await establishedAddress(state, 0)).toBe(ELSEWHERE)
  })

  test('is not established while the page answers nothing', async () => {
    const { state } = pageAt({ at: ORDERS, recorded: ORDERS, answers: () => undefined })
    await expect(establishedAddress(state, 0)).rejects.toMatchObject({ code: 'host_not_allowed' })
  })

  test('waits for the browser to record a page back on the list', async () => {
    const { state, view, page } = pageAt({ at: ORDERS, recorded: ELSEWHERE })
    expect(await establishedAddress(state, 0)).toBe(ELSEWHERE)
    const established = establishedAddress(state, 2000)
    page.asked = 0
    view.url = ORDERS
    expect(await established).toBe(ORDERS)
  })

  test('reads through a page that quotes every text it serialises', async () => {
    const { state } = pageAt({ at: ORDERS, recorded: ORDERS, answers: (a) => `"${String(a)}"` })
    expect(await establishedAddress(state, 0)).toBe(ORDERS)
  })

  test('hands its mark to no document standing elsewhere', async () => {
    const marks: unknown[] = []
    const { state } = pageAt({
      at: ELSEWHERE,
      recorded: ORDERS,
      answers: (answer) => {
        marks.push(answer)
        return ORDERS
      },
    })
    await expect(establishedAddress(state, 0)).rejects.toThrow('host_not_allowed')
    expect(marks).toEqual([ELSEWHERE, ''])
  })
})

describe('assertOnAllowedPage', () => {
  test('refuses a page off the list, and lets one of the list go on', async () => {
    const off = pageAt({ at: ELSEWHERE, recorded: ORDERS })
    await expect(assertOnAllowedPage(off.state, 0)).rejects.toThrow('host_not_allowed')
    const on = pageAt({ at: ORDERS, recorded: ORDERS })
    expect(await assertOnAllowedPage(on.state, 0)).toBe(ORDERS)
  })

  test('asks nothing on Chrome, where every request is decided before it leaves', async () => {
    const send = (() => Promise.resolve({})) as unknown as CdpSend
    const { state, page } = pageAt({ at: ELSEWHERE, recorded: ELSEWHERE, send })
    expect(await assertOnAllowedPage(state, 0)).toBeUndefined()
    expect(page.asked).toBe(0)
  })
})
