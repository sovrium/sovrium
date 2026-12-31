/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The refinement worker of an AI-compute field, as the PostgreSQL `NOTIFY`
 * listener receives it.
 *
 * The listener (`infrastructure/database/ai-compute-listener.ts`) is the only
 * point where a `pg_notify` event can be observed, and the worker it forwards to
 * is an application use-case (`refineAiComputeField`). Rather than the listener
 * importing the use-case upward, the server's composition root hands the worker
 * in when it builds the listener layer.
 */

import type {
  AiComputeStatusRepository,
  AiComputeStoreError,
  RefinementSnapshot,
} from '@/application/ports/repositories/ai/ai-compute-status-repository'
import type { AiService } from '@/application/ports/services/ai-service'
import type { RefinementPacing } from '@/application/ports/services/refinement-pacing'
import type { AiComputeKind } from '@/domain/models/app/tables/ai-compute-baseline'
import type { RefinementField } from '@/domain/models/app/tables/ai-compute-build-request'
import type { Effect } from 'effect'

/** Input to one refinement. */
export interface RefineAiComputeFieldInput {
  readonly appId: string
  readonly tableName: string
  readonly recordId: string
  readonly fieldName: string
  readonly kind: AiComputeKind
  /**
   * The field as the running config declares it: its sources and its config.
   * The refinement reads the record when its turn comes and builds the source
   * and the request from what it reads, never from what the write carried.
   */
  readonly field: RefinementField
  /** The baseline the write left: a stored value that differs is a person's edit, never overwritten. */
  readonly baselineValue: unknown
  /**
   * Each source value as the record shows it (the records API's shape: a
   * checkbox as `true` or `false`). The provider is sent these, never the
   * database's own text form.
   */
  readonly showSources: (
    stored: Readonly<Record<string, unknown>>
  ) => Readonly<Record<string, unknown>>
  /**
   * Whether the table's `block` data-protection rules refuse an output for
   * this field: such an output is not stored, the field keeping what it held.
   */
  readonly refusesOutput: (field: string, value: unknown) => boolean
  /** The record as the caller just read it, saving the refinement its own first read. */
  readonly readAtStart?: RefinementSnapshot
  /**
   * The signed-in person whose write this refinement follows, from her session
   * or the write's transaction; absent for a write no person made, which
   * counts against the app's refinement budget only.
   */
  readonly requesterId?: string
}

/**
 * Terminal refinement outcome (mirrors the status lifecycle): `proposed` is a
 * reviewed field's, whose answer waits as a proposal instead of being written.
 */
export type RefineOutcome = 'refined' | 'failed' | 'skipped' | 'noop' | 'proposed'

/** The worker: provider call, status writes and the origin-marked write-back. */
export type AiComputeRefine = (
  input: RefineAiComputeFieldInput
) => Effect.Effect<
  RefineOutcome,
  AiComputeStoreError,
  AiService | AiComputeStatusRepository | RefinementPacing
>
