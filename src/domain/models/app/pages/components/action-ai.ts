/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/*
 * The two page actions that put one of the app's agents to work on a table
 * from a button: `openAiSummary` (a summary of a view, and questions about it)
 * and `openAiDrafts` (records drafted by the agent, which the person reviews
 * and creates herself). Both are discriminated on `action`, like `openImport`,
 * because they open a surface rather than run an operation.
 *
 * Both read and write as the signed-in person: the rows sent to the model are
 * the ones she may read, masked as she reads them, and a draft becomes a record
 * only through her own create. The agent lends its model, its system prompt and
 * its limits; its tools are never offered during either.
 */

import { Schema } from 'effect'

/** The table a page AI action works on. */
const aiActionTable = (description: string) =>
  Schema.String.pipe(
    Schema.annotate({ description, examples: ['customer_feedback'] }),
    Schema.check(Schema.isMinLength(1))
  )

/** The agent a page AI action borrows. */
const aiActionAgent = Schema.String.pipe(
  Schema.annotate({
    description:
      "The name of one of the app's agents. Its model, system prompt and limits are used; its tools are not. The agent's `tools.tables` must list `table`.",
    examples: ['insights'],
  }),
  Schema.check(Schema.isMinLength(1))
)

/** The fields of the table a page AI action names, by name. */
const aiActionFields = (description: string, defaultNote: string) =>
  Schema.Array(Schema.String.pipe(Schema.check(Schema.isMinLength(1)))).pipe(
    Schema.annotate({ description, defaultNote, examples: [['comment', 'rating']] }),
    Schema.check(Schema.isMinLength(1), Schema.isMaxLength(50))
  )

/**
 * Open AI Summary action - a summary of a view, written by one of the app's agents.
 *
 * A panel opens and shows what the agent writes about the rows of `view` that
 * the signed-in person may read; under it, a box asks a question about the same
 * rows. Drawn only for a signed-in reader of the table (and of the view).
 *
 * @example
 * ```yaml
 * - type: button
 *   content: Summarise the feedback
 *   action: { action: openAiSummary, table: customer_feedback, view: this_week, agent: insights }
 * ```
 */
export const OpenAiSummaryActionSchema = Schema.Struct({
  action: Schema.Literal('openAiSummary').annotate({
    description:
      'Set to `openAiSummary` to open a panel with a summary of `table` written by `agent`.',
  }),
  table: aiActionTable('The table whose rows are summarised (validated against app.tables)'),
  view: Schema.optional(
    Schema.String.pipe(
      Schema.annotate({
        description:
          "The view of the table to summarise: its filters, sorts and fields. The table's own rows and fields when left out.",
        examples: ['this_week'],
      }),
      Schema.check(Schema.isMinLength(1))
    )
  ),
  agent: aiActionAgent,
  fields: Schema.optional(
    aiActionFields(
      'The fields sent to the model. A field the person may not read is never sent, nor a write-only or encrypted one.',
      "the view's fields, or the table's, that the person may read"
    )
  ),
  questions: Schema.optional(
    Schema.Boolean.annotate({
      description:
        'Whether the panel offers a box to ask a question about the same rows once the summary is shown.',
      defaultNote: 'true',
    })
  ),
}).annotate({
  title: 'Open AI Summary Action',
  description:
    'Opens a panel with a summary of a view written by one of the app’s agents, and a box to ask a question about the same rows. The rows are those the signed-in person may read. Drawn only for a signed-in reader of the table. Discriminated by the `action: openAiSummary` literal (not `type`).',
})

/** @public */
export type OpenAiSummaryAction = Schema.Schema.Type<typeof OpenAiSummaryActionSchema>

/**
 * Open AI Drafts action - records drafted by one of the app's agents.
 *
 * A dialog asks what to write and how many (one to `maxCount`); the agent
 * proposes that many drafts of `fields`, shown for review. Nothing is written
 * until the person creates the drafts she keeps, through the table's ordinary
 * create, with her own permissions. Drawn only for a signed-in account the
 * table lets create records.
 *
 * @example
 * ```yaml
 * - type: button
 *   content: Draft posts with AI
 *   action: { action: openAiDrafts, table: blog_posts, agent: copywriter, fields: [title, summary], maxCount: 10 }
 * ```
 */
export const OpenAiDraftsActionSchema = Schema.Struct({
  action: Schema.Literal('openAiDrafts').annotate({
    description:
      'Set to `openAiDrafts` to open a dialog where `agent` drafts records of `table` for review.',
  }),
  table: aiActionTable('The table the drafts are records of (validated against app.tables)'),
  agent: aiActionAgent,
  fields: aiActionFields(
    'The fields the drafts fill: text, number, date, checkbox or single-select fields the person may write.',
    'none: required'
  ),
  maxCount: Schema.optional(
    Schema.Int.annotate({
      description:
        'The most drafts one request may ask for, from 1 to 20. The dialog offers 1 to this number.',
      defaultNote: '5',
    }).pipe(Schema.check(Schema.isGreaterThanOrEqualTo(1), Schema.isLessThanOrEqualTo(20)))
  ),
}).annotate({
  title: 'Open AI Drafts Action',
  description:
    'Opens a dialog where one of the app’s agents drafts one or more records from a prompt. The person reviews the drafts and creates the ones she keeps; nothing is written before. Drawn only for a signed-in account the table lets create records. Discriminated by the `action: openAiDrafts` literal (not `type`).',
})

/** @public */
export type OpenAiDraftsAction = Schema.Schema.Type<typeof OpenAiDraftsActionSchema>
