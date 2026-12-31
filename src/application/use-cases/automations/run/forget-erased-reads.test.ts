/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from 'bun:test'
import { Effect } from 'effect'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { AutomationRunOutcomeRepository } from '@/application/ports/repositories/automations/automation-run-outcome-repository'
import { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import { EmailSender } from '@/application/ports/services/email-sender'
import { reapLapsedRuns } from '../reap-interrupted-runs'
import { forgetsErasedOverlay } from './run-refs-hand-over'
import type { FinaliseRunInput } from './run-persistence'
import type { App } from '@/domain/models/app'

const SERVES = { name: 'studio', auth: { organizations: {} } } as unknown as App
const SERVES_NONE = { name: 'desk' } as App

const source = (app: App) => ({ source: { app } }) as unknown as FinaliseRunInput

/** What the history was asked, in order, once a sweep closed one run of `app`. */
const askedClosing = async (app: App): Promise<readonly string[]> => {
  const asked: string[] = []
  const runs = new Proxy(
    {},
    {
      get: (_target, method) => () =>
        Effect.sync(() => {
          asked.push(String(method))
          return method === 'forgetErasedReads' ? [] : undefined
        }),
    }
  ) as AutomationRunRepository['Service']
  const outcomes = {
    failLapsedRuns: () =>
      Effect.succeed([{ id: 'run', automationName: 'nightly', triggerName: null }]),
  } as unknown as AutomationRunOutcomeRepository['Service']
  await Effect.runPromise(
    reapLapsedRuns(app).pipe(
      Effect.provideService(AutomationRunOutcomeRepository, outcomes),
      Effect.provideService(AutomationRunRepository, runs),
      Effect.provideService(AuthRepository, {} as AuthRepository['Service']),
      Effect.provideService(EmailSender, {} as EmailSender['Service']),
      Effect.provideService(TableRepository, {} as TableRepository['Service']),
      Effect.catchCause(() => Effect.void)
    ) as Effect.Effect<unknown>
  )
  return asked
}

test('a closed run is asked about once its writes are settled, before its history is dropped', async () => {
  const asked = await askedClosing(SERVES)
  const at = asked.indexOf('forgetErasedReads')
  expect(at).toBeGreaterThan(0)
  expect(asked.slice(0, at)).toEqual(['clearRunWrites'])
  expect(asked.slice(at + 1)).toContain('clearRunHistory')
})

test('an app serving no organisations is asked nothing, on either road', async () => {
  const asked = await askedClosing(SERVES_NONE)
  expect(asked).toContain('clearRunHistory')
  expect(asked).not.toContain('forgetErasedReads')
  expect(forgetsErasedOverlay(source(SERVES_NONE))).toEqual({})
  expect(forgetsErasedOverlay(source(SERVES))).toEqual({ forgetsErased: true })
})
