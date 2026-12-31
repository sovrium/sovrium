/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { failed } from './batch-loop'
import { automationCreateFields } from './create-fields'
import { createAndAnnounce, recordEventLoopRefusal } from './events'
import { errorMessageOf } from './filters'
import { refusedWriteOf } from './write-failure'
import type { buildSyntheticSession } from '../../build-guest-session'
import type { StepRequirements } from '../../run/types'
import type { ActionRunContext, AutomationContext } from '../shared'
import type { ItemResult } from './batch-loop'
import type { FilesNamedBy } from '@/application/use-cases/buckets/files-named-by'
import type { App } from '@/domain/models/app'

/** The row an upsert item creates when nothing matched it. */
export const createUpsertRow = (input: {
  readonly session: ReturnType<typeof buildSyntheticSession>
  readonly actorId: string
  readonly tableName: string
  readonly data: Record<string, unknown>
  /** Whom the item's gate judged the files of `data` for. */
  readonly filesNamedBy: FilesNamedBy
  readonly app: App
  readonly automation: AutomationContext
  readonly runContext: ActionRunContext | undefined
}): Effect.Effect<ItemResult, never, StepRequirements> =>
  Effect.gen(function* () {
    const { session, actorId, tableName, data, filesNamedBy, app, automation, runContext } = input
    const loop = recordEventLoopRefusal(runContext, tableName, 'create')
    if (loop !== undefined) return failed(loop.error ?? 'record-event loop')
    const created = yield* Effect.result(
      createAndAnnounce({
        session,
        app,
        tableName,
        fields: automationCreateFields(app, tableName, data, actorId),
        filesNamedBy,
        automation,
        runContext,
      })
    )
    return created._tag === 'Failure'
      ? failed(errorMessageOf(created.failure), refusedWriteOf(created.failure, data))
      : ({ kind: 'created' } as const)
  }).pipe(Effect.withSpan('automations.batch-upsert-create-row'))
