/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  ACCESS_REQUEST_LIFETIME_MS,
  accessRequestExpired,
  accessRequestPolicyOf,
  administersAccessRequests,
  isAccessRequestApprover,
  isAccessRequestRequester,
  readAccessRequest,
  addressBoundKey,
  decidesOwnRequest,
  validateAccessRequests,
  type AccessRequestsApp,
} from './access-requests-service'
import { UNREACHABLE_ADDRESS_MESSAGE } from './strategies/oauth/provider-address-service'

const studio = (
  accessRequests: NonNullable<NonNullable<AccessRequestsApp['auth']>['accessRequests']>,
  extra = {}
) => ({ auth: { accessRequests, ...extra } }) as AccessRequestsApp

describe('validateAccessRequests', () => {
  test('refuses an unknown role, an administrator role asked for, a non-administrator approver, and a role both asking and deciding', () => {
    expect(validateAccessRequests(studio({ roles: ['viewer', 'intern'] }))).toContain('"intern"')
    expect(validateAccessRequests(studio({ roles: ['viewer', 'admin'] }))).toContain('"admin"')
    expect(validateAccessRequests(studio({ roles: ['viewer'], approvers: ['member'] }))).toContain(
      '"member"'
    )
    expect(validateAccessRequests(studio({ roles: ['viewer'], requesters: ['admin'] }))).toContain(
      '"admin"'
    )
  })

  test('accepts the usual settings, and an app without them', () => {
    expect(
      validateAccessRequests(studio({ roles: ['viewer', 'member'], approvers: ['admin'] }))
    ).toBeUndefined()
    expect(validateAccessRequests({})).toBeUndefined()
  })
})

describe('accessRequestPolicyOf', () => {
  const policy = accessRequestPolicyOf(studio({ roles: ['viewer', 'member'] }))!

  test('defaults to both kinds, administrators approving, everyone else asking', () => {
    expect(policy.kinds).toEqual(['invite', 'role'])
    expect(policy.approvers).toContain('admin')
    expect(policy.requesters).toContain('member')
    expect(policy.requesters).not.toContain('admin')
  })

  test('an approver never asks, a requester never decides', () => {
    const app = studio({ roles: ['viewer'] })
    expect(isAccessRequestApprover(policy, 'admin', app)).toBe(true)
    expect(isAccessRequestRequester(policy, 'admin', app)).toBe(false)
    expect(isAccessRequestRequester(policy, 'member', app)).toBe(true)
    expect(isAccessRequestApprover(policy, 'member', app)).toBe(false)
    expect(isAccessRequestApprover(policy, undefined, app)).toBe(false)
  })
})

describe('administersAccessRequests', () => {
  const on = studio({ roles: ['viewer'] }, { passkeys: { requireForAdmin: true } })
  const off = studio({ roles: ['viewer'] }, { passkeys: true })
  const policy = accessRequestPolicyOf(on)!

  test('where admins need a passkey, an approver administers requests from a session opened with one', () => {
    for (const signInMethod of ['passkey', 'desktop']) {
      expect(administersAccessRequests(policy, { role: 'admin', signInMethod }, on)).toBe(true)
    }
    for (const signInMethod of [undefined, null, 'sso:entra-id']) {
      expect(administersAccessRequests(policy, { role: 'admin', signInMethod }, on)).toBe(false)
    }
    expect(administersAccessRequests(policy, { role: 'member', signInMethod: 'passkey' }, on)).toBe(
      false
    )
  })

  test('elsewhere her role alone says so', () => {
    expect(administersAccessRequests(policy, { role: 'admin', signInMethod: undefined }, off)).toBe(
      true
    )
  })
})

describe('readAccessRequest', () => {
  const app = studio(
    { roles: ['viewer', 'member'], kinds: ['invite', 'role'] },
    {
      allowedEmailDomains: ['studio.example'],
    }
  )
  const policy = accessRequestPolicyOf(app)!
  const read = (body: Record<string, unknown>, callerRole = 'member') =>
    readAccessRequest(body, policy, { app, callerRole })

  test('reads an invitation request, its address lower-cased and its note as text', () => {
    expect(
      read({
        kind: 'invite',
        role: 'viewer',
        email: ' Margaux@Studio.Example ',
        note: ' <b>hi</b> ',
      })
    ).toEqual({
      ok: true,
      draft: { kind: 'invite', role: 'viewer', email: 'margaux@studio.example', note: '<b>hi</b>' },
    })
  })

  test('refuses what the app does not accept', () => {
    const refusals = [
      read({ kind: 'grant', role: 'viewer' }),
      read({ kind: 'invite', role: 'admin', email: 'a@studio.example' }),
      read({ kind: 'invite', role: 'viewer', email: 'a@elsewhere.example' }),
      read({ kind: 'invite', role: 'viewer', email: 'not an address' }),
      read({ kind: 'role', role: 'member' }),
      read({ kind: 'role', role: 'viewer', note: 'x'.repeat(501) }),
    ]
    for (const refusal of refusals) expect(refusal.ok).toBe(false)
  })

  test('judges the address by the invitation checks themselves, the unreachable one first', () => {
    // A domain written with the Kelvin sign is outside every list for the
    // canonical check alone: a restated comparison would let it through.
    expect(read({ kind: 'invite', role: 'viewer', email: 'a@studio.e\u212Aample' }).ok).toBe(false)
    expect(read({ kind: 'invite', role: 'viewer', email: 'a@studio.invalid' })).toEqual({
      ok: false,
      message: UNREACHABLE_ADDRESS_MESSAGE,
    })
    const unlisted = studio({ roles: ['viewer'] })
    expect(
      readAccessRequest(
        { kind: 'invite', role: 'viewer', email: 'a@studio.invalid' },
        accessRequestPolicyOf(unlisted)!,
        { app: unlisted, callerRole: 'member' }
      )
    ).toEqual({ ok: false, message: UNREACHABLE_ADDRESS_MESSAGE })
  })

  test('refuses a kind the app does not take', () => {
    const inviteOnly = studio({ roles: ['viewer'], kinds: ['invite'] })
    const reading = readAccessRequest(
      { kind: 'role', role: 'viewer' },
      accessRequestPolicyOf(inviteOnly)!,
      { app: inviteOnly, callerRole: 'member' }
    )
    expect(reading).toEqual({
      ok: false,
      message: 'This app does not accept requests of the kind "role".',
    })
  })
})

describe('accessRequestExpired', () => {
  test('a request lasts thirty days', () => {
    const now = Date.parse('2026-11-11T12:00:00Z')
    expect(accessRequestExpired(new Date(now - ACCESS_REQUEST_LIFETIME_MS + 1000), now)).toBe(false)
    expect(accessRequestExpired(new Date(now - ACCESS_REQUEST_LIFETIME_MS), now)).toBe(true)
  })
})

describe('addressBoundKey', () => {
  test('counts each requester apart for one address, in any letter case', () => {
    expect(addressBoundKey('leo', 'Margaux@Client.example')).toBe(
      addressBoundKey('leo', 'margaux@client.example')
    )
    expect(addressBoundKey('leo', 'margaux@client.example')).not.toBe(
      addressBoundKey('camille', 'margaux@client.example')
    )
  })
})

describe('decidesOwnRequest', () => {
  test('the requester herself never decides her own request', () => {
    expect(decidesOwnRequest({ requesterId: 'nadia' }, 'nadia')).toBe(true)
    expect(decidesOwnRequest({ requesterId: 'leo' }, 'nadia')).toBe(false)
  })
})

describe('readAccessRequest, address length', () => {
  test('refuses an invitation address longer than 254 characters', () => {
    const app = studio({ roles: ['viewer', 'member'], kinds: ['invite', 'role'] })
    const policy = accessRequestPolicyOf(app)!
    const email = `${'a'.repeat(250)}@studio.example`
    expect(
      readAccessRequest({ kind: 'invite', role: 'viewer', email }, policy, {
        app,
        callerRole: 'member',
      }).ok
    ).toBe(false)
  })
})
