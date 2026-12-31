/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { tokenRequestRefusal } from './token-request-refusal-service'

describe('tokenRequestRefusal', () => {
  test('names a cross-origin redirect as such', () => {
    expect(
      tokenRequestRefusal('crm', 'token request', 'egress_invalid_url_cross-origin-redirect')
    ).toBe('connection crm: the token request was redirected to another origin and was not re-sent')
  })
  test('quotes any other refusal', () => {
    expect(tokenRequestRefusal('crm', 'token request', 'egress_blocked_private_address')).toBe(
      'connection crm: token request refused (egress_blocked_private_address)'
    )
  })
})
