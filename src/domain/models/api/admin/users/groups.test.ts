/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { decodeOrThrow, decodeSafe } from '@/domain/kernel/config-parsing/decode'
import {
  adminGroupsResponseSchema,
  adminUserGroupsUpdateRequestSchema,
  adminUserGroupsUpdateResponseSchema,
} from './groups'

describe('adminGroupsResponseSchema', () => {
  test('accepts declared groups, with and without a description', () => {
    const body = {
      groups: [
        { name: 'coaching', label: 'Coaching' },
        { name: 'facilitation', label: 'Facilitation', description: 'Runs the workshops' },
      ],
      total: 2,
    }
    expect(decodeOrThrow(adminGroupsResponseSchema)(body)).toEqual(body)
  })

  test('requires the label — the picker shows it, so a row without one has nothing to show', () => {
    expect(
      decodeSafe(adminGroupsResponseSchema)({ groups: [{ name: 'coaching' }], total: 1 }).success
    ).toBe(false)
  })

  test('accepts an app that declares no group', () => {
    expect(decodeSafe(adminGroupsResponseSchema)({ groups: [], total: 0 }).success).toBe(true)
  })

  test('rejects a member list on a group row (strict) — this read never says who belongs', () => {
    expect(
      decodeSafe(adminGroupsResponseSchema)({
        groups: [{ name: 'facilitation', label: 'Facilitation', members: ['u1'] }],
        total: 1,
      }).success
    ).toBe(false)
  })
})

describe('adminUserGroupsUpdateRequestSchema', () => {
  test('accepts a set, including the empty set', () => {
    expect(
      decodeOrThrow(adminUserGroupsUpdateRequestSchema)({ groups: ['facilitation'] }).groups
    ).toEqual(['facilitation'])
    expect(decodeOrThrow(adminUserGroupsUpdateRequestSchema)({ groups: [] }).groups).toEqual([])
  })

  test('rejects a missing list, a non-string entry and an empty name', () => {
    expect(decodeSafe(adminUserGroupsUpdateRequestSchema)({}).success).toBe(false)
    expect(decodeSafe(adminUserGroupsUpdateRequestSchema)({ groups: [1] }).success).toBe(false)
    expect(decodeSafe(adminUserGroupsUpdateRequestSchema)({ groups: [''] }).success).toBe(false)
  })

  test('rejects an organizationId (strict) — the server resolves it', () => {
    expect(
      decodeSafe(adminUserGroupsUpdateRequestSchema)({
        groups: ['facilitation'],
        organizationId: 'org-1',
      }).success
    ).toBe(false)
  })
})

describe('adminUserGroupsUpdateResponseSchema', () => {
  test('accepts the diff the write reports', () => {
    const body = {
      userId: 'user-1',
      groups: ['coaching', 'facilitation'],
      added: ['facilitation'],
      removed: [],
    }
    expect(decodeOrThrow(adminUserGroupsUpdateResponseSchema)(body)).toEqual(body)
  })

  test('rejects a body without the diff', () => {
    expect(
      decodeSafe(adminUserGroupsUpdateResponseSchema)({ userId: 'user-1', groups: [] }).success
    ).toBe(false)
  })
})
