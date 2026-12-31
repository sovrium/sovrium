/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { organizationInvitationPath } from './organization-invitation-link-service'

describe('organizationInvitationPath', () => {
  test('names the invitation and carries its token', () => {
    expect(organizationInvitationPath('inv1', 'tok-en_1')).toBe(
      '/join-organization?invitation=inv1&token=tok-en_1'
    )
  })

  test('encodes each value once', () => {
    const { searchParams } = new URL(organizationInvitationPath('a&b', 'c=d'), 'https://app.test')
    expect(searchParams.get('invitation')).toBe('a&b')
    expect(searchParams.get('token')).toBe('c=d')
  })
})
