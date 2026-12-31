/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { HELD_FORM_WORDS, SHIPPED_FORM_WORDS } from './form-words'
import { FORM_WORDS_SW } from './form-words-sw'
import { formWordProblems } from './form-words-validation'

describe('FORM_WORDS_SW', () => {
  test('words every form word in Swahili, with its English placeholders', () => {
    expect(formWordProblems('sw', FORM_WORDS_SW)).toEqual([])
  })

  test('is held under `sw`, unreviewed, and not served', () => {
    expect(HELD_FORM_WORDS.sw).toEqual({ reviewed: false, words: FORM_WORDS_SW })
    expect(SHIPPED_FORM_WORDS.sw).toBeUndefined()
  })
})
