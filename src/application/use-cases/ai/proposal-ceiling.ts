/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import {
  AiComputeStatusRepository,
  type AiComputeStatusKey,
  type AiComputeStoreError,
} from '@/application/ports/repositories/ai/ai-compute-status-repository'
import { ProcessEnv } from '@/application/ports/services/process-env'
import {
  PROPOSALS_CEILING_ENV,
  resolveProposalCeiling,
} from '@/domain/models/process-env/ai/ai-proposal-ceiling'

/**
 * The error a reviewed field reads when it already holds as many waiting
 * proposals as the operator allows (`AI_PROPOSALS_MAX_PER_FIELD`, on other
 * records than `key`'s), checked before any provider call; `undefined` below
 * the ceiling, and for a field that is not reviewed.
 */
export const proposalCeilingFailure = (
  reviewed: boolean,
  key: Readonly<AiComputeStatusKey>
): Effect.Effect<string | undefined, AiComputeStoreError, AiComputeStatusRepository> =>
  Effect.gen(function* () {
    if (!reviewed) return undefined
    const ceiling = resolveProposalCeiling(yield* ProcessEnv)
    const store = yield* AiComputeStatusRepository
    if ((yield* store.countProposals(key)) < ceiling) return undefined
    return `Proposal ceiling reached: this field already holds ${String(ceiling)} waiting proposals (${PROPOSALS_CEILING_ENV})`
  }).pipe(Effect.withSpan('ai-compute.proposal-ceiling-failure'))

/**
 * Mark a reviewed field at its proposal ceiling `failed`, naming the ceiling,
 * before any provider call; resolves to whether it did (nothing is then sent).
 */
export const failedAtProposalCeiling = (
  reviewed: boolean,
  key: Readonly<AiComputeStatusKey>,
  attempt: number
): Effect.Effect<boolean, AiComputeStoreError, AiComputeStatusRepository> =>
  Effect.gen(function* () {
    const error = yield* proposalCeilingFailure(reviewed, key)
    if (error === undefined) return false
    yield* (yield* AiComputeStatusRepository).upsertStatus(key, 'failed', { attempt, error })
    return true
  }).pipe(Effect.withSpan('ai-compute.failed-at-proposal-ceiling'))
