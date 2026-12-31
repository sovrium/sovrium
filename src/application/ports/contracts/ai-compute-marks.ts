/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context, type Ref } from 'effect'
import type { CommittedRowChange } from '@/application/ports/services/record-change-feed'

/**
 * An AI field of one record a write marks: `pending` when it handed the field a
 * new first draft to refine, `skipped` when its caller wrote the field's value,
 * `cleared` when it emptied the field's sources (an empty field has no status,
 * so its row is deleted), `refined` when its caller wrote the waiting proposal
 * of a reviewed field (accepting it). Every mark ends a waiting proposal.
 */
export interface AiComputeMark {
  readonly appId: string
  readonly tableName: string
  readonly recordId: string
  readonly fieldName: string
  readonly status: 'pending' | 'skipped' | 'cleared' | 'refined'
  /**
   * For `refined` (an accepted proposal): the proposal the write's value
   * equals, in the form the field stores values. The mark turns the field
   * `refined` only while that very proposal still waits, and `skipped`
   * otherwise, at commit.
   */
  readonly heldProposal?: string
}

/** The AI fields a write's committed rows mark `pending`: called inside its transaction. */
export type AiComputeMarkPlanner = (
  changes: readonly CommittedRowChange[]
) => readonly AiComputeMark[]

/** A write outside any mark scope marks nothing. */
const marksNothing: AiComputeMarkPlanner = () => []

/**
 * The marks the write in progress owes. A record write that changes the
 * sources of an AI field it refines marks that field `pending` in its own
 * transaction, so no read reports the earlier refinement against the new
 * text. The write's orchestration provides it around the write; unset (a
 * seed, a restore, a silenced import), a write marks nothing.
 */
export const AiComputeMarkScope = Context.Reference<AiComputeMarkPlanner>(
  'sovrium/AiComputeMarkScope',
  { defaultValue: () => marksNothing }
)

/**
 * Where a write's transaction reports the `refined` marks that actually turned
 * (the proposal they named still waited at commit), so the write's activity
 * entry names only those as accepted. Provided per write by its mark scope;
 * unset, nothing is reported.
 */
export const AiComputeMarkTurns = Context.Reference<Ref.Ref<readonly AiComputeMark[]> | undefined>(
  'sovrium/AiComputeMarkTurns',
  { defaultValue: () => undefined }
)
