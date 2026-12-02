/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Which reviewed AI fields an update ACCEPTS the waiting proposal of.
 *
 * Accepting is not a request of its own: it is the ordinary update writing the
 * proposal's value, so it passed every check a value typed into the field
 * passes (field write rules, row rules, the field type's rules, required and
 * unique) before it gets here. What this decides is only the provenance: the
 * field's value came from a proposal when the caller wrote the waiting
 * proposal's value, in the form the field stores it, AND she may read the
 * field and every one of its sources, as the proposal itself is shown only to
 * such a reader. A matching value written by anyone else is a value she typed.
 */

import { Effect } from 'effect'
import { AiComputeStatusRepository } from '@/application/ports/repositories/ai/ai-compute-status-repository'
import { mayReadProposal, reviewedFieldsOf } from '@/domain/models/app/tables/ai-review-service'
import { isAcceptedProposal } from '@/domain/models/app/tables/ai-typed-value-service'
import { logError } from '@/infrastructure/logging/logger'
import type { App } from '@/domain/models/app'

/** The update an acceptance is read for: who writes which values into which record. */
export interface ProposalAcceptanceInput {
  readonly app: App
  readonly tableName: string
  readonly recordId: string
  readonly fields: Readonly<Record<string, unknown>>
  /** The writer's role; absent for a write no person made, which accepts nothing. */
  readonly userRole?: string | undefined
  readonly userGroups?: readonly string[] | undefined
}

/**
 * The reviewed fields of `input.fields` whose waiting proposal the update
 * accepts. A status that cannot be read is logged and accepts nothing: the
 * write still stores the value, recorded as typed.
 */
export const acceptedProposalsOf = (
  input: ProposalAcceptanceInput
): Effect.Effect<ReadonlySet<string>, never, AiComputeStatusRepository> => {
  const { app, tableName, recordId, fields, userRole } = input
  if (userRole === undefined) return Effect.succeed(new Set())
  const caller = { role: userRole, groups: input.userGroups ?? [] }
  const candidates = reviewedFieldsOf(app, tableName).filter(
    (field) => field.name in fields && mayReadProposal(app, tableName, caller, field.name)
  )
  if (candidates.length === 0) return Effect.succeed(new Set())
  return Effect.gen(function* () {
    const store = yield* AiComputeStatusRepository
    const accepted = yield* Effect.forEach(candidates, (field) =>
      Effect.map(
        store.readStatus({ appId: app.name, tableName, recordId, fieldName: field.name }),
        (status) =>
          status?.status === 'proposed' &&
          status.proposal !== undefined &&
          isAcceptedProposal({
            kind: field.kind,
            incoming: fields[field.name],
            proposal: status.proposal,
          })
            ? [field.name]
            : []
      )
    )
    return new Set(accepted.flat())
  }).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() => logError('[ai-compute] proposal status read failed', cause, { tableName }))
    ),
    // effect-swallow: logged above. The value is still written, checked as any
    // typed value; only its provenance is lost, so it is recorded as typed.
    Effect.orElseSucceed((): ReadonlySet<string> => new Set()),
    Effect.withSpan('ai-compute.accepted-proposals-of', { attributes: { tableName } })
  )
}

/**
 * Per record of a batch update, the reviewed fields whose waiting proposal it
 * writes and so accepts: {@link acceptedProposalsOf}, record by record. No
 * `userRole` (a batch that does not accept) accepts nothing.
 */
export const acceptedByRecordOf = (
  scope: Omit<ProposalAcceptanceInput, 'recordId' | 'fields'>,
  records: readonly {
    readonly id: string | number
    readonly fields: Readonly<Record<string, unknown>>
  }[]
): Effect.Effect<Readonly<Record<string, readonly string[]>>, never, AiComputeStatusRepository> =>
  Effect.map(
    Effect.forEach(records, (record) =>
      Effect.map(
        acceptedProposalsOf({ ...scope, recordId: String(record.id), fields: record.fields }),
        (accepted) => [String(record.id), [...accepted]] as const
      )
    ),
    (pairs) => Object.fromEntries(pairs.filter(([, fields]) => fields.length > 0))
  ).pipe(Effect.withSpan('ai-compute.accepted-by-record-of'))
