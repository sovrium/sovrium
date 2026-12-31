/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { SHIPPED_FORM_WORDS } from './form-words'
import { formWordProblems } from './form-words-validation'
import { FORM_WORDS_VI } from './form-words-vi'

describe('FORM_WORDS_VI', () => {
  test('words every form word in Vietnamese, with its English placeholders', () => {
    expect(formWordProblems('vi', FORM_WORDS_VI)).toEqual([])
  })

  test('is the words the engine serves a `vi` reader', () => {
    expect(SHIPPED_FORM_WORDS.vi).toBe(FORM_WORDS_VI)
  })
})
