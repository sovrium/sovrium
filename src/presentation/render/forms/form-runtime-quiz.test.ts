/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { FORM_RUNTIME_QUIZ_SCRIPT } from './form-runtime-quiz'

describe('FORM_RUNTIME_QUIZ_SCRIPT', () => {
  test('joins the check’s sentence and its kept explanation with a single space', () => {
    expect(FORM_RUNTIME_QUIZ_SCRIPT).toContain("body.message + ' ' + kept")
    expect(FORM_RUNTIME_QUIZ_SCRIPT).not.toContain("' · ' + kept")
  })
})
