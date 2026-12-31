/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterEach, describe, expect, test } from 'bun:test'
import {
  ACCOUNT_CHANNEL,
  drainAccountRequests,
  isAccountChangeRequest,
  SENT_CAP,
  watchAccountChanges,
} from './spa-nav-account'

const ORIGIN = 'https://app.example.com'

describe('isAccountChangeRequest', () => {
  test.each([
    '/api/auth/sign-in/email',
    '/api/auth/sign-up/email',
    '/api/auth/sign-out',
    '/api/auth/sign-in/passkey',
    '/api/auth/admin/impersonate-user',
    '/api/auth/admin/stop-impersonating',
    '/api/auth/organization/set-active',
    '/api/auth/multi-session/set-active',
    '/api/auth/organization/accept-invitation',
    '/api/auth/two-factor/verify-totp',
    '/api/auth/magic-link/verify?token=x',
    '/api/auth/verify-email?token=x',
    '/api/auth/revoke-other-sessions',
    '/api/auth/delete-user',
    '/api/organizations/active',
    '/api/organizations/org_1/leave',
    '/api/organizations/org_1/close',
    `${ORIGIN}/api/auth/sign-out`,
  ])('%s may change the reader', (url) => {
    expect(isAccountChangeRequest(url, ORIGIN)).toBe(true)
  })

  test.each([
    '/api/auth/get-session',
    '/api/auth/list-sessions',
    '/api/auth/organization/get-full-organization',
    '/api/organizations',
    '/api/organizations/org_1/members',
    '/api/tables/1/records',
    '/sign-in',
    '/assets/client.js',
    'https://elsewhere.example.com/api/auth/sign-out',
  ])('%s does not', (url) => {
    expect(isAccountChangeRequest(url, ORIGIN)).toBe(false)
  })
})

describe('drainAccountRequests', () => {
  test('finds a sign-out among more unrelated requests than the browser buffers', () => {
    const unrelated = Array.from({ length: 300 }, (_, i) => `/api/tables/1/records?page=${i}`)
    const sent = new Set([...unrelated.slice(0, SENT_CAP - 2), '/api/auth/sign-out'])
    expect(drainAccountRequests(sent, ORIGIN)).toBe(true)
  })

  test('reads each request once: the set is empty after a read', () => {
    const sent = new Set(['/api/auth/sign-out'])
    expect(drainAccountRequests(sent, ORIGIN)).toBe(true)
    expect(sent.size).toBe(0)
    expect(drainAccountRequests(sent, ORIGIN)).toBe(false)
  })

  test('requests that change no reader do not trip, and are emptied too', () => {
    const sent = new Set(['/api/auth/get-session', `${ORIGIN}/api/auth/list-sessions`])
    expect(drainAccountRequests(sent, ORIGIN)).toBe(false)
    expect(sent.size).toBe(0)
  })

  test('the auth API answers at the root: a path that only ends in it is not an account step', () => {
    expect(drainAccountRequests(new Set([`${ORIGIN}/app/api/auth/sign-out`]), ORIGIN)).toBe(false)
    expect(drainAccountRequests(new Set([`${ORIGIN}/api/auth/sign-out`]), ORIGIN)).toBe(true)
  })

  test('an address that only resembles an account step does not trip', () => {
    const sent = new Set([
      '/api/tables/1/records?q=/api/auth/sign-out',
      '/docs/api/auth/sign-out',
      '/api/auth/sign-outline',
      'https://elsewhere.example.com/api/auth/sign-out',
    ])
    expect(drainAccountRequests(sent, ORIGIN)).toBe(false)
  })

  test('a full set may have dropped one, and reads as a change', () => {
    const sent = new Set(Array.from({ length: SENT_CAP }, (_, i) => `/api/auth/get-session?n=${i}`))
    expect(drainAccountRequests(sent, ORIGIN)).toBe(true)
    expect(sent.size).toBe(0)
  })
})

type Globals = { window?: unknown; document?: unknown }
const globals = globalThis as Globals

/** A stand-in document: its listeners, and whether its root carries an attribute. */
const standInDocument = (rootAttributes: readonly string[] = []) => {
  const listeners = new Map<string, () => void>()
  globals.window = { location: { origin: ORIGIN } }
  globals.document = {
    addEventListener: (type: string, listener: () => void) => listeners.set(type, listener),
    documentElement: { hasAttribute: (name: string) => rootAttributes.includes(name) },
  }
  return listeners
}

/** Let the channel's messages arrive. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 20))

describe('watchAccountChanges', () => {
  const opened: BroadcastChannel[] = []
  afterEach(() => {
    opened.splice(0).forEach((channel) => channel.close())
    delete globals.window
    delete globals.document
  })

  const otherTab = (): BroadcastChannel => {
    const channel = new BroadcastChannel(ACCOUNT_CHANNEL)
    opened.push(channel)
    return channel
  }

  test('a sign-out announced by another tab of the browser is a change', async () => {
    standInDocument()
    const changes: string[] = []
    watchAccountChanges(() => changes.push('changed'), new Set())
    otherTab().postMessage('/api/auth/sign-out')
    await settle()
    expect(changes).toEqual(['changed'])
  })

  test('another tab reading its session is not', async () => {
    standInDocument()
    const changes: string[] = []
    watchAccountChanges(() => changes.push('changed'), new Set())
    otherTab().postMessage('/api/auth/get-session')
    otherTab().postMessage({ not: 'an address' })
    await settle()
    expect(changes).toEqual([])
  })

  test('a page socket closed for an ended session or a changed access is a change', () => {
    const listeners = standInDocument()
    const changes: string[] = []
    watchAccountChanges(() => changes.push('changed'), new Set())
    listeners.get('sovrium:reader-changed')?.()
    expect(changes).toEqual(['changed'])
  })

  test('a socket closed before the watch began still counts, by the mark it left on the root', () => {
    standInDocument(['data-reader-changed'])
    const changes: string[] = []
    const check = watchAccountChanges(() => changes.push('changed'), new Set())
    check()
    expect(changes).toEqual(['changed'])
  })

  test('with no signal, a check finds no change', () => {
    standInDocument()
    const changes: string[] = []
    watchAccountChanges(() => changes.push('changed'), new Set(['/api/auth/get-session']))()
    expect(changes).toEqual([])
  })
})
