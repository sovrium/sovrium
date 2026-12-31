/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { SHIPPED_FORM_WORDS } from './form-words'
import { FORM_WORDS_LT } from './form-words-lt'
import { formWordProblems } from './form-words-validation'

describe('FORM_WORDS_LT', () => {
  test('words every form word in Lithuanian, with its English placeholders', () => {
    expect(formWordProblems('lt', FORM_WORDS_LT)).toEqual([])
  })

  test('is the words the engine serves a `lt` reader', () => {
    expect(SHIPPED_FORM_WORDS.lt).toBe(FORM_WORDS_LT)
  })
})
