/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { SHIPPED_FORM_WORDS } from './form-words'
import { formWordProblems } from './form-words-validation'
import { FORM_WORDS_ZH } from './form-words-zh'

describe('FORM_WORDS_ZH', () => {
  test('words every form word in Chinese, with its English placeholders', () => {
    expect(formWordProblems('zh', FORM_WORDS_ZH)).toEqual([])
  })

  test('is the words the engine serves a `zh` reader', () => {
    expect(SHIPPED_FORM_WORDS.zh).toBe(FORM_WORDS_ZH)
  })
})
