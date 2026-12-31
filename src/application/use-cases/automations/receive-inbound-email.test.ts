/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { AutomationFiberBridge } from '@/application/ports/services/automation-fiber-bridge'
import { startRunWith, type InboundRunDispatch } from './receive-inbound-email'
import type { App } from '@/domain/models/app'
import type { EmailTrigger } from '@/domain/models/app/automations/trigger'

const automation = {
  name: 'triage-support-mail',
  triggers: [{ type: 'email' }],
  actions: [],
} as unknown as NonNullable<App['automations']>[number]

const started = {
  automation,
  trigger: { type: 'email' } as unknown as EmailTrigger,
  app: { name: 'helpdesk', automations: [automation] } as unknown as App,
}

const runProgram = (program: Effect.Effect<unknown, unknown, never>) => Effect.runPromise(program)

/** The bridge a test needs: background work runs as given. */
const bridge = {
  promiseRunner: () => runProgram,
  trackBackground: <A, E, R>(_kind: string, program: Effect.Effect<A, E, R>) => program,
} as unknown as AutomationFiberBridge['Service']

/**
 * A start whose row cannot be recorded, as admission makes it: a caller that
 * follows the run (`onUnrecorded`) is told so and nothing runs; one that does
 * not is told nothing, and the run goes on to its end.
 */
const unrecordedStart =
  (ran: { value: boolean }): InboundRunDispatch<never> =>
  (input) =>
    input.onUnrecorded === undefined
      ? Effect.sync(() => {
          ran.value = true
        }).pipe(Effect.andThen(Effect.sleep('50 millis')), Effect.as(undefined))
      : Effect.sync(() => input.onUnrecorded?.()).pipe(Effect.as(undefined))

describe('startRunWith', () => {
  test('a message whose run could not be recorded starts nothing, so its redelivery runs it once', async () => {
    const ran = { value: false }
    const outcome = await Effect.runPromise(
      Effect.result(startRunWith(unrecordedStart(ran))(started, {})).pipe(
        Effect.provideService(AutomationFiberBridge, bridge)
      )
    )
    expect(outcome._tag).toBe('Failure')
    expect(ran.value).toBe(false)
  })

  test('a recorded run is named as soon as its row lands', async () => {
    const outcome = await Effect.runPromise(
      startRunWith<never>((input) =>
        Effect.sync(() => input.onPersisted?.('run-81')).pipe(
          Effect.andThen(Effect.never),
          Effect.as(undefined)
        )
      )(started, {}).pipe(Effect.provideService(AutomationFiberBridge, bridge))
    )
    expect(outcome).toBe('run-81')
  })
})
