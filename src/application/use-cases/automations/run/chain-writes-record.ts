/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { AutomationChainWritesRepository } from '@/application/ports/repositories/automations/automation-chain-writes-repository'
import { MAX_CHAIN_WRITES } from '@/domain/models/app/automations/mail-origin-service'
import {
  chainRecordKey,
  stepWrittenKeys,
} from '@/domain/models/app/automations/signer-destination-service'
import { logError } from '@/infrastructure/logging/logger'
import type { AutomationContext } from '../action-handlers/shared'
import type { StepAction } from '@/domain/models/app/automations/step-read-service'

/**
 * The records a mail-started chain wrote are kept with the run the message
 * started, so every run of the chain reads the same set: a run it called, a
 * run its write fired, a run resumed after a pause. A step's writes are
 * added before the next step runs; a write a nested step or a script makes
 * is added before the record automation it fires starts.
 */

/** The run the chain's set is kept on: the root, or this run when it is the root. */
const rootOf = (automation: AutomationContext): string | undefined =>
  automation.mailOrigin === undefined
    ? undefined
    : (automation.mailOrigin.rootRunId ?? automation.runId)

/** Add `keys` to the chain's set; a failure is logged and the run goes on. */
const appendToChain = (automation: AutomationContext, keys: readonly string[]) => {
  const rootRunId = rootOf(automation)
  if (rootRunId === undefined || keys.length === 0) return Effect.void
  return Effect.flatMap(Effect.service(AutomationChainWritesRepository), (repo) =>
    repo.append({ rootRunId, keys, bound: MAX_CHAIN_WRITES })
  ).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() => {
        logError('[inbound-email] the records a mail chain wrote could not be kept', cause)
      })
    ),
    // effect-swallow: the record was written; a set missing it costs a signer check on this one record, and the cause is logged.
    Effect.ignore
  )
}

/** On a mail-started run, add the records a finished step wrote to the chain's set. */
export const keepStepChainWrites = (
  automation: AutomationContext,
  step: Readonly<Record<string, unknown>>,
  output: unknown
): Effect.Effect<void, never, AutomationChainWritesRepository> =>
  appendToChain(automation, stepWrittenKeys(step as StepAction, output)).pipe(
    Effect.withSpan('automations.keep-step-chain-writes')
  )

/** On a mail-started run, add the record a write announced to the chain's set. */
export const keepEventChainWrite = (
  automation: AutomationContext,
  tableName: string,
  record: Readonly<Record<string, unknown>>
): Effect.Effect<void, never, AutomationChainWritesRepository> => {
  const { id } = record
  const keys =
    typeof id === 'string' || typeof id === 'number' ? [chainRecordKey(tableName, String(id))] : []
  return appendToChain(automation, keys).pipe(Effect.withSpan('automations.keep-event-chain-write'))
}

/**
 * The chain's set as its root keeps it, and whether it is past the bound (the
 * chain then counts every record as written). Nothing for an unmarked run; a
 * set that cannot be read fails closed.
 */
export const readChainWrites = (
  automation: AutomationContext
): Effect.Effect<
  { readonly keys: readonly string[]; readonly unknown: boolean },
  never,
  AutomationChainWritesRepository
> => {
  const rootRunId = rootOf(automation)
  if (rootRunId === undefined) return Effect.succeed({ keys: [], unknown: false })
  return Effect.flatMap(Effect.service(AutomationChainWritesRepository), (repo) =>
    repo.read(rootRunId)
  ).pipe(
    Effect.map((keys) => ({ keys, unknown: keys.length > MAX_CHAIN_WRITES })),
    Effect.tapCause((cause) =>
      Effect.sync(() => {
        logError('[inbound-email] the records a mail chain wrote could not be read', cause)
      })
    ),
    // effect-swallow: a set that cannot be read counts every record as written, so a signer check refuses rather than sends.
    Effect.orElseSucceed(() => ({ keys: [], unknown: true })),
    Effect.withSpan('automations.read-chain-writes')
  )
}
