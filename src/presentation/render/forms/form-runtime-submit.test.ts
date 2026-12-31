/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `$form` in a success's words reads the answers the form sent, every step's:
 * those a multi-step form kept as it moved on, then those still on the page.
 */

import { describe, expect, test } from 'bun:test'
import { FORM_RUNTIME_SUBMIT_SCRIPT } from './form-runtime-submit'

/** The runtime's `answersSent`, run over the answers kept and those on the page. */
const answersSentOver = (
  kept: Readonly<Record<string, unknown>>,
  onPage: Readonly<Record<string, unknown>>
): Record<string, unknown> => {
  const source = /function answersSent\(\) \{[\s\S]*?\n {2}\}/.exec(FORM_RUNTIME_SUBMIT_SCRIPT)![0]
  return new Function('accumulatedValues', 'snapshotValues', `${source}; return answersSent()`)(
    kept,
    () => onPage
  ) as Record<string, unknown>
}

describe('answersSent', () => {
  test('an answer from an earlier step stands beside one from the last', () => {
    expect(
      answersSentOver({ email: 'lea.martin@example.org' }, { subject: 'Invoice 2026-114' })
    ).toEqual({ email: 'lea.martin@example.org', subject: 'Invoice 2026-114' })
  })

  test('what is on the page wins over a kept answer of the same name', () => {
    expect(answersSentOver({ subject: 'old' }, { subject: 'new' })).toEqual({ subject: 'new' })
  })

  test('a single-page form keeps nothing, so it reads the page alone', () => {
    expect(answersSentOver({}, { email: 'a@b.example' })).toEqual({ email: 'a@b.example' })
  })
})
