/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'

/**
 * API contract for `POST /api/ai/drafts`: records of one table drafted by one
 * of the app's agents, for the page action `openAiDrafts`.
 *
 * Nothing is written: the answer holds the drafts, and a draft becomes a record
 * only when the caller creates it through the table's ordinary create, with her
 * own permissions. The pair of table and agent must be one an `openAiDrafts` on
 * a page she may visit declares, and she must be allowed to create records of
 * the table; anything else answers 404.
 *
 * Refusals use the ordinary error envelope: 400 for an empty prompt, a prompt
 * over 2,000 characters or a count outside 1 to the action's `maxCount`, 401
 * without a session, 404 as above, 429 when her allowance with the agent, the
 * agent's daily budget or her chat rate limit is spent, 502 when the model's
 * answer holds no usable draft, 503 when no AI provider is configured.
 */

/** Request body of `POST /api/ai/drafts`. @public */
export const aiDraftsRequestSchema = Schema.Struct({
  table: Schema.String.annotate({ description: 'The table the drafts are records of' }).pipe(
    Schema.check(Schema.isMinLength(1))
  ),
  agent: Schema.String.annotate({ description: 'The agent the page action names' }).pipe(
    Schema.check(Schema.isMinLength(1))
  ),
  prompt: Schema.String.annotate({
    description: 'What to write, in the caller’s words, at most 2,000 characters',
  }).pipe(Schema.check(Schema.isMinLength(1), Schema.isMaxLength(2000))),
  count: Schema.Int.annotate({
    description: "How many drafts to write, from 1 to the action's `maxCount`",
  }).pipe(Schema.check(Schema.isGreaterThanOrEqualTo(1), Schema.isLessThanOrEqualTo(20))),
})

/** @public */
export type AiDraftsRequest = typeof aiDraftsRequestSchema.Type

/** One draft: a value for each of the action's fields the model filled. */
const aiDraftSchema = Schema.Struct({
  fields: Schema.Record(Schema.String, Schema.Unknown).annotate({
    description:
      "The draft's values, keyed by field name: only the action's fields, each already checked against its field's type",
  }),
})

/** Response of `POST /api/ai/drafts` (HTTP 200). @public */
export const aiDraftsResponseSchema = Schema.Struct({
  drafts: Schema.Array(aiDraftSchema).annotate({
    description:
      'The drafts, at most the count asked for; a value the model wrote that its field refuses is left out of its draft',
  }),
  agent: Schema.String.annotate({ description: 'The agent that wrote them' }),
})

/** @public */
export type AiDraftsResponse = typeof aiDraftsResponseSchema.Type
