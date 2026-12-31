/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  accountExportRecordShareMadeSchema,
  accountExportRecordShareReceivedSchema,
} from './record-shares'

describe('accountExportRecordShareMadeSchema', () => {
  test('decodes a share made to an address and one made to a group', () => {
    const base = {
      id: '4f0c2a1e-8d6b-4c3a-9e2f-7b1d5a6c8e90',
      table: 'budgets',
      recordId: '12',
      level: 'comment',
      createdAt: '2026-11-16T09:30:00.000Z',
      updatedAt: '2026-11-16T09:30:00.000Z',
      expiresAt: null,
    } as const
    const decode = Schema.decodeSync(accountExportRecordShareMadeSchema)
    expect(
      decode({ ...base, recipient: { kind: 'user', email: 'ines.moreau@atelier-nord.example' } })
        .recipient
    ).toEqual({ kind: 'user', email: 'ines.moreau@atelier-nord.example' })
    expect(decode({ ...base, recipient: { kind: 'group', name: 'finance' } }).recipient.kind).toBe(
      'group'
    )
  })
})

describe('accountExportRecordShareReceivedSchema', () => {
  test('names no one but the record', () => {
    const decoded = Schema.decodeSync(accountExportRecordShareReceivedSchema)({
      id: '4f0c2a1e-8d6b-4c3a-9e2f-7b1d5a6c8e90',
      table: 'budgets',
      recordId: '12',
      level: 'view',
      createdAt: '2026-11-16T09:30:00.000Z',
      expiresAt: '2026-12-16T09:30:00.000Z',
    })
    expect(Object.keys(decoded).toSorted()).toEqual([
      'createdAt',
      'expiresAt',
      'id',
      'level',
      'recordId',
      'table',
    ])
  })
})
