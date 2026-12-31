/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { decodeOrThrow, decodeSafe } from '@/domain/kernel/config-parsing/decode'
import {
  designSystemSharesResponseSchema,
  designSystemShareMintResponseSchema,
  designSystemShareRevokeResponseSchema,
} from './shares'

const share = { id: '7c9e6679-7425-40de-944b-e07fc1f90ae7', createdAt: '2026-10-06T09:12:44.512Z' }

describe('designSystemSharesResponseSchema', () => {
  test('accepts the metadata-only body the route answers today', () => {
    const body = { items: [share], total: 1 }
    expect(decodeOrThrow(designSystemSharesResponseSchema)(body)).toEqual(body)
  })

  test('accepts the empty list', () => {
    expect(decodeOrThrow(designSystemSharesResponseSchema)({ items: [], total: 0 })).toEqual({
      items: [],
      total: 0,
    })
  })

  test('rejects a row carrying the share URL', () => {
    expect(
      decodeSafe(designSystemSharesResponseSchema)({
        items: [{ ...share, url: 'https://app.example.com/design-system/s/abc' }],
        total: 1,
      }).success
    ).toBe(false)
  })

  test('rejects a row carrying the plaintext token', () => {
    expect(
      decodeSafe(designSystemSharesResponseSchema)({
        items: [{ ...share, token: 'dss_live_abc' }],
        total: 1,
      }).success
    ).toBe(false)
  })

  test('rejects the bare array the route answered before the envelope', () => {
    expect(decodeSafe(designSystemSharesResponseSchema)([share]).success).toBe(false)
  })
})

describe('the share mutations', () => {
  test('a mint answers the one plaintext token', () => {
    const body = { ...share, token: 'tok', url: 'https://app.example.com/design/share/tok' }
    expect(JSON.stringify(decodeOrThrow(designSystemShareMintResponseSchema)(body))).toBe(
      JSON.stringify(body)
    )
  })

  test('a mint refuses a key it does not name', () => {
    const body = { ...share, token: 'tok', url: 'https://x.test', tokenHash: 'h' }
    expect(decodeSafe(designSystemShareMintResponseSchema)(body).success).toBe(false)
  })

  test('a revocation names the share', () => {
    const body = { success: true, id: share.id, revoked: true } as const
    expect(decodeOrThrow(designSystemShareRevokeResponseSchema)(body)).toEqual(body)
  })
})
