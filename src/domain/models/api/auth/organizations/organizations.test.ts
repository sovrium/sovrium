/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  acceptOrganizationInvitationRequestSchema,
  changeMemberRoleRequestSchema,
  closeOrganizationRequestSchema,
  closeOrganizationResponseSchema,
  createOrganizationRequestSchema,
  inviteMemberRequestSchema,
  myOrganizationsResponseSchema,
  organizationApiKeysResponseSchema,
  organizationInvitationsResponseSchema,
  organizationMembersResponseSchema,
  organizationResponseSchema,
  renameOrganizationRequestSchema,
  setActiveOrganizationRequestSchema,
  staffOrganizationSchema,
  staffOrganizationsOrderSchema,
  staffOrganizationsResponseSchema,
  staffOrganizationsSortFields,
  staffOrganizationsSortSchema,
} from './organizations'

const accepts = (schema: Schema.Codec<unknown, unknown>, value: unknown): boolean =>
  Schema.is(schema)(value)

const at = '2026-12-23T09:00:00.000Z'
const lina = { id: 'org_7f2c', name: 'Lina Studio', role: 'owner' }

describe('organisations of the caller', () => {
  test('are listed with her role, or none at all', () => {
    const answer = { organizations: [lina], active: 'org_7f2c', canCreate: false }
    expect(accepts(myOrganizationsResponseSchema, answer)).toBe(true)
    expect(
      accepts(myOrganizationsResponseSchema, { organizations: [], active: null, canCreate: true })
    ).toBe(true)
    const admin = { ...answer, organizations: [{ ...lina, role: 'admin' }] }
    expect(accepts(myOrganizationsResponseSchema, admin)).toBe(false)
  })

  test('are opened with a name, the values of their record and, by staff, an owner', () => {
    const request = {
      name: 'Lina Studio',
      record: { legal_name: 'Lina SARL' },
      owner: 'lina@example.com',
    }
    expect(accepts(createOrganizationRequestSchema, { name: 'Lina Studio' })).toBe(true)
    expect(accepts(createOrganizationRequestSchema, request)).toBe(true)
    expect(accepts(createOrganizationRequestSchema, { name: '' })).toBe(false)
    expect(accepts(renameOrganizationRequestSchema, { name: 'x'.repeat(101) })).toBe(false)
    expect(accepts(organizationResponseSchema, { organization: lina })).toBe(true)
  })

  test('are chosen and closed by name', () => {
    expect(accepts(setActiveOrganizationRequestSchema, { organization: 'org_7f2c' })).toBe(true)
    expect(accepts(setActiveOrganizationRequestSchema, {})).toBe(false)
    expect(accepts(closeOrganizationRequestSchema, { name: 'Lina Studio' })).toBe(true)
    expect(accepts(closeOrganizationRequestSchema, {})).toBe(false)
    expect(accepts(closeOrganizationResponseSchema, { closedAt: at })).toBe(true)
  })
})

describe('people of an organisation', () => {
  test('are a page and the true total', () => {
    const member = {
      id: 'm1',
      userId: 'u1',
      name: null,
      email: 'max@example.com',
      role: 'member',
      joinedAt: at,
    }
    expect(accepts(organizationMembersResponseSchema, { members: [member], total: 41 })).toBe(true)
    expect(accepts(organizationMembersResponseSchema, { members: [member] })).toBe(false)
  })

  test('hold one of two roles', () => {
    for (const role of ['owner', 'member']) {
      expect(accepts(changeMemberRoleRequestSchema, { role })).toBe(true)
      expect(accepts(inviteMemberRequestSchema, { email: 'max@example.com', role })).toBe(true)
    }
    expect(accepts(changeMemberRoleRequestSchema, { role: 'admin' })).toBe(false)
    expect(accepts(inviteMemberRequestSchema, { email: 'max@example.com' })).toBe(false)
  })

  test('are invited, and the invitations waiting are listed', () => {
    const invitation = { id: 'i1', email: 'max@example.com', role: 'member', expiresAt: at }
    expect(accepts(organizationInvitationsResponseSchema, { invitations: [invitation] })).toBe(true)
  })

  test('accept with nothing when signed in, or with what opens an account', () => {
    const opens = { token: 'v1.4f2a', password: 'Harbour-lamp-41', name: 'Léa Martin' }
    for (const body of [{}, { token: 'v1.4f2a' }, opens]) {
      expect(accepts(acceptOrganizationInvitationRequestSchema, body)).toBe(true)
    }
    expect(accepts(acceptOrganizationInvitationRequestSchema, { password: 41 })).toBe(false)
    expect(accepts(acceptOrganizationInvitationRequestSchema, { password: 'a'.repeat(1025) })).toBe(
      false
    )
  })

  test('hold keys the owner sees with their limits', () => {
    const key = {
      id: 'k1',
      name: 'deploy',
      holder: 'max@example.com',
      scope: { access: 'full', surfaces: ['api'], organization: 'org_7f2c', automations: ['push'] },
      createdAt: at,
      lastUsedAt: null,
    }
    expect(accepts(organizationApiKeysResponseSchema, { apiKeys: [key] })).toBe(true)
  })
})

const pageHolding = (organization: object) => ({ organizations: [organization], total: 1 })

describe('organisations seen by staff', () => {
  test('are open, closed or erased', () => {
    const row = {
      id: 'org_7f2c',
      name: 'Lina Studio',
      status: 'open',
      memberCount: 2,
      memberCountLabel: '2 people',
      owners: ['lina@example.com'],
      createdAt: at,
      closedAt: null,
      recordId: '7',
      nameLabel: 'Lina Studio',
      statusLabel: 'Open',
      ownerCount: 1,
      ownersLabel: 'lina@example.com',
    }
    const page = (more: object) => ({ organizations: [{ ...row, ...more }], total: 1 })
    expect(accepts(staffOrganizationsResponseSchema, page({}))).toBe(true)
    expect(
      accepts(staffOrganizationsResponseSchema, page({ status: 'closed', closedAt: at }))
    ).toBe(true)
    expect(
      accepts(
        staffOrganizationsResponseSchema,
        page({
          ...{ status: 'erased', name: null, memberCount: 0, owners: [], ownerCount: 0 },
          ...{ nameLabel: 'Name erased', statusLabel: 'Erased', ownersLabel: '' },
        })
      )
    ).toBe(true)
    expect(accepts(staffOrganizationsResponseSchema, page({ status: 'paused' }))).toBe(false)
  })

  test('carry the words a list draws, each of them required', () => {
    const row = {
      ...{ id: 'org_7f2c', name: 'Lina Studio', status: 'open', memberCount: 2 },
      ...{ owners: ['lina@example.com', 'max@example.com'], createdAt: at, closedAt: null },
      recordId: null,
    }
    const words = {
      ...{ nameLabel: 'Lina Studio', statusLabel: 'Open', memberCountLabel: '2 people' },
      ...{ ownerCount: 2, ownersLabel: 'lina@example.com, 1 more' },
    }
    expect(accepts(staffOrganizationsResponseSchema, pageHolding({ ...row, ...words }))).toBe(true)
    for (const word of Object.keys(words)) {
      const without = Object.fromEntries(Object.entries(words).filter(([key]) => key !== word))
      expect(accepts(staffOrganizationsResponseSchema, pageHolding({ ...row, ...without }))).toBe(
        false
      )
    }
    // Nameless is a word of its own, never an empty cell
    expect(
      accepts(staffOrganizationsResponseSchema, pageHolding({ ...row, ...words, nameLabel: '' }))
    ).toBe(false)
  })

  test('are ordered by a name or a date, ascending unless told', () => {
    const query = Schema.decodeUnknownSync(
      Schema.Struct({ sort: staffOrganizationsSortSchema, order: staffOrganizationsOrderSchema })
    )
    expect(query({})).toEqual({ order: 'asc' })
    for (const sort of ['nameLabel', 'createdAt', 'closedAt'] as const) {
      expect(query({ sort, order: 'desc' })).toEqual({ sort, order: 'desc' })
    }
    for (const refused of ['ownersLabel', 'memberCount', 'status', 'name', '']) {
      expect(() => query({ sort: refused })).toThrow()
    }
    expect(() => query({ sort: 'createdAt', order: '' })).toThrow()
  })

  test('say what they can be ordered by, each a key of the rows', () => {
    const page = { organizations: [], total: 0 }
    expect(accepts(staffOrganizationsResponseSchema, page)).toBe(true)
    expect(
      accepts(staffOrganizationsResponseSchema, { ...page, sortKeys: staffOrganizationsSortFields })
    ).toBe(true)
    expect(accepts(staffOrganizationsResponseSchema, { ...page, sortKeys: 'nameLabel' })).toBe(
      false
    )
    expect(Object.keys(staffOrganizationSchema.fields)).toEqual(
      expect.arrayContaining([...staffOrganizationsSortFields])
    )
  })
})
