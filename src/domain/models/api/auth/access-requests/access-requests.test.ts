/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  accessRequestDecidedSchema,
  accessRequestListSchema,
  makeAccessRequestBodySchema,
} from './access-requests'

describe('access-request wire schemas', () => {
  test('a body is any object; the rules judge its fields', () => {
    expect(Schema.decodeSync(makeAccessRequestBodySchema)({ kind: 'invite', role: 1 })).toEqual({
      kind: 'invite',
      role: 1,
    })
    expect(() => Schema.decodeUnknownSync(makeAccessRequestBodySchema)('invite')).toThrow()
  })

  test('a list carries pending requests, a decision its outcome', () => {
    const item = {
      id: 'r1',
      kind: 'role',
      role: 'member',
      requesterId: 'u1',
      createdAt: '2026-11-11T08:00:00.000Z',
      expiresAt: '2026-12-11T08:00:00.000Z',
    }
    expect(Schema.decodeUnknownSync(accessRequestListSchema)({ items: [item] }).items).toHaveLength(
      1
    )
    expect(() =>
      Schema.decodeUnknownSync(accessRequestDecidedSchema)({ decision: 'maybe' })
    ).toThrow()
  })
})
