/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { HELD_FORM_WORDS, SHIPPED_FORM_WORDS } from './form-words'
import { FORM_WORDS_IS } from './form-words-is'
import { formWordProblems } from './form-words-validation'

describe('FORM_WORDS_IS', () => {
  test('words every form word in Icelandic, with its English placeholders', () => {
    expect(formWordProblems('is', FORM_WORDS_IS)).toEqual([])
  })

  test('is held under `is`, unreviewed, and not served', () => {
    expect(HELD_FORM_WORDS.is).toEqual({ reviewed: false, words: FORM_WORDS_IS })
    expect(SHIPPED_FORM_WORDS.is).toBeUndefined()
  })
})
