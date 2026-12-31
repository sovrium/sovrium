/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { assertNotSealedEntry, assertPinnedDocument, findOne } from './browser-page-find'
import { newPageState } from './browser-page-state'
import type { CdpSend } from './browser-cdp'
import type { BrowserSendGate } from '@/application/ports/services/browser-driver'

const POINT = { x: 10, y: 10, obscured: false }

/**
 * A Chrome page with two lines matching "Order 48": "Order 4821" and "Order 4822".
 * Its resolve answers as the page script does: the texts compared, then the
 * matches left once `veto` is applied. `typed` is what the engine typed as
 * a secret on it.
 */
const pageWith = (options: { readonly gate?: BrowserSendGate; readonly typed: string[] }) => {
  const asked: string[] = []
  const texts = [['Order 4821'], ['Order 4822']]
  const view = {
    url: 'https://portal.example.com/orders',
    evaluate: (expression: string) => {
      asked.push(expression)
      const excluded = /"veto":\[0\]/.test(expression)
      const count = excluded ? 1 : 2
      return Promise.resolve({
        count,
        crossOrigin: 0,
        ...(/"report":true/.test(expression) ? { texts } : {}),
        ...(count === 1 ? { point: POINT, tag: 'LI' } : {}),
      })
    },
  }
  const send = (() => Promise.resolve({})) as unknown as CdpSend
  const state = newPageState(view as unknown as Bun.WebView, send, [], options.gate)
  state.typedSecrets = options.typed
  return { state, asked }
}

describe('finding the element a locator names', () => {
  test("an agent's locator does not match through text that reads *** to its model", async () => {
    const page = pageWith({ gate: 'approve', typed: ['4821'] })
    const found = await findOne(page.state, { text: 'Order 48' }, { timeoutMs: 500 })
    expect(found.count).toBe(1)
    expect(page.asked.some((expression) => expression.includes('"veto":[0]'))).toBe(true)
  })

  test("a step's locator matches the page as it is", async () => {
    const page = pageWith({ typed: ['4821'] })
    await expect(findOne(page.state, { text: 'Order 48' }, { timeoutMs: 500 })).rejects.toThrow(
      '2 elements matched'
    )
  })

  test('with no secret remembered, an agent locator is resolved once, as it is', async () => {
    const page = pageWith({ gate: 'approve', typed: [] })
    await expect(findOne(page.state, { text: 'Order 48' }, { timeoutMs: 500 })).rejects.toThrow(
      '2 elements matched'
    )
    expect(page.asked.every((expression) => !expression.includes('"report"'))).toBe(true)
  })
})

describe('the document a typing turn found its elements on', () => {
  test('a kept element is acted on only while the same top document is shown', async () => {
    const page = pageWith({ gate: 'approve', typed: [] })
    page.state.pinnedDocument = page.state.documents
    expect(assertPinnedDocument(page.state)).toBeUndefined()
    page.state.documents += 1
    expect(() => assertPinnedDocument(page.state)).toThrow('the page changed')
    await expect(
      findOne(page.state, { text: 'Order 48', pinned: 0 }, { timeoutMs: 500 })
    ).rejects.toThrow('the page changed')
  })

  test('no element was kept: a pinned locator is refused', () => {
    const page = pageWith({ gate: 'approve', typed: [] })
    expect(() => assertPinnedDocument(page.state)).toThrow('the page changed')
  })
})

/** A page whose history lists one entry, `current`. */
const pageOn = (current: number | undefined) => {
  const page = pageWith({ gate: 'approve', typed: [] })
  const send = (method: string) =>
    Promise.resolve(
      method === 'Page.getNavigationHistory' && current !== undefined
        ? { currentIndex: 0, entries: [{ id: current }] }
        : {}
    )
  return { ...page.state, send: send as never }
}

describe('a document a secret was typed into, shown again from history', () => {
  test('is neither read nor acted on, while another entry is', async () => {
    const sealed = { ...pageOn(7), sealedEntries: [7] }
    await expect(assertNotSealedEntry(sealed)).rejects.toThrow('going back in history')
    await expect(assertNotSealedEntry({ ...pageOn(8), sealedEntries: [7] })).resolves.toBe(
      undefined
    )
  })

  test('an entry the browser cannot name is refused once a secret was typed', async () => {
    await expect(
      assertNotSealedEntry({ ...pageOn(undefined), sealedEntries: [7] })
    ).rejects.toThrow('going back in history')
  })

  test('the document being typed into, and a session that typed none, are not refused', async () => {
    await expect(
      assertNotSealedEntry({ ...pageOn(7), sealedEntries: [7], seal: 'open' })
    ).resolves.toBe(undefined)
    await expect(assertNotSealedEntry(pageOn(undefined))).resolves.toBe(undefined)
  })
})
