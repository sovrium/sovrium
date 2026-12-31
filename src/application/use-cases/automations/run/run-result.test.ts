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
import { lastOutputAsSeenBy } from '../run-person-address-mask'
import { buildRunResult } from './run-result'
import { EMPTY_RUN_ACCUMULATOR, type RunAccumulator, type StepContext } from './types'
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
  ],
} as unknown as App

const resultOf = (state: Partial<RunAccumulator>) =>
  buildRunResult('run-1', { ...EMPTY_RUN_ACCUMULATOR, ...state }, {
    app,
    automation: { name: 'open-account' },
    triggerData: { body: { secret: PASSWORD } },
  } as unknown as StepContext)

describe('what a run answers whoever started it', () => {
  test('quotes no password in its error', () => {
    const result = resultOf({ runStatus: 'failure', runError: `refused: ${PASSWORD}` })
    expect(result.error).toBe('refused: ***')
  })

  test('hands the run that called it the whole output, and a person or an AI client a masked one', () => {
    const lastOutput = { sent: PASSWORD, note: 'Nora *** Petit' }
    const result = resultOf({ lastOutput })
    expect(result.lastOutput).toEqual(lastOutput)
    expect([...(result.carriedPasswords ?? [])]).toEqual([PASSWORD])
    for (const readsWhole of [true, false]) {
      const seen = lastOutputAsSeenBy(app, { automationName: 'open-account', readsWhole, result })
      expect(seen).toEqual({ sent: '***', note: 'Nora *** Petit' })
    }
  })
})
