/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { SHIPPED_FORM_WORDS } from './form-words'
import { FORM_WORDS_TR } from './form-words-tr'
import { formWordProblems } from './form-words-validation'

describe('FORM_WORDS_TR', () => {
  test('words every form word in Turkish, with its English placeholders', () => {
    expect(formWordProblems('tr', FORM_WORDS_TR)).toEqual([])
  })

  test('is the words the engine serves a `tr` reader', () => {
    expect(SHIPPED_FORM_WORDS.tr).toBe(FORM_WORDS_TR)
  })
})
