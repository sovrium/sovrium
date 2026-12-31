/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import { RunHistoryJudge } from '@/application/ports/services/run-history-judge'
import { judgeFrom, readingsOf } from '@/application/use-cases/automations/run/run-judge'
import { runDetailAsRead } from './automations-run-detail-read'
import type { App } from '@/domain/models/app'

const PASSWORD = 'Genet-Marine-47!'

/** An automation whose account's password is made up by one of its own steps. */
const app = {
  name: 'maison',
  automations: [
    {
      name: 'join',
      triggers: [{ type: 'webhook' }],
      actions: [
        { name: 'tidy', type: 'code', operator: 'runTypescript', props: { code: 'return {}' } },
        {
          name: 'open',
          type: 'auth',
          operator: 'createUser',
          props: { email: '{{trigger.data.email}}', password: '{{steps.tidy.password}}' },
        },
      ],
    },
  ],
} as unknown as App

const judge = judgeFrom(app, {
  readings: readingsOf(app),
  since: new Date('2026-12-01T00:00:00Z'),
  unreadable: false,
  appNames: ['maison'],
})

const run = {
  id: 'run-1',
  automationName: 'join',
  status: 'failed',
  triggerData: { body: { email: 'lea@maison.test' } },
  error: `The secret ${PASSWORD} was used before`,
  follows: false,
  relay: null,
  startedAt: new Date('2026-12-20T08:00:00Z'),
}

const tidied = {
  runId: 'run-1',
  actionName: 'tidy',
  input: null,
  output: { password: PASSWORD },
  error: null,
  clientError: null,
  logs: null,
  nested: null,
}

const unreadable = Effect.fail({ _tag: 'AutomationRunDatabaseError' as const, cause: 'down' })

const read = (steps: Effect.Effect<unknown, unknown>) =>
  Effect.runPromise(
    runDetailAsRead(app, run).pipe(
      Effect.provideService(AutomationRunRepository, {
        findStepsByRunId: () => steps,
        findStepsByRunIds: () => steps,
        findRunsByIds: () => Effect.succeed([]),
      } as unknown as AutomationRunRepository['Service']),
      Effect.provideService(RunHistoryJudge, { judgeOf: () => Effect.succeed(judge) })
    )
  )

describe('a run as its page shows it', () => {
  test('hides the password one of its steps made, and shows the rest', async () => {
    const { run: shown, steps } = await read(Effect.succeed([tidied]))
    expect(shown.error).toBe('The secret *** was used before')
    expect(steps).toHaveLength(1)
  })

  test('shows no step when they cannot be read, and hides every text they may have named', async () => {
    const { run: shown, steps } = await read(unreadable)
    expect(steps).toEqual([])
    expect(JSON.stringify(shown)).not.toContain(PASSWORD)
  })
})
