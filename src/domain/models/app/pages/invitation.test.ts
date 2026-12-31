/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { PageInvitationSchema } from './invitation'

const decode = Schema.decodeUnknownSync(PageInvitationSchema)

describe('PageInvitationSchema', () => {
  test('decodes the default token parameter and a renamed one', () => {
    expect(decode({})).toEqual({})
    expect(decode({ param: 'invite' })).toEqual({ param: 'invite' })
  })

  test('refuses an empty parameter name', () => {
    expect(() => decode({ param: '' })).toThrow('at ["param"]')
  })

  test('documents the three statuses the page can print, and no other', () => {
    const description = JSON.stringify(Schema.toJsonSchemaDocument(PageInvitationSchema))
    expect(description).toContain('status reads pending, expired or invalid')
    expect(description).not.toContain('accepted')
    expect(description).not.toContain('revoked')
  })
})
