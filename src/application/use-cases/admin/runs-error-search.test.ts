/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */
import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import {
  AdminAutomationsRepository,
  type AdminAutomationRunRow,
  type AdminRunsListFilters,
} from '@/application/ports/repositories/automations/admin-automations-repository'
import { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { RunHistoryJudge } from '@/application/ports/services/run-history-judge'
import { judgeFrom, readingsOf } from '@/application/use-cases/automations/run/run-judge'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { withShownErrorsSearched } from './runs-error-search'
import type { App } from '@/domain/models/app'

const PASSWORD = 'Verger-91-Ouest'

const app = {
  name: 'atelier',
  automations: [
    {
      name: 'open-account',
      trigger: { type: 'manual' },
      actions: [
        {
          name: 'open',
          type: 'auth',
          operator: 'createUser',
          props: { email: 'a@b.example', password: '{{trigger.data.secret}}' },
        },
      ],
    },
    { name: 'tell-team', trigger: { type: 'manual' }, actions: [{ name: 'log', type: 'code' }] },
  ],
} as unknown as App

/** Two runs that opened an account and failed; the second quotes the password it was sent. */
const runs = [
  { id: 'run-1', automationName: 'open-account', error: 'the mail server is closed' },
  { id: 'run-2', automationName: 'open-account', error: `refused: ${PASSWORD}` },
].map((run) => ({
  ...run,
  triggerData: { body: { secret: PASSWORD } },
  relay: null,
  startedAt: new Date('2026-12-02T00:00:00Z'),
}))

const SINCE = new Date('2026-12-01T00:00:00Z')
const judge = judgeFrom(app, {
  readings: readingsOf(app),
  since: SINCE,
  unreadable: false,
  appNames: ['atelier'],
})

const search = async (q: string | undefined) => {
  const asked: AdminRunsListFilters[] = []
  const filters = { q, limit: 25, offset: 50 } as AdminRunsListFilters
  const answered = await Effect.runPromise(
    withShownErrorsSearched(app, filters).pipe(
      Effect.provideService(AdminAutomationsRepository, {
        listAdminRuns: (read: AdminRunsListFilters) =>
          Effect.sync(() => {
            asked.push(read)
            return runs as unknown as readonly AdminAutomationRunRow[]
          }),
      } as unknown as AdminAutomationsRepository['Service']),
      Effect.provideService(AutomationRunRepository, {
        findRunsByIds: () => Effect.die('no run started either'),
        findStepsByRunIds: () => Effect.succeed([]),
      } as unknown as AutomationRunRepository['Service']),
      Effect.provideService(RunHistoryJudge, { judgeOf: () => Effect.succeed(judge) }),
      withinReach(NEUTRAL_REACH)
    )
  )
  return { asked, answered }
}

describe('the failure words of a run that opens accounts', () => {
  test('are found by what the list shows of them', async () => {
    const { answered } = await search('mail server')
    expect(answered.errorSearch).toEqual({
      kind: 'judged',
      // A run of `tell-team` that another run started is judged too: this app opens accounts.
      asStored: { names: ['tell-team'], since: SINCE, startedByNone: true },
      shown: ['run-1'],
    })
    expect((await search('refused')).answered.errorSearch).toMatchObject({ shown: ['run-2'] })
  })

  test('are not found by a password, whole or in part', async () => {
    for (const part of [PASSWORD, 'Verger', '91-Ou']) {
      expect((await search(part)).answered.errorSearch).toMatchObject({ shown: [] })
    }
  })

  test('are judged over the runs of every page, and never when nothing is searched', async () => {
    const { asked } = await search('refused')
    expect(asked[0]).toMatchObject({ offset: undefined, limit: 1000 })
    const none = await search(undefined)
    expect(none.asked).toEqual([])
    expect(none.answered.errorSearch).toBeUndefined()
  })
})
