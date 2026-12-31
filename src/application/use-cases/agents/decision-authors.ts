/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Who decided the calls agents held, as the activity names them.
 *
 * A server keeps its feed in its own memory, where an account's erasure reaches
 * nothing. An entry therefore keeps the account id of who decided and nothing
 * else about her: her name and address are read from her account each time the
 * feed is, so an account that is gone names nobody, on every server at once.
 */

import { Effect } from 'effect'
import {
  ApprovalRepository,
  type ApprovalDatabaseError,
} from '@/application/ports/repositories/ai/approval-repository'
import type { UserMetadata } from '@/application/ports/contracts/user-metadata'
import type {
  ActivityEntry,
  AgentActivityEntry,
  ApprovalActivityEntry,
} from '@/application/ports/services/agent-approval-store'

/** A decision with its author as her account reads now; `null` once the account is gone. */
export interface AuthoredDecision extends Omit<ApprovalActivityEntry, 'decidedById'> {
  readonly actor: UserMetadata | null
}

/**
 * The entries of the feed, in order, each decision with its author: every
 * account read in one query, and none when no entry is a decision. A failed
 * read fails here: it never answers from a copy, nor as if the account were gone.
 */
export const withDecisionAuthors = (
  entries: ReadonlyArray<ActivityEntry>
): Effect.Effect<
  ReadonlyArray<AuthoredDecision | AgentActivityEntry>,
  ApprovalDatabaseError,
  ApprovalRepository
> =>
  Effect.gen(function* () {
    const repo = yield* ApprovalRepository
    const accounts = yield* repo.lookupUserIdentities(
      entries.flatMap((entry) => ('decidedById' in entry ? [entry.decidedById] : []))
    )
    return entries.map((entry) => {
      if (!('decidedById' in entry)) return entry
      const { decidedById, ...decision } = entry
      const account = accounts.get(decidedById)
      return {
        ...decision,
        actor: account === undefined ? null : { id: decidedById, ...account },
      }
    })
  }).pipe(Effect.withSpan('agents.decision-authors'))
