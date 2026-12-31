/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { guestPlaceholderAddress } from '@/domain/models/app/auth/anonymous-sign-in-service'
import {
  buildGuestAddressAnswersPlugin,
  withReadableAccountAddresses,
} from './guest-address-answers'

const PLACEHOLDER = guestPlaceholderAddress('7f3a')
const account = (email: string) => ({ id: 'u1', email, emailVerified: false, name: 'Guest' })

// The organization plugin answers a member's account as `{ id, name, email, image }`.
const memberUser = (email: string) => ({ id: 'u1', name: 'Guest', email, image: null })
const member = (email: string) => ({
  id: 'm1',
  organizationId: 'o1',
  userId: 'u1',
  role: 'member',
  createdAt: '2026-11-11T00:00:00.000Z',
  user: memberUser(email),
})
const emailOf = (value: unknown): unknown =>
  (value as { readonly user: { readonly email: unknown } }).user.email

describe("the auth library's answers about accounts", () => {
  test('read an account without an address with a null email, wherever the answer holds it', () => {
    const answer = {
      session: { id: 's1', token: 't' },
      user: account(PLACEHOLDER),
      users: [account(PLACEHOLDER), account('maelle@boite-a-recettes.example')],
      members: [{ id: 'm1', user: account(PLACEHOLDER) }],
    }
    const read = withReadableAccountAddresses(answer) as {
      readonly user: { readonly email: string | null }
      readonly users: readonly { readonly email: string | null }[]
      readonly members: readonly { readonly user: { readonly email: string | null } }[]
    }
    expect(read.user.email).toBeNull()
    expect(read.users.map((user) => user.email)).toEqual([null, 'maelle@boite-a-recettes.example'])
    expect(read.members[0]?.user.email).toBeNull()
  })

  test('hand an answer with no such account back untouched, the same reference', () => {
    const answer = { user: account('odile@boite-a-recettes.example'), status: true }
    expect(withReadableAccountAddresses(answer)).toBe(answer)
  })

  test('never rewrite text that is not an address', () => {
    // A typed note keeps its words, and a real address stays as it is.
    const answer = { note: PLACEHOLDER, invitation: { id: 'i1', email: 'odile@example.com' } }
    expect(withReadableAccountAddresses(answer)).toBe(answer)
  })

  test('read no placeholder in the members list', () => {
    const answer = { members: [member(PLACEHOLDER), member('odile@example.com')], total: 2 }
    const read = withReadableAccountAddresses(answer) as { readonly members: readonly unknown[] }
    expect(read.members.map(emailOf)).toEqual([null, 'odile@example.com'])
  })

  test('read no placeholder in the full organization', () => {
    const answer = { id: 'o1', name: 'Org', members: [member(PLACEHOLDER)], invitations: [] }
    const read = withReadableAccountAddresses(answer) as { readonly members: readonly unknown[] }
    expect(emailOf(read.members[0])).toBeNull()
  })

  test('read no placeholder in the active member', () => {
    expect(emailOf(withReadableAccountAddresses(member(PLACEHOLDER)))).toBeNull()
  })

  test("read no placeholder in a member's new role", () => {
    const answer = { ...member(PLACEHOLDER), role: 'admin' }
    expect(emailOf(withReadableAccountAddresses(answer))).toBeNull()
  })

  test('is mounted only for an app that makes accounts without an address', () => {
    expect(buildGuestAddressAnswersPlugin(undefined)).toHaveLength(0)
    expect(
      buildGuestAddressAnswersPlugin({ auth: { strategies: [{ type: 'emailAndPassword' }] } })
    ).toHaveLength(0)
    expect(
      buildGuestAddressAnswersPlugin({
        auth: { strategies: [{ type: 'anonymous', role: 'guest' }] },
      })
    ).toHaveLength(1)
  })
})
