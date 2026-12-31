/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { leadingFrom, MessageRun, underMessageRun, underMessageRunOf } from './message-run'

/** What a run started inside `scope` records. */
const recorded = (scope: <A>(program: Effect.Effect<A>) => Effect.Effect<A>) =>
  Effect.runSync(scope(Effect.map(MessageRun, (run) => run)))

const received = { runId: 'received', trigger: { type: 'email' } }
const hooked = { runId: 'hooked', trigger: { type: 'webhook' } }

describe('the run of the message behind what runs', () => {
  test('is none outside any, and none for what a webhook started', () => {
    expect(recorded((program) => program)).toBeUndefined()
    expect(recorded(leadingFrom(hooked))).toBeUndefined()
  })

  test('is the received run for all it leads to, whatever runs in between', () => {
    expect(recorded(leadingFrom(received))).toBe('received')
    expect(recorded((program) => leadingFrom(received)(leadingFrom(hooked)(program)))).toBe(
      'received'
    )
  })

  test('is the first one for a received run started again', () => {
    expect(recorded((program) => underMessageRun('first')(leadingFrom(received)(program)))).toBe(
      'first'
    )
  })

  test('is read from the row of a run taken up again', () => {
    const row = { id: 'r2', messageRunId: 'first' }
    expect(recorded(underMessageRunOf(row, { type: 'webhook' }))).toBe('first')
    expect(recorded(underMessageRunOf({ id: 'r2' }, { type: 'webhook' }))).toBeUndefined()
  })
})
