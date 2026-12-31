/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { SHIPPED_FORM_WORDS } from './form-words'
import { FORM_WORDS_HE } from './form-words-he'
import { formWordProblems } from './form-words-validation'

describe('FORM_WORDS_HE', () => {
  test('words every form word in Hebrew, with its English placeholders', () => {
    expect(formWordProblems('he', FORM_WORDS_HE)).toEqual([])
  })

  test('is the words the engine serves a `he` reader', () => {
    expect(SHIPPED_FORM_WORDS.he).toBe(FORM_WORDS_HE)
  })
})
