/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { SHIPPED_FORM_WORDS } from './form-words'
import { FORM_WORDS_AR } from './form-words-ar'
import { formWordProblems } from './form-words-validation'

describe('FORM_WORDS_AR', () => {
  test('words every form word in Arabic, with its English placeholders', () => {
    expect(formWordProblems('ar', FORM_WORDS_AR)).toEqual([])
  })

  test('is the words the engine serves a `ar` reader', () => {
    expect(SHIPPED_FORM_WORDS.ar).toBe(FORM_WORDS_AR)
  })
})
