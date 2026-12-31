/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  eraseOrganizationResponseSchema,
  organizationErasureRefusalReasons,
  organizationErasureRefusalResponseSchema,
  organizationOwnerUnknownResponseSchema,
  passkeyNeededResponseSchema,
  recordOrganizationNamesSchema,
  staffOrganizationMembersResponseSchema,
  staffOrganizationResponseSchema,
} from './staff-organizations'

const accepts = (schema: Schema.Codec<unknown, unknown>, value: unknown): boolean =>
  Schema.is(schema)(value)

/** A page holding `members`, of one in all. */
const page = (members: readonly unknown[]) => ({ members, total: 1 })

const refusal = { success: false, message: 'It is open: close it first', code: 'CONFLICT' }

describe('one organisation, for staff', () => {
  const organization = {
    id: 'org_1',
    name: 'Brindle Joinery',
    status: 'open',
    memberCount: 6,
    memberCountLabel: '6 people',
    owners: ['nora@brindle.example'],
    createdAt: '2026-03-12T09:00:00.000Z',
    closedAt: null,
    recordId: '14',
    nameLabel: 'Brindle Joinery',
    statusLabel: 'Open',
    ownerCount: 1,
    ownersLabel: 'nora@brindle.example',
  }

  test('says where it stands, with the record describing it or none', () => {
    const record = { table: 'customers', id: '14', title: 'Brindle Joinery Ltd' }
    expect(
      accepts(staffOrganizationResponseSchema, { organization: { ...organization, record } })
    ).toBe(true)
    const erased = { ...organization, name: null, status: 'erased', recordId: null, record: null }
    expect(accepts(staffOrganizationResponseSchema, { organization: erased })).toBe(true)
    expect(accepts(staffOrganizationResponseSchema, { organization })).toBe(false)
  })
})

describe('its people, for staff', () => {
  const person = {
    id: 'mem_1',
    userId: 'usr_1',
    name: null,
    email: 'hugo@ruston.example',
    role: 'member',
    joinedAt: '2026-06-19T09:00:00.000Z',
  }

  test('say what to call each one, and whether staff may make her its owner', () => {
    const read = { ...person, nameLabel: 'hugo@ruston.example', mayBecomeOwner: true }
    expect(accepts(staffOrganizationMembersResponseSchema, page([read]))).toBe(true)
    expect(accepts(staffOrganizationMembersResponseSchema, page([person]))).toBe(false)
    expect(
      accepts(staffOrganizationMembersResponseSchema, page([{ ...read, nameLabel: '' }]))
    ).toBe(false)
  })
})

describe('ending one', () => {
  test('answers that it is erased, and nothing in between', () => {
    expect(accepts(eraseOrganizationResponseSchema, { status: 'erased' })).toBe(true)
    expect(accepts(eraseOrganizationResponseSchema, { status: 'erasing' })).toBe(false)
  })

  test('is refused with a word for each case', () => {
    for (const reason of organizationErasureRefusalReasons) {
      expect(accepts(organizationErasureRefusalResponseSchema, { ...refusal, reason })).toBe(true)
    }
    expect(accepts(organizationErasureRefusalResponseSchema, refusal)).toBe(false)
  })

  test('asks for the passkey, and an opening for an account', () => {
    const passkey = { ...refusal, code: 'FORBIDDEN', reason: 'passkey-needed' }
    expect(accepts(passkeyNeededResponseSchema, passkey)).toBe(true)
    const errors = [{ field: 'owner', message: 'No account has this address' }]
    const unknown = { ...refusal, code: 'BAD_REQUEST', reason: 'no-account', errors }
    expect(accepts(organizationOwnerUnknownResponseSchema, unknown)).toBe(true)
    expect(accepts(organizationOwnerUnknownResponseSchema, { ...passkey, errors })).toBe(false)
  })

  test('says an address without an account under the field that holds it', () => {
    const unknown = { ...refusal, code: 'BAD_REQUEST', reason: 'no-account' }
    const said = (errors: unknown) =>
      accepts(organizationOwnerUnknownResponseSchema, { ...unknown, errors })
    expect(said([{ field: 'owner', message: unknown.message }])).toBe(true)
    expect(said([{ field: 'owner' }])).toBe(false)
    expect(said('owner')).toBe(false)
    expect(accepts(organizationOwnerUnknownResponseSchema, unknown)).toBe(false)
  })
})

describe('the names beside a page of records', () => {
  test('are read by id, and none is given for an erased one', () => {
    const names = { org_1: 'Brindle Joinery', org_9: null }
    expect(accepts(recordOrganizationNamesSchema, names)).toBe(true)
    expect(accepts(recordOrganizationNamesSchema, { org_1: 4 })).toBe(false)
  })
})
