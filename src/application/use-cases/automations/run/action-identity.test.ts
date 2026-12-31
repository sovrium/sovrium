/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { answersNoCaller } from './action-identity'

const answer = { name: 'answer', type: 'webhook', operator: 'response', props: { status: 200 } }

describe('answersNoCaller', () => {
  test('a webhook response step of a run a webhook started answers its caller', () => {
    expect(answersNoCaller(answer, 'webhook')).toBe(false)
  })

  test('a webhook response step of a run another trigger started has no caller', () => {
    expect(answersNoCaller(answer, 'manual')).toBe(true)
    expect(answersNoCaller(answer, 'cron')).toBe(true)
  })

  test('any other step runs whatever started the run', () => {
    expect(answersNoCaller({ ...answer, operator: 'send' }, 'manual')).toBe(false)
    expect(answersNoCaller({ name: 'note', type: 'code', operator: 'runTypescript' }, 'cron')).toBe(
      false
    )
  })
})
