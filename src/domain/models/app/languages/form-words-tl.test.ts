/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { HELD_FORM_WORDS, SHIPPED_FORM_WORDS } from './form-words'
import { FORM_WORDS_TL } from './form-words-tl'
import { formWordProblems } from './form-words-validation'

describe('FORM_WORDS_TL', () => {
  test('words every form word in Filipino, with its English placeholders', () => {
    expect(formWordProblems('tl', FORM_WORDS_TL)).toEqual([])
  })

  test('is held under `tl`, unreviewed, and not served', () => {
    expect(HELD_FORM_WORDS.tl).toEqual({ reviewed: false, words: FORM_WORDS_TL })
    expect(SHIPPED_FORM_WORDS.tl).toBeUndefined()
  })
})
