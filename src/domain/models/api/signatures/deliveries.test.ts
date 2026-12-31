/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { deliveredFileSchema, deliveryTokenSchema } from './deliveries'

describe('deliveredFileSchema', () => {
  test('opens the signed document and the proof, nothing else', () => {
    expect(Schema.is(deliveredFileSchema)('signed.pdf')).toBe(true)
    expect(Schema.is(deliveredFileSchema)('proof.pdf')).toBe(true)
    expect(Schema.is(deliveredFileSchema)('evidence.json')).toBe(false)
    expect(Schema.is(deliveredFileSchema)('../frozen.pdf')).toBe(false)
  })
})

describe('deliveryTokenSchema', () => {
  test('accepts the 43 base64url characters a link token is', () => {
    expect(Schema.is(deliveryTokenSchema)('a'.repeat(43))).toBe(true)
    expect(Schema.is(deliveryTokenSchema)('A_-0'.repeat(10) + 'abc')).toBe(true)
  })

  test('refuses any other shape before anything is looked up', () => {
    expect(Schema.is(deliveryTokenSchema)('1')).toBe(false)
    expect(Schema.is(deliveryTokenSchema)('a'.repeat(44))).toBe(false)
    expect(Schema.is(deliveryTokenSchema)(`${'a'.repeat(42)}/`)).toBe(false)
  })
})
