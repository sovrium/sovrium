/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { optionalField } from '@/domain/kernel/config-parsing/optional-field'

/**
 * API contract for `POST /api/ai/summaries`: a summary of a view of one table,
 * written by one of the app's agents, for the page action `openAiSummary`.
 *
 * The rows sent to the model are those the signed-in caller may read, masked
 * as she reads them. The pair of table (and view) and agent must be one an
 * `openAiSummary` on a page she may visit declares; any other answers 404, as
 * does a table or a view she may not read. The summary is plain text; nothing
 * of it is stored.
 *
 * Refusals use the ordinary error envelope: 400 for a question over 1,000
 * characters, 401 without a session, 404 as above, 429 when her allowance with
 * the agent, the agent's daily budget or her chat rate limit is spent, 503 when
 * no AI provider is configured.
 */

/** Request body of `POST /api/ai/summaries`. @public */
export const aiSummaryRequestSchema = Schema.Struct({
  table: Schema.String.annotate({ description: 'The table whose rows are summarised' }).pipe(
    Schema.check(Schema.isMinLength(1))
  ),
  view: optionalField(
    Schema.String.annotate({
      description: "The view of the table; the table's own rows when left out",
    }).pipe(Schema.check(Schema.isMinLength(1)))
  ),
  agent: Schema.String.annotate({
    description: 'The agent the page action names',
  }).pipe(Schema.check(Schema.isMinLength(1))),
  question: optionalField(
    Schema.String.annotate({
      description:
        'A question about the same rows, at most 1,000 characters. Without it, the agent writes a summary.',
    }).pipe(Schema.check(Schema.isMinLength(1), Schema.isMaxLength(1000)))
  ),
})

/** @public */
export type AiSummaryRequest = typeof aiSummaryRequestSchema.Type

/** Response of `POST /api/ai/summaries` (HTTP 200). @public */
export const aiSummaryResponseSchema = Schema.Struct({
  text: Schema.String.annotate({
    description: 'What the agent wrote: the summary, or the answer to the question, as plain text',
  }),
  agent: Schema.String.annotate({ description: 'The agent that wrote it' }),
  rowsRead: Schema.Int.annotate({
    description: 'How many rows were sent to the model',
  }).pipe(Schema.check(Schema.isGreaterThanOrEqualTo(0))),
  rowsInView: Schema.Int.annotate({
    description: 'How many rows of the view the caller may read',
  }).pipe(Schema.check(Schema.isGreaterThanOrEqualTo(0))),
  truncated: Schema.Boolean.annotate({
    description:
      'True when the view holds more rows than `SOVRIUM_AI_SUMMARY_MAX_ROWS` and only the first were sent',
  }),
})

/** @public */
export type AiSummaryResponse = typeof aiSummaryResponseSchema.Type
