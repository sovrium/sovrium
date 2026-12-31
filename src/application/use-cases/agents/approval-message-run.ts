/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import { underMessageRun } from '@/application/ports/services/message-run'
import { messageRunOf } from '@/domain/models/app/automations/mail-origin-service'
import { triggerNamedOrFirst } from '@/domain/models/app/automations/trigger-entries-service'
import { logError } from '@/infrastructure/logging/logger'
import type { App } from '@/domain/models/app'
import type { ApprovalRecord } from '@/domain/models/app/agents/approval-record-service'

/** The run the message behind the run `runId` started; `undefined` when no message led to it. */
const messageRunBehind = (app: App, runId: string) =>
  Effect.gen(function* () {
    const run = yield* (yield* AutomationRunRepository).findById(runId)
    const automation = app.automations?.find(({ name }) => name === run?.automationName)
    if (run === undefined || automation === undefined) return undefined
    return messageRunOf(run, triggerNamedOrFirst(automation, run.triggerName))
  })

/**
 * Run an approved call as something the message behind the run it was held in
 * led to: what the call starts is recorded, and erased, with that message, as if
 * it had run at once. A call held anywhere else runs as it is.
 */
export const ledByMessageOf =
  (app: App, record: ApprovalRecord) =>
  <A, E, R>(program: Effect.Effect<A, E, R>): Effect.Effect<A, E, R | AutomationRunRepository> => {
    const heldIn = record.origin?.runId
    if (heldIn === undefined) return program
    return messageRunBehind(app, heldIn).pipe(
      Effect.tapCause((cause) =>
        Effect.sync(() => {
          logError('[agent-approval] the run a held call came from could not be read', cause)
        })
      ),
      // effect-swallow: the person approved the call; a run received mail started is still named, by the run that held it.
      Effect.orElseSucceed(() => (record.origin?.kind === 'mail' ? heldIn : undefined)),
      Effect.flatMap((messageRunId) => underMessageRun(messageRunId)(program)),
      Effect.withSpan('agents.led-by-message-of')
    )
  }
