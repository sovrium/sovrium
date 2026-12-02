/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'

/**
 * API contract for the proposals of an AI field declared `review: true`.
 *
 * - `POST /api/tables/{tableId}/proposals` asks the model for proposals on
 *   records that already exist, through the app's ordinary AI field queue.
 *   Answered 202 with how many were asked for; the proposals then show in each
 *   record's `_aiCompute` block as they arrive.
 * - `POST /api/tables/{tableId}/proposals/dismiss` removes the waiting
 *   proposals of the named records, which keep the value they hold.
 *
 * Accepting a proposal is not a request of its own: it is the ordinary record
 * update writing the proposal's value.
 *
 * Both need a session (401), and a caller who may read the field and every one
 * of its source fields, write the field, and update each named record; anything
 * else, including a field that is not reviewed, answers 404 before any model
 * call. 400 for no record, more than {@link MAX_PROPOSAL_RECORDS}, or a body of
 * another shape; 503 when asking with no AI provider configured.
 */

/** The most records one request names. @public */
export const MAX_PROPOSAL_RECORDS = 100

const recordIdSchema = Schema.Union([Schema.String, Schema.Int]).annotate({
  description: 'A record id of the table',
})

/** Request body of both proposal requests. @public */
export const proposalsRequestSchema = Schema.Struct({
  field: Schema.String.pipe(
    Schema.annotate({ description: 'The reviewed AI field the proposals are for' }),
    Schema.check(Schema.isMinLength(1))
  ),
  recordIds: Schema.Array(recordIdSchema).pipe(
    Schema.annotate({
      description: `The records, from 1 to ${MAX_PROPOSAL_RECORDS}`,
    }),
    Schema.check(
      Schema.isMinLength(1, { message: 'name at least one record' }),
      Schema.isMaxLength(MAX_PROPOSAL_RECORDS, {
        message: `name at most ${MAX_PROPOSAL_RECORDS} records`,
      })
    )
  ),
})

/** @public */
export type ProposalsRequest = Schema.Schema.Type<typeof proposalsRequestSchema>

/** Response of `POST /api/tables/{tableId}/proposals` (HTTP 202). @public */
export const proposalsRequestedResponseSchema = Schema.Struct({
  requested: Schema.Int.annotate({
    description:
      'How many records a proposal was asked for (the records whose sources hold something)',
  }),
})

/** @public */
export type ProposalsRequestedResponse = Schema.Schema.Type<typeof proposalsRequestedResponseSchema>

/** Response of `POST /api/tables/{tableId}/proposals/dismiss` (HTTP 200). @public */
export const proposalsDismissedResponseSchema = Schema.Struct({
  dismissed: Schema.Int.annotate({
    description: 'How many waiting proposals were removed',
  }),
})

/** @public */
export type ProposalsDismissedResponse = Schema.Schema.Type<typeof proposalsDismissedResponseSchema>
