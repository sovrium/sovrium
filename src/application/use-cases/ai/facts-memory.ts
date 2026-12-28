/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import {
  AiFactsRepository,
  type AiFact,
  type AiFactsDatabaseError,
} from '@/application/ports/repositories/ai/ai-facts-repository'
import {
  AiMemoryRepository,
  type AiMemoryDatabaseError,
} from '@/application/ports/repositories/ai/ai-memory-repository'
import {
  factsShownTo,
  type WithheldConversations,
} from '@/domain/models/app/agents/withheld-conversation-service'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'

/**
 * Application use-cases for persistent learned-facts memory.
 *
 * Each function is an `Effect.gen` program orchestrating the
 * `AiFactsRepository` port — the presentation layer consumes them via
 * `Effect.runPromise`, the infrastructure layer supplies the live Drizzle
 * implementation. No direct database access happens here.
 */

/**
 * Persist an atomic fact learned from a conversation turn, enforcing the
 * agent's per-namespace `maxFacts` cap (oldest evicted FIFO).
 */
export const extractAndStoreFact = (input: {
  readonly namespace: string
  readonly agentName: string
  readonly userId: string
  readonly fact: string
  readonly maxFacts: number
  /** The tables the answer this fact was learned from read. */
  readonly tables?: ReadonlyArray<string> | undefined
}): Effect.Effect<void, AiFactsDatabaseError, AiFactsRepository | OrganizationBoundary> =>
  Effect.gen(function* () {
    const repo = yield* AiFactsRepository
    yield* repo.storeFact(input)
  }).pipe(Effect.withSpan('ai.extract-and-store-fact'))

/**
 * Recall the facts stored for a `(namespace, userId)` pair, oldest first.
 * Per-user scoped so user X never recalls user Y's facts even within a
 * shared namespace, and less those of the conversations `withheld` names.
 */
export const recallAgentFacts = (input: {
  readonly namespace: string
  readonly userId: string
  /** `undefined` when nothing is withheld; a required key, so no read forgets to say. */
  readonly withheld: WithheldConversations | undefined
}): Effect.Effect<
  ReadonlyArray<AiFact>,
  AiFactsDatabaseError | AiMemoryDatabaseError,
  AiFactsRepository | AiMemoryRepository | OrganizationBoundary
> =>
  Effect.gen(function* () {
    const { userId, withheld } = input
    const facts = yield* (yield* AiFactsRepository).recallFacts(input)
    if (withheld === undefined || facts.length === 0) return facts
    const readFiles = yield* (yield* AiMemoryRepository).listAgentsThatReadFiles({ userId })
    return factsShownTo(withheld, readFiles, facts)
  }).pipe(Effect.withSpan('ai.recall-agent-facts'))
