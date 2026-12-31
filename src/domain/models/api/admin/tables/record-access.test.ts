/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { recordAccessResponseSchema } from './record-access'

const decode = Schema.decodeUnknownSync(recordAccessResponseSchema)

const member = {
  role: 'member',
  read: 'depends',
  update: 'depends',
  delete: 'no',
  readableFields: ['title', 'owner'],
  writableFields: ['title'],
  condition: 'only when owner is the reader',
}

describe('recordAccessResponseSchema', () => {
  test('accepts a role matrix and a grant row', () => {
    const result = decode({
      table: 'projects',
      recordId: '7',
      roles: [member],
      grants: [
        {
          userName: 'Ada Lovelace',
          userEmail: 'ada@example.com',
          role: 'viewer',
          read: 'yes',
          update: 'no',
          delete: 'no',
          readableFields: ['title'],
          writableFields: [],
        },
      ],
    })
    expect(result.roles[0]?.condition).toBe('only when owner is the reader')
    expect(result.grants[0]).not.toHaveProperty('condition')
  })

  test('refuses a verdict outside yes, no and depends', () => {
    expect(() =>
      decode({
        table: 'projects',
        recordId: '7',
        roles: [{ ...member, read: 'maybe' }],
        grants: [],
      })
    ).toThrow()
  })
})
