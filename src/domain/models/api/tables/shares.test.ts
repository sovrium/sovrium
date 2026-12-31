/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  createRecordShareRequestSchema,
  receivedRecordShareListResponseSchema,
  recordShareErrorCodeSchema,
  recordShareLevelSchema,
  recordShareListResponseSchema,
} from './shares'

const share = {
  id: '4f0c2a1e-8d6b-4c3a-9e2f-7b1d5a6c8e90',
  recipient: { kind: 'user', email: 'ines.moreau@atelier-nord.example', name: 'Inès Moreau' },
  level: 'comment',
  expiresAt: null,
  sharedBy: { name: 'Hugo Lambert' },
  createdAt: '2026-11-16T09:30:00.000Z',
} as const

describe('recordShareListResponseSchema', () => {
  test('decodes a person share and a group share', () => {
    const decoded = Schema.decodeSync(recordShareListResponseSchema)({
      shares: [
        share,
        {
          ...share,
          id: '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d',
          recipient: { kind: 'group', name: 'finance' },
        },
      ],
      canShare: true,
    })
    expect(decoded.shares.map((s) => s.recipient.kind)).toEqual(['user', 'group'])
  })

  test('says, share by share, whether the caller may change its level', () => {
    const decoded = Schema.decodeSync(recordShareListResponseSchema)({
      shares: [
        { ...share, canChange: true },
        { ...share, id: '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d', canChange: false },
      ],
      canShare: true,
    })
    expect(decoded.shares.map((s) => s.canChange)).toEqual([true, false])
    expect(() =>
      Schema.decodeUnknownSync(recordShareListResponseSchema)({
        shares: [{ ...share, canChange: 'yes' }],
        canShare: true,
      })
    ).toThrow()
  })

  test('carries the highest level the caller may give, one of the four', () => {
    const listed = { shares: [share], canShare: true }
    expect(
      Schema.decodeSync(recordShareListResponseSchema)({ ...listed, maxLevel: 'comment' }).maxLevel
    ).toBe('comment')
    expect(() =>
      Schema.decodeUnknownSync(recordShareListResponseSchema)({ ...listed, maxLevel: 'owner' })
    ).toThrow()
  })

  test('refuses a share whose end is not an instant in UTC', () => {
    expect(() =>
      Schema.decodeSync(recordShareListResponseSchema)({
        shares: [{ ...share, expiresAt: '31/12/2026' }],
        canShare: false,
      })
    ).toThrow()
  })
})

describe('recordShareLevelSchema', () => {
  test('knows exactly the four levels', () => {
    for (const level of ['view', 'comment', 'edit', 'full'] as const) {
      expect(Schema.decodeSync(recordShareLevelSchema)(level)).toBe(level)
    }
    expect(() => Schema.decodeUnknownSync(recordShareLevelSchema)('owner')).toThrow()
  })
})

describe('createRecordShareRequestSchema', () => {
  test('decodes a share to an address with an end date', () => {
    const decoded = Schema.decodeSync(createRecordShareRequestSchema)({
      email: 'Ines.Moreau@atelier-nord.example',
      level: 'view',
      expiresAt: '2026-12-31T23:00:00.000Z',
    })
    expect(decoded.level).toBe('view')
  })

  test('refuses a page that is not a path', () => {
    expect(() =>
      Schema.decodeSync(createRecordShareRequestSchema)({
        group: 'finance',
        level: 'edit',
        page: 'https://elsewhere.example/',
      })
    ).toThrow()
  })
})

describe('receivedRecordShareListResponseSchema', () => {
  test('decodes the shares naming the caller', () => {
    const decoded = Schema.decodeSync(receivedRecordShareListResponseSchema)({
      shares: [
        {
          table: 'budgets',
          recordId: '12',
          label: 'Spring fair 2027',
          level: 'edit',
          sharedBy: { name: 'Hugo Lambert' },
          expiresAt: null,
        },
      ],
    })
    expect(decoded.shares[0]?.label).toBe('Spring fair 2027')
  })
})

describe('recordShareErrorCodeSchema', () => {
  test('names the five refusals', () => {
    expect(recordShareErrorCodeSchema.literals).toEqual([
      'share_recipient_unknown',
      'share_recipient_self',
      'share_level_too_high',
      'share_expiry_invalid',
      'share_limit_reached',
    ])
  })
})
