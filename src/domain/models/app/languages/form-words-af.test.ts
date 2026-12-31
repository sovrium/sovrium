/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { SHIPPED_FORM_WORDS } from './form-words'
import { FORM_WORDS_AF } from './form-words-af'
import { formWordProblems } from './form-words-validation'

describe('FORM_WORDS_AF', () => {
  test('words every form word in Afrikaans, with its English placeholders', () => {
    expect(formWordProblems('af', FORM_WORDS_AF)).toEqual([])
  })

  test('is the words the engine serves a `af` reader', () => {
    expect(SHIPPED_FORM_WORDS.af).toBe(FORM_WORDS_AF)
  })
})
