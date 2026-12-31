/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { recordHistoryEntrySchema } from './comments'
import { recordHistoryQuerySchema, restoreRecordVersionResponseSchema } from './record-versions'

describe('record version wire schemas', () => {
  test('a history entry carries its id, its name and what it restored, all optional', () => {
    const decode = Schema.decodeUnknownSync(recordHistoryEntrySchema)
    const bare = {
      action: 'update',
      createdAt: '2026-11-12T09:30:00.000Z',
      changes: { after: { title: 'Q4 plan' } },
      userName: 'Ines Duarte',
    } as const
    expect(decode(bare)).toEqual(bare)
    const restored = {
      ...bare,
      id: '6f1c2a9e-1d3b-4f3e-9a51-2b7c9e0d4f11',
      label: null,
      restoredFrom: 'c0a8012e-77aa-4c1b-8f0e-3d2a1b9c8e7f',
    } as const
    expect(decode(restored)).toEqual(restored)
  })

  test('a restore answers the record with the fields it wrote and left', () => {
    const answer = {
      id: '12',
      fields: { title: 'Q4 plan', status: 'draft' },
      createdAt: '2026-11-01T08:00:00.000Z',
      updatedAt: '2026-11-12T09:31:00.000Z',
      title: 'Q4 plan',
      status: 'draft',
      restoredFrom: 'c0a8012e-77aa-4c1b-8f0e-3d2a1b9c8e7f',
      restoredFields: ['title', 'status'],
      skippedFields: ['budget'],
    }
    expect(Schema.decodeSync(restoreRecordVersionResponseSchema)(answer)).toEqual(answer)
  })

  test('named takes true or false', () => {
    const decode = Schema.decodeUnknownSync(recordHistoryQuerySchema)
    expect(decode({ named: 'true' })).toEqual({ named: 'true' })
    expect(decode({})).toEqual({})
    expect(() => decode({ named: 'yes' })).toThrow()
  })
})
