/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Asking for, and dismissing, the proposals of a reviewed AI field on records
 * that already exist.
 *
 * Asking enqueues the field's ordinary refinement for each record (its queue,
 * its pace, the person's share, the provider precedence resolver): there is no
 * second model call path, and the answer waits as a proposal, never written
 * into the record. Dismissing ends the waiting proposals, each field keeping
 * its value.
 *
 * Who may do either is decided by the route BEFORE this runs (a session, the
 * field and every source readable, the field writable, each record
 * updatable); these programs trust only the field to be reviewed, and check
 * that again.
 */

import { Cause, Effect } from 'effect'
import {
  AiComputeStatusRepository,
  type AiComputeStoreError,
} from '@/application/ports/repositories/ai/ai-compute-status-repository'
import { startInTrackedBackground } from '@/application/use-cases/automations/tracked-background'
import { areSourcesEmpty } from '@/domain/models/app/tables/ai-compute-baseline'
import { showSourcesOf } from '@/domain/models/app/tables/ai-compute-build-request'
import {
  resolveNamedRecordIds,
  reviewedFieldOf,
} from '@/domain/models/app/tables/ai-review-service'
import { refusesComputedOutput } from '@/domain/models/app/tables/data-protection-service'
import { isAiComputeFieldType } from '@/domain/models/app/tables/fields/field-types/ai/ai-field-types'
import { findTableByName } from '@/domain/models/app/tables/table-lookup-service'
import { logError } from '@/infrastructure/logging/logger'
import { refineAiComputeField } from './refine-field'
import { describeRefinementFailure } from './refinement-failure-log'
import type { RefineAiComputeFieldInput } from '@/application/ports/contracts/ai-compute-refine'
import type { AiService } from '@/application/ports/services/ai-service'
import type { AutomationFiberBridge } from '@/application/ports/services/automation-fiber-bridge'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { RefinementPacing } from '@/application/ports/services/refinement-pacing'
import type { App } from '@/domain/models/app'
import type { AiComputeKind } from '@/domain/models/app/tables/ai-compute-baseline'
import type { Fields } from '@/domain/models/app/tables/fields'

type AiComputeField = Extract<Fields[number], { readonly type: AiComputeKind }>

const isAiComputeField = (field: Fields[number]): field is AiComputeField =>
  isAiComputeFieldType(field.type)

/** The reviewed field and the records a proposal request names. */
export interface ProposalTarget {
  readonly app: App
  readonly tableName: string
  readonly fieldName: string
  readonly recordIds: readonly string[]
}

/**
 * The rows a proposal request names, resolved in ONE bound query to the live
 * rows of the table, each as its own id and once: `undefined` when any named
 * id matches no live row (missing, or in the trash). The caller keeps only ids
 * a key of the table could hold.
 */
export const resolveProposalRecords = (
  tableName: string,
  recordIds: readonly string[]
): Effect.Effect<
  readonly string[] | undefined,
  AiComputeStoreError,
  AiComputeStatusRepository | OrganizationBoundary
> =>
  Effect.gen(function* () {
    const store = yield* AiComputeStatusRepository
    const named = [...new Set(recordIds)]
    return resolveNamedRecordIds(named, yield* store.readLiveRecordIds(tableName, named))
  }).pipe(Effect.withSpan('ai-compute.resolve-proposal-records', { attributes: { tableName } }))

/** One record's refinement, built from the field as the running config declares it. */
const refinementOf = (
  target: ProposalTarget,
  recordId: string,
  baselineValue: unknown,
  requesterId: string
): RefineAiComputeFieldInput | undefined => {
  const { app, tableName, fieldName } = target
  const table = findTableByName(app.tables, tableName)
  const reviewed = reviewedFieldOf(app, tableName, fieldName)
  const field = table?.fields
    .filter(isAiComputeField)
    .find((candidate) => candidate.name === fieldName)
  if (table === undefined || reviewed === undefined || field === undefined) return undefined
  return {
    appId: app.name,
    tableName: table.name,
    recordId,
    fieldName,
    kind: field.type,
    field,
    baselineValue,
    showSources: showSourcesOf(app, table.name),
    refusesOutput: refusesComputedOutput(table),
    requesterId,
  }
}

/** A detached refinement, its failure logged with no record content. */
const refinedInBackground = (
  input: RefineAiComputeFieldInput
): Effect.Effect<void, never, AiService | AiComputeStatusRepository | RefinementPacing> =>
  refineAiComputeField(input).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() =>
        logError(
          `[ai-compute] asked proposal failed for ${input.tableName}.${input.fieldName}: ${describeRefinementFailure(Cause.squash(cause))}`
        )
      )
    ),
    // effect-swallow: logged above; the request already answered 202, and
    // the field's status records what the refinement reached.
    Effect.ignore
  )

/**
 * Ask for a proposal on each named record whose sources hold something, as
 * `requesterId` (her share). Resolves to how many were asked for; the
 * refinements run in the server's tracked background, outliving the request.
 */
export const askForProposals = (
  target: ProposalTarget,
  requesterId: string
): Effect.Effect<
  number,
  AiComputeStoreError,
  AiComputeStatusRepository | AiService | RefinementPacing | AutomationFiberBridge
> =>
  Effect.gen(function* () {
    const reviewed = reviewedFieldOf(target.app, target.tableName, target.fieldName)
    if (reviewed === undefined) return 0
    const store = yield* AiComputeStatusRepository
    const unique = [...new Set(target.recordIds)]
    const snapshots = yield* Effect.forEach(unique, (recordId) =>
      Effect.map(
        store.readSnapshot(target.tableName, recordId, reviewed.name, reviewed.sourceFields),
        (snapshot) => ({ recordId, snapshot })
      )
    )
    const inputs = snapshots.flatMap(({ recordId, snapshot }) => {
      if (snapshot === undefined || snapshot.deleted === true) return []
      if (areSourcesEmpty(reviewed.sourceFields, snapshot.sources)) return []
      const input = refinementOf(target, recordId, snapshot.value, requesterId)
      return input === undefined ? [] : [input]
    })
    if (inputs.length > 0) {
      yield* startInTrackedBackground(
        'ai-compute',
        Effect.forEach(inputs, refinedInBackground, { discard: true })
      )
    }
    return inputs.length
  }).pipe(
    Effect.withSpan('ai-compute.ask-for-proposals', {
      attributes: { 'ai.table': target.tableName, 'ai.field': target.fieldName },
    })
  )

/** End the waiting proposals of the named records; resolves to how many ended. */
export const dismissProposals = (
  target: ProposalTarget
): Effect.Effect<number, AiComputeStoreError, AiComputeStatusRepository> =>
  Effect.gen(function* () {
    if (reviewedFieldOf(target.app, target.tableName, target.fieldName) === undefined) return 0
    const store = yield* AiComputeStatusRepository
    return yield* store.dismissProposals(target.app.name, target.tableName, target.fieldName, [
      ...new Set(target.recordIds),
    ])
  }).pipe(
    Effect.withSpan('ai-compute.dismiss-proposals', {
      attributes: { 'ai.table': target.tableName, 'ai.field': target.fieldName },
    })
  )
