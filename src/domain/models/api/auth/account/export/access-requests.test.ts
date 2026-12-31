/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { accountExportAccessRequestSchema } from './access-requests'

describe('accountExportAccessRequestSchema', () => {
  test('carries a pending request with the address and the note', () => {
    const request: unknown = {
      id: 'b1',
      kind: 'invite',
      role: 'viewer',
      email: 'margaux@example.com',
      note: 'Cliente du vitrail',
      createdAt: '2026-11-11T08:00:00.000Z',
    }
    expect(Schema.decodeUnknownSync(accountExportAccessRequestSchema)(request)).toEqual(
      request as never
    )
  })

  test('refuses a kind other than invite or role', () => {
    expect(() =>
      Schema.decodeUnknownSync(accountExportAccessRequestSchema)({
        id: 'b1',
        kind: 'grant',
        role: 'viewer',
        email: null,
        note: null,
        createdAt: '2026-11-11T08:00:00.000Z',
      })
    ).toThrow()
  })
})
