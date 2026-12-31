/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { SHIPPED_FORM_WORDS } from './form-words'
import { FORM_WORDS_SL } from './form-words-sl'
import { formWordProblems } from './form-words-validation'

describe('FORM_WORDS_SL', () => {
  test('words every form word in Slovenian, with its English placeholders', () => {
    expect(formWordProblems('sl', FORM_WORDS_SL)).toEqual([])
  })

  test('is the words the engine serves a `sl` reader', () => {
    expect(SHIPPED_FORM_WORDS.sl).toBe(FORM_WORDS_SL)
  })
})
