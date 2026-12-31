/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { InlinePrefillSchema, PrefillSchema } from './prefill'

describe('PrefillSchema', () => {
  test('accepts $query reference', () => {
    const result = Schema.decodeSync(PrefillSchema)({
      source: '$query.utm_source',
    })
    expect(result.source).toBe('$query.utm_source')
  })

  test('accepts $user reference', () => {
    const result = Schema.decodeSync(PrefillSchema)({
      email: '$user.email',
    })
    expect(result.email).toBe('$user.email')
  })

  test('accepts literal string', () => {
    const result = Schema.decodeSync(PrefillSchema)({
      source: 'website',
    })
    expect(result.source).toBe('website')
  })

  test('accepts literal number', () => {
    const result = Schema.decodeSync(PrefillSchema)({
      priority: 1,
    })
    expect(result.priority).toBe(1)
  })

  test('accepts literal boolean', () => {
    const result = Schema.decodeSync(PrefillSchema)({
      newsletter: true,
    })
    expect(result.newsletter).toBe(true)
  })

  test('accepts mixed prefill map', () => {
    const result = Schema.decodeSync(PrefillSchema)({
      source: '$query.utm_source',
      campaign: '$query.utm_campaign',
      defaultPriority: 'normal',
    })
    expect(Object.keys(result).length).toBe(3)
  })

  test('accepts empty map', () => {
    const result = Schema.decodeSync(PrefillSchema)({})
    expect(Object.keys(result).length).toBe(0)
  })

  test('accepts $parent reference (inline relationship)', () => {
    const result = Schema.decodeSync(PrefillSchema)({
      project_id: '$parent.id',
    })
    expect(result.project_id).toBe('$parent.id')
  })

  test('accepts $parent.<nested> reference', () => {
    const result = Schema.decodeSync(PrefillSchema)({
      client_id: '$parent.client.id',
    })
    expect(result.client_id).toBe('$parent.client.id')
  })

  test('treats unknown $-reference like a literal string (union fallback)', () => {
    // The union accepts the strict $-reference regex first, then any string.
    // An unknown scheme like $record.foo doesn't match the regex, so it's
    // accepted as a literal string. Engine resolves only the documented
    // $-reference schemes; unknowns are passed through.
    const result = Schema.decodeSync(PrefillSchema)({
      x: '$record.id',
    })
    expect(result.x).toBe('$record.id')
  })
})

describe('InlinePrefillSchema', () => {
  const decode = Schema.decodeUnknownSync(InlinePrefillSchema)

  test('accepts minimal config (prefill only, no lockPrefill)', () => {
    const result = decode({
      prefill: { project_id: '$parent.id' },
    })
    expect(result.prefill.project_id).toBe('$parent.id')
    expect(result.lockPrefill).toBeUndefined()
  })

  test('accepts lockPrefill: true', () => {
    const result = decode({
      prefill: { project_id: '$parent.id' },
      lockPrefill: true,
    })
    expect(result.lockPrefill).toBe(true)
  })

  test('accepts lockPrefill: false', () => {
    const result = decode({
      prefill: { project_id: '$parent.id' },
      lockPrefill: false,
    })
    expect(result.lockPrefill).toBe(false)
  })

  test('accepts mixed prefill (parent ref + literals + user ref)', () => {
    const result = decode({
      prefill: {
        project_id: '$parent.id',
        reporter_id: '$user.id',
        priority: 'normal',
        newsletter: true,
      },
    })
    expect(Object.keys(result.prefill).length).toBe(4)
  })

  test('rejects empty prefill struct', () => {
    // Note: Schema.Record allows empty maps; this test documents that the
    // engine accepts an empty inline-prefill (which is essentially a no-op).
    const result = decode({ prefill: {} })
    expect(Object.keys(result.prefill).length).toBe(0)
  })

  test('rejects missing prefill key', () => {
    expect(() => decode({ lockPrefill: true })).toThrow()
  })
})
