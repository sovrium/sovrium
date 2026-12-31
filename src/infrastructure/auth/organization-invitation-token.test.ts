/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  organizationInvitationToken,
  provesOrganizationInvitation,
} from './organization-invitation-token'

describe('the token of an organisation invitation', () => {
  test('proves the message of its own invitation, and of no other', () => {
    const token = organizationInvitationToken('first')
    expect(token).toMatch(/^[\w-]{43}$/)
    expect(provesOrganizationInvitation('first', token)).toBe(true)
    expect(provesOrganizationInvitation('second', token)).toBe(false)
  })

  test('is not the invitation id, nor anything shorter', () => {
    const token = organizationInvitationToken('first')
    expect(provesOrganizationInvitation('first', 'first')).toBe(false)
    expect(provesOrganizationInvitation('first', '')).toBe(false)
    expect(provesOrganizationInvitation('first', token.slice(0, -4))).toBe(false)
  })
})
