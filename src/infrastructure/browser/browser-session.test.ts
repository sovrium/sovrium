/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { StepError } from './browser-cdp'
import { newPageState } from './browser-page-state'
import { sessionOf } from './browser-session'

/** A WebKit page (no CDP) whose page script never answers: every evaluation times out. */
const silentPage = () => {
  const view = {
    url: 'https://portal.example.com/payment',
    evaluate: () =>
      Promise.reject(new StepError('step_failed', 'the page did not answer within 5000 ms')),
  }
  const state = newPageState(view as never, undefined, ['portal.example.com'])
  state.typedSecrets = ['4821']
  return sessionOf(state, Effect.void)
}

describe('holdsSecret on a page that does not answer its stamp', () => {
  test('fails as an unresponsive page, never answering that a secret was written', async () => {
    const checked = await Effect.runPromise(Effect.result(silentPage().holdsSecret('4810')))
    expect(checked._tag).toBe('Failure')
    if (checked._tag === 'Failure') {
      expect(checked.failure.code).toBe('step_failed')
      expect(checked.failure.message).toBe('the page did not answer within 5000 ms')
    }
  })
})
