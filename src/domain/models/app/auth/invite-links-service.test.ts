/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  guestRoleOf,
  inviteLinkPolicyOf,
  isInviteLinkCreator,
  linkStillGrants,
  mayGrantThroughLink,
  readInviteLinkAddress,
  readInviteLinkDraft,
  validateInviteLinks,
  type InviteLinksApp,
} from './invite-links-service'

const choir = (
  inviteLinks: NonNullable<NonNullable<InviteLinksApp['auth']>['inviteLinks']> | undefined,
  extra: Record<string, unknown> = {}
) =>
  ({
    auth: {
      roles: [{ name: 'manager', level: 60 }],
      ...(inviteLinks === undefined ? {} : { inviteLinks }),
      ...extra,
    },
  }) as InviteLinksApp

const DAY_MS = 24 * 60 * 60 * 1000

describe('validateInviteLinks', () => {
  test('refuses an administrator role, a guest role and an undeclared role, naming the key and the role', () => {
    const admin = validateInviteLinks(choir({ roles: ['member', 'admin'] }))
    expect(admin).toContain('inviteLinks')
    expect(admin).toContain('"admin"')
    const guest = validateInviteLinks(
      choir(
        { roles: ['member', 'guest'] },
        {
          roles: [
            { name: 'manager', level: 60 },
            { name: 'guest', level: 5 },
          ],
          strategies: [{ type: 'emailAndPassword' }, { type: 'anonymous', role: 'guest' }],
        }
      )
    )
    expect(guest).toContain('inviteLinks')
    expect(guest).toContain('"guest"')
    expect(validateInviteLinks(choir({ roles: ['member', 'tenor'] }))).toContain('"tenor"')
    expect(validateInviteLinks(choir({ roles: ['member'], creators: ['soloist'] }))).toContain(
      '"soloist"'
    )
  })

  test('accepts the usual settings, and an app without them', () => {
    expect(validateInviteLinks(choir({ roles: ['member', 'viewer'] }))).toBeUndefined()
    expect(validateInviteLinks(choir(undefined))).toBeUndefined()
  })
})

describe('inviteLinkPolicyOf', () => {
  test('defaults the creators to the administrator roles and the lifetime to seven days', () => {
    const policy = inviteLinkPolicyOf(choir({ roles: ['member'] }))
    expect(policy?.creators).toContain('admin')
    expect(policy?.creators).not.toContain('member')
    expect(policy?.maxLifetimeDays).toBe(7)
    expect(
      inviteLinkPolicyOf(choir({ roles: ['member'], maxLifetime: '30d' }))?.maxLifetimeDays
    ).toBe(30)
    expect(inviteLinkPolicyOf(choir(undefined))).toBeUndefined()
  })

  test('a creator holds a creator role', () => {
    const policy = inviteLinkPolicyOf(choir({ roles: ['member'], creators: ['admin', 'manager'] }))!
    expect(isInviteLinkCreator(policy, 'manager')).toBe(true)
    expect(isInviteLinkCreator(policy, 'member')).toBe(false)
    expect(isInviteLinkCreator(policy, undefined)).toBe(false)
  })

  test('reads the guest role of an anonymous strategy', () => {
    expect(
      guestRoleOf(choir(undefined, { strategies: [{ type: 'anonymous', role: 'guest' }] }))
    ).toBe('guest')
    expect(guestRoleOf(choir(undefined))).toBeUndefined()
  })
})

describe('mayGrantThroughLink', () => {
  test('a creator grants her own level at most; an administrator any role', () => {
    const app = choir({ roles: ['member', 'viewer'] })
    expect(mayGrantThroughLink(app, 'manager', 'member')).toBe(true)
    expect(mayGrantThroughLink(app, 'member', 'manager')).toBe(false)
    expect(mayGrantThroughLink(app, 'admin', 'manager')).toBe(true)
    expect(mayGrantThroughLink(app, undefined, 'viewer')).toBe(false)
  })
})

describe('linkStillGrants', () => {
  const app = choir(
    { roles: ['member', 'soloist'], creators: ['admin', 'manager', 'section-lead'] },
    {
      roles: [
        { name: 'manager', level: 60 },
        { name: 'soloist', level: 50 },
        { name: 'section-lead', level: 40 },
      ],
    }
  )
  const policy = inviteLinkPolicyOf(app)!

  test('a link grants while its creator holds a creator role at or above its role', () => {
    expect(linkStillGrants(app, policy, 'soloist', 'manager')).toBe(true)
    expect(linkStillGrants(app, policy, 'soloist', 'admin')).toBe(true)
  })

  test('a creator moved below the role, out of the creators or gone leaves the link dead', () => {
    expect(linkStillGrants(app, policy, 'soloist', 'section-lead')).toBe(false)
    expect(linkStillGrants(app, policy, 'soloist', 'member')).toBe(false)
    expect(linkStillGrants(app, policy, 'soloist', undefined)).toBe(false)
  })

  test('a role the app no longer lists is dead', () => {
    expect(linkStillGrants(app, policy, 'viewer', 'manager')).toBe(false)
  })
})

describe('readInviteLinkDraft', () => {
  const app = choir({ roles: ['member', 'viewer'], maxLifetime: '30d' })
  const policy = inviteLinkPolicyOf(app)!
  const read = (body: Record<string, unknown>, creatorRole = 'manager') =>
    readInviteLinkDraft(body, policy, { app, creatorRole })

  test('reads a link with every field, and defaults the lifetime to the longest', () => {
    expect(read({ role: 'member', expiresIn: '7d', maxUses: 25 })).toEqual({
      ok: true,
      draft: { role: 'member', expiresInMs: 7 * DAY_MS, maxUses: 25, allowedEmailDomains: [] },
    })
    const plain = read({ role: 'viewer' })
    expect(plain.ok && plain.draft.expiresInMs).toBe(30 * DAY_MS)
    expect(plain.ok && plain.draft.maxUses).toBeUndefined()
  })

  test('refuses an unlisted role, a lifetime past the longest, uses out of bounds and a malformed domain', () => {
    expect(read({ role: 'manager' })).toMatchObject({ ok: false })
    expect(read({ role: 'admin' })).toMatchObject({ ok: false })
    expect(read({ role: 'member', expiresIn: '31d' })).toMatchObject({ ok: false })
    expect(read({ role: 'member', expiresIn: '2h' })).toMatchObject({ ok: false })
    expect(read({ role: 'member', maxUses: 0 })).toMatchObject({ ok: false })
    expect(read({ role: 'member', maxUses: 1001 })).toMatchObject({ ok: false })
    expect(read({ role: 'member', allowedEmailDomains: ['not a domain'] })).toMatchObject({
      ok: false,
    })
  })

  test('narrows the app-wide email domains, never widens them', () => {
    const kept = choir({ roles: ['member'] }, { allowedEmailDomains: ['choir.example'] })
    const keptPolicy = inviteLinkPolicyOf(kept)!
    const reading = (domains: readonly string[]) =>
      readInviteLinkDraft({ role: 'member', allowedEmailDomains: domains }, keptPolicy, {
        app: kept,
        creatorRole: 'admin',
      })
    expect(reading(['choir.example'])).toMatchObject({ ok: true })
    expect(reading(['elsewhere.example'])).toMatchObject({ ok: false })
  })
})

describe('readInviteLinkAddress', () => {
  const app = choir({ roles: ['member'] })

  test('reads an address in lower case, inside the link domains', () => {
    expect(readInviteLinkAddress(' Lucie@Choir.Example ', [], app)).toEqual({
      ok: true,
      email: 'lucie@choir.example',
    })
    expect(readInviteLinkAddress('lucie@choir.example', ['choir.example'], app)).toMatchObject({
      ok: true,
    })
  })

  test('refuses a malformed address, one outside the link domains, and an unreachable one', () => {
    expect(readInviteLinkAddress('lucie', [], app)).toMatchObject({ ok: false })
    expect(readInviteLinkAddress('lucie@else.example', ['choir.example'], app)).toMatchObject({
      ok: false,
    })
    expect(readInviteLinkAddress('lucie@placeholder.invalid', [], app)).toMatchObject({ ok: false })
  })
})

describe('readInviteLinkAddress, length', () => {
  test('refuses an address longer than 254 characters', () => {
    const app = choir({ roles: ['member'] })
    expect(readInviteLinkAddress(`${'a'.repeat(250)}@choir.example`, [], app)).toMatchObject({
      ok: false,
    })
  })
})
