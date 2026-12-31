/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { FormNameSchema } from './name'

describe('FormNameSchema', () => {
  test('accepts simple kebab-case name', () => {
    expect(Schema.decodeSync(FormNameSchema)('contact')).toBe('contact')
  })

  test('accepts kebab-case with hyphens', () => {
    expect(Schema.decodeSync(FormNameSchema)('support-request')).toBe('support-request')
  })

  test('accepts name with digits', () => {
    expect(Schema.decodeSync(FormNameSchema)('lead-capture-2026')).toBe('lead-capture-2026')
  })

  test('rejects empty string', () => {
    expect(() => Schema.decodeSync(FormNameSchema)('')).toThrow()
  })

  test('rejects name starting with digit', () => {
    expect(() => Schema.decodeSync(FormNameSchema)('1form')).toThrow()
  })

  test('rejects name starting with hyphen', () => {
    expect(() => Schema.decodeSync(FormNameSchema)('-form')).toThrow()
  })

  test('rejects uppercase letters', () => {
    expect(() => Schema.decodeSync(FormNameSchema)('Contact')).toThrow()
  })

  test('rejects underscore', () => {
    expect(() => Schema.decodeSync(FormNameSchema)('contact_form')).toThrow()
  })

  test('rejects path-shaped value (HARD BREAK from old trigger semantics)', () => {
    expect(() => Schema.decodeSync(FormNameSchema)('/contact')).toThrow()
  })

  test('rejects name longer than 64 chars', () => {
    expect(() => Schema.decodeSync(FormNameSchema)('a'.repeat(65))).toThrow()
  })
})
