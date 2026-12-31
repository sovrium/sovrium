/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Deferred, Effect } from 'effect'
import { AiComputeStatusRepository } from '@/application/ports/repositories/ai/ai-compute-status-repository'
import { AiService } from '@/application/ports/services/ai-service'
import { AutomationFiberBridge } from '@/application/ports/services/automation-fiber-bridge'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { RefinementPacing } from '@/application/ports/services/refinement-pacing'
import { askForProposals } from './review-proposals'
import type { App } from '@/domain/models/app'

const app = {
  name: 'news',
  tables: [
    {
      id: 1,
      name: 'articles',
      fields: [
        { id: 1, name: 'body', type: 'long-text' },
        { id: 2, name: 'digest', type: 'ai-summary', sourceFields: ['body'], review: true },
        { id: 3, name: 'excerpt', type: 'ai-summary', sourceFields: ['body'] },
      ],
    },
  ],
} as unknown as App

const store = {
  readStatus: () => Effect.void,
  upsertStatus: () => Effect.void,
  deleteStatus: () => Effect.void,
  countProposals: () => Effect.succeed(0),
  readSnapshot: (_table: string, recordId: string) =>
    Effect.succeed(
      recordId === 'empty'
        ? { sources: { body: null }, sourceValues: { body: null }, value: null, valueText: null }
        : {
            sources: { body: 'The quay reopens.' },
            sourceValues: { body: 'The quay reopens.' },
            value: null,
            valueText: null,
          }
    ),
  inTurn: <A, E, R>(_key: unknown, run: Effect.Effect<A, E, R>) => run,
  hasSuccessor: () => Effect.succeed(false),
}

const bridge = {
  trackBackground: <A, E, R>(_kind: string, program: Effect.Effect<A, E, R>) => program,
}

/** Ask, with a pacing that records whose share each refinement is counted against. */
const askAs = (fieldName: string, recordIds: readonly string[], requesterId: string) =>
  Effect.gen(function* () {
    const counted = yield* Deferred.make<string | undefined>()
    const pacing = RefinementPacing.of({
      pace: (_appId, _env, _call, options) =>
        Effect.andThen(Deferred.succeed(counted, options?.requesterId), () =>
          // The record reads as gone once its turn comes: nothing is sent.
          Effect.succeed({ _tag: 'gone' } as never)
        ),
    })
    const requested = yield* askForProposals(
      { app, tableName: 'articles', fieldName, recordIds },
      requesterId
    ).pipe(Effect.provideService(RefinementPacing, pacing))
    return { requested, counted }
  }).pipe(
    Effect.provideService(AiComputeStatusRepository, store as never),
    Effect.provideService(AiService, { isConfigured: () => true } as never),
    Effect.provideService(AutomationFiberBridge, bridge as never),
    Effect.provideService(ProcessEnv, {})
  )

describe('askForProposals', () => {
  test('each proposal asked is counted against the asker’s own refinement share', async () => {
    const program = Effect.gen(function* () {
      const { requested, counted } = yield* askAs('digest', ['7'], 'user-ada')
      return { requested, requester: yield* Deferred.await(counted) }
    })
    expect(await Effect.runPromise(program)).toEqual({ requested: 1, requester: 'user-ada' })
  })

  test('a record whose sources are empty is not asked for, nor is a field that is not reviewed', async () => {
    const empty = await Effect.runPromise(
      Effect.map(askAs('digest', ['empty'], 'user-ada'), ({ requested }) => requested)
    )
    const unreviewed = await Effect.runPromise(
      Effect.map(askAs('excerpt', ['7'], 'user-ada'), ({ requested }) => requested)
    )
    expect(empty).toBe(0)
    expect(unreviewed).toBe(0)
  })
})
