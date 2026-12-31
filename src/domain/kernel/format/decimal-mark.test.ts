/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decimalMarkOf } from './decimal-mark'

describe('decimalMarkOf', () => {
  test('is the mark the locale writes', () => {
    expect(decimalMarkOf('en-GB')).toBe('.')
    expect(decimalMarkOf('fr-FR')).toBe(',')
    expect(decimalMarkOf('de')).toBe(',')
  })

  test('is read for Latin digits, whatever digits the language writes', () => {
    expect(decimalMarkOf('ar-EG')).toBe('.')
  })

  test('a malformed tag reads as English', () => {
    expect(decimalMarkOf('not a locale')).toBe('.')
  })
})
