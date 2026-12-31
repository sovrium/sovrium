/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { emailExportRequestSchema, emailExportResponseSchema } from './export'

const decode = (value: unknown) => Schema.decodeUnknownExit(emailExportRequestSchema)(value)._tag

describe('emailExportRequestSchema', () => {
  test('accepts one to ten single addresses, a format, a view and a message', () => {
    expect(decode({ to: ['ana@example.org'], format: 'csv' })).toBe('Success')
    expect(
      decode({
        to: Array.from({ length: 10 }, (_, n) => `guest${String(n)}@example.org`),
        format: 'xlsx',
        view: 'confirmed',
        message: 'Numbers for Saturday',
      })
    ).toBe('Success')
  })

  test('refuses no address, eleven, a line break, a list in one address, or a malformed one', () => {
    expect(decode({ to: [], format: 'csv' })).toBe('Failure')
    expect(
      decode({
        to: Array.from({ length: 11 }, (_, n) => `guest${String(n)}@example.org`),
        format: 'csv',
      })
    ).toBe('Failure')
    expect(decode({ to: ['a@example.org\r\nBcc: victim@example.org'], format: 'csv' })).toBe(
      'Failure'
    )
    expect(decode({ to: ['a@example.org, b@example.org'], format: 'csv' })).toBe('Failure')
    expect(decode({ to: ['not-an-address'], format: 'csv' })).toBe('Failure')
  })

  test('refuses another format and a message past 2,000 characters', () => {
    expect(decode({ to: ['a@example.org'], format: 'pdf' })).toBe('Failure')
    expect(decode({ to: ['a@example.org'], format: 'csv', message: 'x'.repeat(2001) })).toBe(
      'Failure'
    )
  })
})

describe('emailExportResponseSchema', () => {
  test('names a count and no address', () => {
    expect(
      Schema.decodeExit(emailExportResponseSchema)({ success: true, recipients: 2 })._tag
    ).toBe('Success')
  })
})

describe('emailExportRequestSchema addresses', () => {
  test('refuses an address longer than 254 characters or with address-list punctuation', () => {
    expect(decode({ to: [`${'a'.repeat(250)}@example.org`], format: 'csv' })).toBe('Failure')
    expect(decode({ to: ['ana(x)@example.org'], format: 'csv' })).toBe('Failure')
    expect(decode({ to: ['ana@example.org\u0000'], format: 'csv' })).toBe('Failure')
  })
})
