/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { SHIPPED_FORM_WORDS } from './form-words'
import { FORM_WORDS_HU } from './form-words-hu'
import { formWordProblems } from './form-words-validation'

describe('FORM_WORDS_HU', () => {
  test('words every form word in Hungarian, with its English placeholders', () => {
    expect(formWordProblems('hu', FORM_WORDS_HU)).toEqual([])
  })

  test('is the words the engine serves a `hu` reader', () => {
    expect(SHIPPED_FORM_WORDS.hu).toBe(FORM_WORDS_HU)
  })
})
