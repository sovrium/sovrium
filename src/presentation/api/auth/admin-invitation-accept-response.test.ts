/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { endCarriedGuestSession } from './admin-invitation-accept-response'

const authHolding = (session: unknown) => {
  const ended: Headers[] = []
  return {
    ended,
    instance: {
      api: {
        getSession: () => Promise.resolve(session),
        signOut: ({ headers }: { readonly headers: Headers }) => {
          ended.push(headers)
          return Promise.resolve({ success: true })
        },
      },
    },
  }
}

const headers = new Headers({ cookie: 'better-auth.session_token=guest' })

describe('accepting an invitation from a guest session', () => {
  test('ends the guest session the request carried', async () => {
    const { ended, instance } = authHolding({ user: { id: 'g1', isAnonymous: true } })
    await endCarriedGuestSession(instance, headers)
    expect(ended).toEqual([headers])
  })

  test("leaves another account's session as it is", async () => {
    const { ended, instance } = authHolding({ user: { id: 'u1', isAnonymous: false } })
    await endCarriedGuestSession(instance, headers)
    expect(ended).toEqual([])
  })

  test('does nothing for a request with no session', async () => {
    const { ended, instance } = authHolding(null)
    await endCarriedGuestSession(instance, headers)
    expect(ended).toEqual([])
  })
})
