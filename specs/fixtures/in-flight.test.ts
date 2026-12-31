/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { holdRequests } from './in-flight'

/** The Playwright page type, without importing Playwright into a Bun unit test. */
type Page = Parameters<typeof holdRequests>[0]
/** The slice of a Playwright route the handler under test touches. */
interface FakeRoute {
  readonly request: () => { readonly method: () => string }
  readonly continue: () => Promise<void>
  readonly fallback: () => Promise<void>
  readonly fulfill: () => Promise<void>
}
type Handler = (route: FakeRoute) => Promise<void>

/** A page whose one route handler the test drives by hand, as the browser would. */
const fakePage = (): { readonly page: Page; readonly send: (method?: string) => void } => {
  let handler: Handler | undefined
  const page = {
    route: async (_url: unknown, registered: Handler) => {
      handler = registered
    },
  } as unknown as Page
  const send = (method = 'POST') => {
    const route: FakeRoute = {
      request: () => ({ method: () => method }),
      continue: async () => undefined,
      fallback: async () => undefined,
      fulfill: async () => undefined,
    }
    // The handler waits at the gate, as a held request does: never awaited here.
    void handler?.(route)
  }
  return { page, send }
}

describe('holdRequests: reached(n)', () => {
  test('waits for a request the UI already announced but the route has not yet counted', async () => {
    const { page, send } = fakePage()
    const held = await holdRequests(page, '**/api/save')
    // The UI state is drawn; the request is still on its way to the route handler.
    setTimeout(() => send(), 150)
    // The synchronous read: it races, and loses.
    expect(held.count()).toBe(0)
    await held.reached(1, { timeout: 2000 })
    expect(held.count()).toBe(1)
    held.release()
  })

  test('fails with the method and URL it waited for when the request never leaves', async () => {
    const { page } = fakePage()
    const held = await holdRequests(page, '**/api/save', { method: 'PATCH' })
    const error = await held.reached(1, { timeout: 200 }).then(
      () => undefined,
      (failure: unknown) => failure
    )
    expect(String(error)).toContain('holdRequests(**/api/save): waited for 1 PATCH request(s)')
  })

  test('a count past n fails: a second request is not taken for the first', async () => {
    const { page, send } = fakePage()
    const held = await holdRequests(page, '**/api/save')
    send()
    send()
    const error = await held.reached(1, { timeout: 200 }).then(
      () => undefined,
      (failure: unknown) => failure
    )
    expect(error).toBeDefined()
    held.release()
  })

  test('requests of another method are not counted', async () => {
    const { page, send } = fakePage()
    const held = await holdRequests(page, '**/api/save')
    send('GET')
    await held.reached(0, { timeout: 200 })
    expect(held.count()).toBe(0)
  })
})
