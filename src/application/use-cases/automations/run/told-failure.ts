/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What the run of an `automation-failure` automation was handed: which run failed, when,
 * at which attempt, and why.
 *
 * This version hands it the error as the page of the failed run shows it (`told-run.ts`).
 * An earlier one handed it whole, and the handler's run recorded it so: such a run, as any
 * that another run started, is read with what the run it tells hides (`started-run.ts`).
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { isRelayedTriggerType } from '@/domain/models/app/automations/run-relay-service'

/** What the engine says of the failed run itself: none of it was sent by anybody. */
export const SAID_OF_A_FAILURE: ReadonlySet<string> = new Set([
  'automationName',
  'runId',
  'triggerType',
  'startedAt',
  'failedAt',
  'attempt',
  'maxAttempts',
])

/** The failed run a handler's run was handed. */
export interface FailureTold {
  readonly automationName: string
  readonly runId: string
  readonly error: string
  /** When it started, in epoch milliseconds, when the handler was told. */
  readonly ranAt: number | undefined
  /** Whether another run may have started it too: what that one handed it, its error may quote. */
  readonly startedByAnother: boolean
}

/** The failure `triggerData` tells, `undefined` for a run started by anything else. */
export const failureToldIn = (triggerData: unknown): FailureTold | undefined => {
  const body = isRecord(triggerData) ? triggerData['body'] : undefined
  if (!isRecord(body)) return undefined
  const { automationName, runId, error, startedAt, failedAt, triggerType } = body
  const startedByAnother = typeof triggerType !== 'string' || isRelayedTriggerType(triggerType)
  const ranAt = Date.parse(String(startedAt))
  return typeof automationName === 'string' &&
    typeof runId === 'string' &&
    typeof error === 'string' &&
    typeof failedAt === 'string'
    ? {
        automationName,
        runId,
        error,
        ranAt: Number.isNaN(ranAt) ? undefined : ranAt,
        startedByAnother,
      }
    : undefined
}
