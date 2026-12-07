/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The AI chat's pending confirmations: a destructive action the chat proposes
 * is kept under a token (the `ChatConfirmations` port), and committed only
 * when the next request of the same person carries it before
 * `AI_CONFIRMATION_TTL_MS` runs out.
 */

import { Effect, Option } from 'effect'
import {
  ChatConfirmations,
  type StoredConfirmation,
} from '@/application/ports/services/chat-confirmations'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { parseAiConfirmationTtlMs } from '@/domain/models/process-env/ai/ai-confirmation-ttl'
import type { ApplyMutationInput, PendingConfirmation } from './chat-mutation-checks'

export type { StoredConfirmation }

/** How long a kept confirmation stays redeemable: the operator's `AI_CONFIRMATION_TTL_MS`. */
const confirmationTtlMs = Effect.map(ProcessEnv, parseAiConfirmationTtlMs)

/**
 * Look up (and consume) a kept confirmation by its token, for the person
 * presenting it.
 *
 * An entry older than `AI_CONFIRMATION_TTL_MS` is ABSENT: without an expiry a
 * verdict reached under a role, a membership and a config that have all since
 * changed would stay committable forever. A token issued to someone other than
 * `presenterUserId` is ABSENT too, and stays kept for its owner.
 *
 * `undefined` is what the caller already handles: an unknown token falls
 * through to the intent path, where a bare "yes" parses as no intent at all.
 */
export const consumeConfirmation = Effect.fn('agents.consume-chat-confirmation')(function* (
  token: string,
  presenterUserId: string
) {
  const store = yield* ChatConfirmations
  const kept = yield* store.take(token, presenterUserId, yield* confirmationTtlMs)
  return Option.getOrUndefined(kept)
})

/**
 * Keep a confirmation entry under a fresh token and build the
 * {@link PendingConfirmation} envelope returned to the caller.
 */
export const stashConfirmation = Effect.fn('agents.stash-chat-confirmation')(function* (
  input: ApplyMutationInput,
  action: string,
  admittedIds: readonly string[]
) {
  const confirmationToken = crypto.randomUUID()
  // A delete always asks, and quotes at least one record.
  const affectedCount = action === 'delete' ? Math.max(admittedIds.length, 1) : admittedIds.length
  const store = yield* ChatConfirmations
  yield* store.put(
    confirmationToken,
    {
      intent: input.intent,
      admittedIds,
      userId: input.userId,
      userRole: input.userRole,
      userGroups: input.userGroups,
      userAccessRoles: input.userAccessRoles,
      userEmail: input.userEmail,
      tables: input.tables,
      app: input.app,
      issuedAt: Date.now(),
    },
    yield* confirmationTtlMs
  )
  const pending: PendingConfirmation = {
    action,
    table: input.intent.table,
    affectedCount,
    description: `This ${action} will affect ${String(affectedCount)} record(s) in "${input.intent.table}". Reply "yes" to confirm or "no" to cancel.`,
    confirmationToken,
  }
  return pending
})
