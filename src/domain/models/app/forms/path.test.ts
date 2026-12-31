/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { FormPathSchema } from './path'

describe('FormPathSchema', () => {
  test('accepts simple path', () => {
    expect(Schema.decodeSync(FormPathSchema)('/contact')).toBe('/contact')
  })

  test('accepts nested path', () => {
    expect(Schema.decodeSync(FormPathSchema)('/marketing/intake')).toBe('/marketing/intake')
  })

  test('accepts path with hyphens', () => {
    expect(Schema.decodeSync(FormPathSchema)('/lead-capture')).toBe('/lead-capture')
  })

  test('accepts path with mixed case', () => {
    expect(Schema.decodeSync(FormPathSchema)('/MyForm')).toBe('/MyForm')
  })

  test('rejects path without leading slash', () => {
    expect(() => Schema.decodeSync(FormPathSchema)('contact')).toThrow()
  })

  test('rejects empty path', () => {
    expect(() => Schema.decodeSync(FormPathSchema)('')).toThrow()
  })

  test('rejects single slash', () => {
    expect(() => Schema.decodeSync(FormPathSchema)('/')).toThrow()
  })

  test('rejects path with spaces', () => {
    expect(() => Schema.decodeSync(FormPathSchema)('/contact form')).toThrow()
  })

  test('rejects path with query string', () => {
    expect(() => Schema.decodeSync(FormPathSchema)('/contact?utm=x')).toThrow()
  })

  test('rejects reserved prefix /api/', () => {
    expect(() => Schema.decodeSync(FormPathSchema)('/api/contact')).toThrow(
      /reserved prefix.*\/api\//
    )
  })

  test('rejects reserved prefix /admin/', () => {
    expect(() => Schema.decodeSync(FormPathSchema)('/admin/users')).toThrow(
      /reserved prefix.*\/admin\//
    )
  })

  test('rejects reserved prefix /forms/', () => {
    expect(() => Schema.decodeSync(FormPathSchema)('/forms/intake')).toThrow(
      /reserved prefix.*\/forms\//
    )
  })

  test('rejects reserved prefix /auth/', () => {
    expect(() => Schema.decodeSync(FormPathSchema)('/auth/login')).toThrow(
      /reserved prefix.*\/auth\//
    )
  })

  test('accepts path that contains api but is not under /api/', () => {
    // /api-docs is fine; only /api/ (with trailing slash) is reserved.
    expect(Schema.decodeSync(FormPathSchema)('/api-docs')).toBe('/api-docs')
  })
})
