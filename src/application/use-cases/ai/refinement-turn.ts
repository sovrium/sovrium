/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The provider call of one AI-compute refinement, run inside its pacing turn.
 *
 * Once the refinement's turn comes, the record is read again, the request is
 * built from what it holds now, and the provider is asked. What the turn found
 * is handed back to the refinement step (`refine-field.ts`), which settles the
 * field's status from it.
 */

import { Effect } from 'effect'
import {
  AiComputeStatusRepository,
  type AiComputeStoreError,
  type RefinementSnapshot,
} from '@/application/ports/repositories/ai/ai-compute-status-repository'
import { AiService } from '@/application/ports/services/ai-service'
import { areSourcesEmpty } from '@/domain/models/app/tables/ai-compute-baseline'
import {
  buildAiComputeChatRequest,
  refinementRequestOf,
} from '@/domain/models/app/tables/ai-compute-build-request'
import type { RefineAiComputeFieldInput } from '@/application/ports/contracts/ai-compute-refine'
import type { RefinementPacing } from '@/application/ports/services/refinement-pacing'

/** What a turn found: the record gone, trashed or its sources emptied, nothing to ask, or a reply. */
export type RefinementTurn =
  | { readonly _tag: 'gone' }
  | { readonly _tag: 'emptied' }
  | { readonly _tag: 'trashed' }
  | { readonly _tag: 'no-request' }
  | {
      readonly _tag: 'asked'
      readonly read: RefinementSnapshot
      readonly reply:
        | { readonly _tag: 'Success'; readonly success: { readonly content: string } }
        | { readonly _tag: 'Failure'; readonly failure: { readonly message: string } }
    }

/** Inside the permit: read the record, build the request from it, and ask the provider. */
export const callInTurn = (
  input: RefineAiComputeFieldInput
): Effect.Effect<
  RefinementTurn,
  AiComputeStoreError,
  AiService | AiComputeStatusRepository | RefinementPacing
> =>
  Effect.gen(function* () {
    const store = yield* AiComputeStatusRepository
    const read = yield* store.readSnapshot(
      input.tableName,
      input.recordId,
      input.fieldName,
      input.field.sourceFields
    )
    if (read === undefined) return { _tag: 'gone' } as const
    if (read.deleted === true) return { _tag: 'trashed' } as const
    // Emptied while it waited: the write took the status, and nothing is sent.
    if (areSourcesEmpty(input.field.sourceFields, read.sources)) return { _tag: 'emptied' } as const
    const request = buildAiComputeChatRequest({
      kind: input.kind,
      ...refinementRequestOf(input.field, input.showSources(read.sourceValues)),
      baselineValue: stringOrUndefined(read.value),
    })
    if (!request) return { _tag: 'no-request' } as const
    const ai = yield* AiService
    const reply = yield* ai.chat(request).pipe(Effect.result)
    return { _tag: 'asked', read, reply } as const
  }).pipe(
    Effect.withSpan('ai-compute.refinement-turn', {
      attributes: { 'ai.table': input.tableName, 'ai.field': input.fieldName },
    })
  )

/** Carry the baseline value through as the categorize prompt's chosen hint. */
const stringOrUndefined = (value: unknown): string | undefined =>
  typeof value === 'string' ? value : undefined
