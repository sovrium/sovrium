/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  createInviteLinkBodySchema,
  inviteLinkCreatedSchema,
  inviteLinkListSchema,
  inviteLinkRedeemedSchema,
  redeemInviteLinkBodySchema,
} from './invite-links'

const link = {
  id: 'l1',
  role: 'member',
  creatorId: 'u1',
  maxUses: 25,
  uses: 0,
  allowedEmailDomains: ['studio-oriel.example'],
  createdAt: '2026-11-11T08:00:00.000Z',
  expiresAt: '2026-11-18T08:00:00.000Z',
}

describe('invite-link wire schemas', () => {
  test('a creation body is any object; the rules judge its fields', () => {
    expect(Schema.decodeSync(createInviteLinkBodySchema)({ role: 'member', maxUses: 'x' })).toEqual(
      { role: 'member', maxUses: 'x' }
    )
    expect(() => Schema.decodeUnknownSync(createInviteLinkBodySchema)('member')).toThrow()
    expect(() => Schema.decodeUnknownSync(redeemInviteLinkBodySchema)(42)).toThrow()
  })

  test('a created link carries its address once; a listed link never does', () => {
    const created = Schema.decodeSync(inviteLinkCreatedSchema)({
      link,
      url: 'https://studio.example/invite/abc',
    })
    expect(created.url).toBe('https://studio.example/invite/abc')
    const listed = Schema.decodeSync(inviteLinkListSchema)({
      items: [{ ...link, maxUses: null }],
    })
    expect(listed.items[0]).not.toHaveProperty('url')
    expect(listed.items[0]?.maxUses).toBeNull()
  })

  test('an invitation asked for through a link answers one status only', () => {
    expect(Schema.decodeSync(inviteLinkRedeemedSchema)({ status: 'sent' })).toEqual({
      status: 'sent',
    })
    expect(() => Schema.decodeUnknownSync(inviteLinkRedeemedSchema)({ status: 'exists' })).toThrow()
  })
})
