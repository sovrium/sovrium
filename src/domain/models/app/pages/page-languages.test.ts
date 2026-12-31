/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { PageLanguagesSchema } from './page-languages'

describe('PageLanguagesSchema', () => {
  test('should accept a list of language codes', () => {
    expect(Schema.decodeSync(PageLanguagesSchema)(['en', 'fr'])).toEqual(['en', 'fr'])
  })

  test('should refuse an empty list', () => {
    expect(() => Schema.decodeSync(PageLanguagesSchema)([])).toThrow()
  })

  test('should refuse a language listed twice', () => {
    expect(() => Schema.decodeSync(PageLanguagesSchema)(['en', 'fr', 'en'])).toThrow(/listed once/)
  })

  test('should refuse a code that is not two lowercase letters', () => {
    expect(() => Schema.decodeSync(PageLanguagesSchema)(['en', 'FR'])).toThrow()
  })
})
