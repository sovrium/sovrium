/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  accountDeletionRefusalResponseSchema,
  organizationApiKeysQuerySchema,
  organizationHeldApiKeysResponseSchema,
  organizationPeopleResponseSchema,
  organizationRefusalReasons,
  organizationRefusalResponseSchema,
  sentInvitationResponseSchema,
  waitingInvitationsResponseSchema,
  workInOrganizationRefusalResponseSchema,
  workInOrganizationRequestSchema,
  workInOrganizationResponseSchema,
} from './organization-blocks'

const accepts = (schema: Schema.Codec<unknown, unknown>, value: unknown): boolean =>
  Schema.is(schema)(value)

const at = '2026-12-24T09:00:00.000Z'
const refusal = { success: false, message: 'Brindle Joinery is full', code: 'CONFLICT' }

describe('the switcher', () => {
  test('sends the page she is on, and is told the one to open', () => {
    const organization = { id: 'org_7f2c', name: 'Brindle Joinery', role: 'owner' }
    expect(
      accepts(workInOrganizationRequestSchema, { organization: 'org_7f2c', page: '/jobs' })
    ).toBe(true)
    expect(accepts(workInOrganizationRequestSchema, { organization: 'org_7f2c' })).toBe(true)
    expect(accepts(workInOrganizationResponseSchema, { organization, opens: '/jobs' })).toBe(true)
  })

  test('names a page by its path, never by an address elsewhere', () => {
    const page = 'https://elsewhere.example/jobs'
    expect(accepts(workInOrganizationRequestSchema, { organization: 'org_7f2c', page })).toBe(false)
  })

  test('is refused with the word closed, or with none', () => {
    const absent = { success: false, message: 'Resource not found', code: 'NOT_FOUND' }
    expect(accepts(workInOrganizationRefusalResponseSchema, { ...absent, reason: 'closed' })).toBe(
      true
    )
    expect(accepts(workInOrganizationRefusalResponseSchema, absent)).toBe(true)
    expect(accepts(workInOrganizationRefusalResponseSchema, { ...absent, reason: 'removed' })).toBe(
      false
    )
  })
})

describe('the people', () => {
  const people = {
    members: [
      {
        id: 'mem_1',
        userId: 'usr_1',
        name: 'Nora Ellwood',
        email: 'nora@brindle.example',
        role: 'owner',
        joinedAt: at,
      },
    ],
    total: 6,
  }

  test('come with the number of invitations waiting for an owner, and without for a member', () => {
    expect(accepts(organizationPeopleResponseSchema, { ...people, waitingInvitations: 3 })).toBe(
      true
    )
    expect(accepts(organizationPeopleResponseSchema, people)).toBe(true)
    expect(accepts(organizationPeopleResponseSchema, { ...people, waitingInvitations: -1 })).toBe(
      false
    )
  })

  test('are followed by the invitations, a page at a time with the true total', () => {
    const invitations = [
      { id: 'inv_1', email: 'lena@brindle.example', role: 'member', expiresAt: at },
    ]
    expect(accepts(waitingInvitationsResponseSchema, { invitations, total: 3 })).toBe(true)
    expect(accepts(waitingInvitationsResponseSchema, { invitations })).toBe(false)
  })

  test('are invited with an answer that says whether the message left', () => {
    const invitation = { id: 'inv_1', email: 'lena@brindle.example', role: 'member', expiresAt: at }
    expect(accepts(sentInvitationResponseSchema, { ...invitation, mailed: true })).toBe(true)
    expect(accepts(sentInvitationResponseSchema, { ...invitation, mailed: false })).toBe(true)
    expect(accepts(sentInvitationResponseSchema, invitation)).toBe(false)
  })

  test('are refused a change with a word for each case', () => {
    for (const reason of organizationRefusalReasons) {
      expect(accepts(organizationRefusalResponseSchema, { ...refusal, reason })).toBe(true)
    }
    expect(accepts(organizationRefusalResponseSchema, { ...refusal, reason: 'other' })).toBe(false)
    expect(accepts(organizationRefusalResponseSchema, refusal)).toBe(false)
  })

  test('keep the account of a last owner, naming at least one organisation', () => {
    const last = { ...refusal, reason: 'last-owner' }
    const organizations = [{ id: 'org_7f2c', name: 'Brindle Joinery' }]
    expect(accepts(accountDeletionRefusalResponseSchema, { ...last, organizations })).toBe(true)
    expect(accepts(accountDeletionRefusalResponseSchema, { ...last, organizations: [] })).toBe(
      false
    )
  })
})

describe('the keys', () => {
  test('are asked for as hers or as everybody’s', () => {
    expect(accepts(organizationApiKeysQuerySchema, { holder: 'me' })).toBe(true)
    expect(accepts(organizationApiKeysQuerySchema, {})).toBe(true)
    expect(accepts(organizationApiKeysQuerySchema, { holder: 'usr_2' })).toBe(false)
  })

  test('name the person holding each one', () => {
    const key = {
      id: 'key_1',
      name: 'Night report',
      holder: 'otto@brindle.example',
      scope: { access: 'read', surfaces: ['api', 'mcp'] },
      createdAt: at,
      lastUsedAt: null,
    }
    const held = { apiKeys: [{ ...key, holderName: 'Otto Lind' }] }
    expect(accepts(organizationHeldApiKeysResponseSchema, held)).toBe(true)
    expect(accepts(organizationHeldApiKeysResponseSchema, { apiKeys: [key] })).toBe(false)
  })
})
