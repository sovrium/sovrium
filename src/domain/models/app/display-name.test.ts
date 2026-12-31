/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { DisplayNameSchema } from './display-name'

const decode = Schema.decodeUnknownSync(DisplayNameSchema)

describe('DisplayNameSchema', () => {
  test('accepts what an identifier refuses: capitals, spaces, accents, apostrophes', () => {
    expect(decode('Acme CRM')).toBe('Acme CRM')
    expect(decode('Café Dupont')).toBe('Café Dupont')
    expect(decode("Atelier d'Anna")).toBe("Atelier d'Anna")
  })

  test('accepts a single character', () => {
    expect(decode('A')).toBe('A')
  })

  test('refuses a line break — it is set on one line of chrome', () => {
    expect(() => decode('Acme\nCRM')).toThrow(/single line/)
    expect(() => decode('Acme\r\nCRM')).toThrow(/single line/)
  })

  test('refuses an empty or blank name, which would print nothing', () => {
    expect(() => decode('')).toThrow(/blank/)
    expect(() => decode('   ')).toThrow(/blank/)
  })

  test('refuses surrounding spaces rather than trimming them', () => {
    expect(() => decode(' Acme')).toThrow(/space/)
    expect(() => decode('Acme ')).toThrow(/space/)
  })

  test('accepts 100 characters and refuses 101', () => {
    expect(decode('a'.repeat(100))).toHaveLength(100)
    expect(() => decode('a'.repeat(101))).toThrow(/100 characters/)
  })
})
