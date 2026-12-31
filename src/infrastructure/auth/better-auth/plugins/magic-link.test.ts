/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { magicLinkIdentifierOf } from '../invitee-verify-road-guard'
import { PLAIN_VERIFICATION_PREFIXES } from '../verification-storage'
import { buildMagicLinkPlugin, linkSender } from './magic-link'
import type { Auth } from '@/domain/models/app/auth'

/** An endpoint context whose account lookup answers `found`. */
const contextFinding = (found: unknown) => ({
  context: { internalAdapter: { findUserByEmail: async () => found } },
})

/** A mailer that never finishes: a sender that waited for it would never return. */
const neverEndingMailer = () => new Promise<void>(() => {})

const LINK = { email: 'ann@example.com', token: 'tok', url: 'https://app.example/verify?token=tok' }

describe('linkSender (sign-up closed)', () => {
  test('an address with an account: the mail is handed off, never waited for', async () => {
    const handedOff: Promise<unknown>[] = []
    const send = linkSender(neverEndingMailer, false, (task) => {
      handedOff.push(task)
    })
    await send(LINK, contextFinding({ user: { id: 'u1' } }))
    expect(handedOff).toHaveLength(1)
  })

  test('an address with no account: no mail, and the same return without waiting', async () => {
    const handedOff: Promise<unknown>[] = []
    const send = linkSender(neverEndingMailer, false, (task) => {
      handedOff.push(task)
    })
    await send(LINK, contextFinding(null))
    expect(handedOff).toHaveLength(0)
  })

  test('both branches do the same awaited work: one account lookup, then return', async () => {
    const lookups: string[] = []
    const ctx = (found: unknown) => ({
      context: {
        internalAdapter: {
          findUserByEmail: async (email: string) => {
            lookups.push(email)
            return found
          },
        },
      },
    })
    const send = linkSender(neverEndingMailer, false, () => {})
    await send(LINK, ctx({ user: { id: 'u1' } }))
    await send(LINK, ctx(null))
    expect(lookups).toEqual([LINK.email, LINK.email])
  })

  test('no endpoint context: fails closed and sends nothing', async () => {
    const handedOff: Promise<unknown>[] = []
    const send = linkSender(neverEndingMailer, false, (task) => {
      handedOff.push(task)
    })
    await send(LINK)
    expect(handedOff).toHaveLength(0)
  })
})

describe('linkSender (sign-up open)', () => {
  test('every address gets its mail, handed off without a lookup', async () => {
    const handedOff: Promise<unknown>[] = []
    const send = linkSender(neverEndingMailer, true, (task) => {
      handedOff.push(task)
    })
    await send(LINK)
    expect(handedOff).toHaveLength(1)
  })
})

describe('buildMagicLinkPlugin', () => {
  test('files each link under a digest of its token, the form the identifier store keeps as written', async () => {
    // `magic-link:` rows are exempt from identifier hashing only because the
    // plugin stores a digest of the token, never the token: the plugin's own
    // default is `plain`. Dropping the option would file every live link in clear.
    const [plugin] = buildMagicLinkPlugin(async () => {}, {
      strategies: [{ type: 'magicLink' }],
    } as unknown as Auth)
    expect(plugin?.options?.storeToken).toBe('hashed')
    expect(PLAIN_VERIFICATION_PREFIXES).toContain('magic-link:')
    const identifier = await magicLinkIdentifierOf('tok')
    expect(identifier.startsWith('magic-link:')).toBe(true)
    expect(identifier).not.toContain('tok')
  })
})
