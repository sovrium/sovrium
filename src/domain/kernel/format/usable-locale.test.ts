/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { usableLocale } from './usable-locale'

describe('usableLocale', () => {
  test('canonicalises a well-formed tag', () => {
    expect(usableLocale('en-gb')).toBe('en-GB')
    expect(usableLocale('fr-FR')).toBe('fr-FR')
  })

  test('degrades a malformed tag to the platform default', () => {
    expect(usableLocale('not a tag!!')).toBe('en-US')
    expect(usableLocale('')).toBe('en-US')
  })
})
