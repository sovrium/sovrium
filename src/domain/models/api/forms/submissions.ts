/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { looseIsoDateTime, uuid } from '@/domain/kernel/config-parsing/formats'
import { optionalField } from '@/domain/kernel/config-parsing/optional-field'
import { paginationSchema } from '../common'
import { withDefault } from '../schema-defaults'
import { formNameSchema } from './forms'

/**
 * Submission lifecycle status — mirrors the form_submissions ledger column.
 *
 * - received: just created, dual-write in progress
 * - processing: bound table written, automation invocation pending
 * - done: bound table + automation both succeeded
 * - failed: ledger row preserved with status_reason; submission writes may still
 *   have committed (per the forms submission storage requirement non-rollback contract)
 * - spam: caught by honeypot or rate limiter; never reached automation/table
 */
export const submissionStatusSchema = Schema.Literals([
  'received',
  'processing',
  'done',
  'failed',
  'spam',
]).annotate({ description: 'Submission lifecycle state' })

/**
 * Body of `POST /api/forms/{name}/submissions`.
 *
 * The shape of `data` is dynamic (depends on the form's fields[]), so the API
 * schema accepts an opaque record. Server-side validation against the form's
 * Effect Schema enforces field types, required-ness, and conditional rules.
 *
 * `files` is a separate map keyed by field name, populated from the multipart
 * upload boundary; the API schema accepts file metadata only (the actual
 * upload bytes go through the bucket service).
 */
export const createSubmissionRequestSchema = Schema.Struct({
  data: Schema.Record(Schema.String, Schema.Unknown).annotate({
    description: 'Submitted field values keyed by field name',
  }),
}).annotate({ identifier: 'CreateSubmissionRequest' })

/** The position of a form's ending, counted from 1: a positive whole number. */
const endingPositionSchema = (description: string) =>
  Schema.Int.annotate({ description }).pipe(Schema.check(Schema.isGreaterThanOrEqualTo(1)))

/**
 * Response for `POST /api/forms/{name}/submissions` from a JSON client. A native
 * form post is answered with a redirect instead.
 */
export const submissionResponseSchema = Schema.Struct({
  submissionId: Schema.NullOr(Schema.String).annotate({
    description: 'Submission ledger row id, or null when no ledger row was kept for this answer',
  }),
  linkedRecordId: Schema.NullOr(Schema.String).annotate({
    description: 'Id of the row written to the bound table, or null when no row was written',
  }),
  record: Schema.Record(Schema.String, Schema.Unknown).annotate({
    description: 'The accepted values keyed by field name',
  }),
  editUrl: optionalField(
    Schema.String.annotate({
      description: 'Private link to edit this answer, for a form that allows editing it',
    })
  ),
  manageUrl: optionalField(
    Schema.String.annotate({
      description:
        'Private link to cancel or move the booking, /forms/{name}/booking/{token}, for a form with an appointment question',
    })
  ),
  ending: optionalField(
    endingPositionSchema(
      "Position (from 1) of the ending the server chose from the accepted answers, absent when the form's own success applies"
    )
  ),
  answerCopy: optionalField(
    Schema.Literals(['sent', 'unsent']).annotate({
      description:
        'What became of the copy of the answers the respondent asked to receive by email: `sent` once it is handed to the mail transport, `unsent` when it was not; absent when she did not ask or is not offered one',
    })
  ),
  resultsUrl: optionalField(
    Schema.String.annotate({
      description:
        "Address of the form's results summary, for a respondent its audience admits; absent otherwise",
    })
  ),
  resultUrl: optionalField(
    Schema.String.annotate({
      description:
        "Address of the respondent's own result page, for a quiz released to its respondents; absent otherwise",
    })
  ),
  quizScore: optionalField(
    Schema.Struct({
      score: Schema.Finite.annotate({ description: 'The points the accepted answers earned' }),
      maxScore: Schema.Finite.annotate({ description: 'The points of every graded question' }),
    }).annotate({
      description:
        'The score the server computed, for a quiz released on submit (`quiz.release.when: submit`); absent otherwise',
    })
  ),
  message: optionalField(
    Schema.String.annotate({
      description:
        "The chosen success's message with a quiz's `{{$score}}`, `{{$maxScore}}` and `{{$outcome}}` printed, for a quiz whose message prints them; absent otherwise",
    })
  ),
}).annotate({ identifier: 'SubmissionResponse' })

/** Response for an edit through a private link, from a JSON client. */
export const submissionEditResponseSchema = Schema.Struct({
  submissionId: Schema.String.annotate({ description: 'Id of the edited submission' }),
  ending: optionalField(
    endingPositionSchema(
      "Position (from 1) of the ending the edited answers chose, absent when the form's own success applies"
    )
  ),
}).annotate({ identifier: 'SubmissionEditResponse' })

/**
 * Response for `POST /api/forms/{name}/drafts`. The resume link travels only in
 * the mail, so the answer states when it expires and nothing else.
 */
export const formDraftSavedResponseSchema = Schema.Struct({
  expiresAt: looseIsoDateTime({ description: 'ISO 8601 timestamp when the resume link expires' }),
}).annotate({ identifier: 'FormDraftSavedResponse' })

/**
 * Response for `GET /api/forms/{name}/clock`: a timed form's signed start, as
 * its own page carries it, for a page that places the form.
 */
export const formClockResponseSchema = Schema.Struct({
  started: Schema.String.annotate({
    description: 'The signed start every step request and the submission send back',
  }),
  remainingMs: Schema.Int.annotate({
    description: 'Whole milliseconds left when it was read, never below zero',
  }).pipe(Schema.check(Schema.isGreaterThanOrEqualTo(0))),
}).annotate({ identifier: 'FormClockResponse' })

/**
 * Compact submission item for list endpoints.
 */
export const submissionSummarySchema = Schema.Struct({
  id: uuid(),
  formName: formNameSchema,
  status: submissionStatusSchema,
  submittedAt: looseIsoDateTime(),
  submitterUserId: Schema.NullOr(Schema.String),
}).annotate({ identifier: 'SubmissionSummary' })

/**
 * Response for `GET /admin/forms/{name}/submissions`.
 */
export const listSubmissionsResponseSchema = Schema.Struct({
  items: Schema.Array(submissionSummarySchema),
  pagination: paginationSchema,
}).annotate({ identifier: 'ListSubmissionsResponse' })

/**
 * Query parameters for `GET /admin/forms/{name}/submissions/export`.
 *
 * For result sets larger than 1000 rows, the endpoint returns 202 + a job id
 * instead of streaming directly (per the forms analytics and responses requirement AC 122).
 */
export const exportSubmissionsRequestSchema = Schema.Struct({
  format: Schema.Literals(['csv', 'json', 'xlsx'])
    .annotate({ description: 'Export file format' })
    .pipe(withDefault('csv')),
  status: optionalField(
    submissionStatusSchema.annotate({ description: 'Filter by lifecycle status' })
  ),
  from: optionalField(
    looseIsoDateTime({ description: 'Filter: submitted on or after this ISO 8601 timestamp' })
  ),
  to: optionalField(
    looseIsoDateTime({ description: 'Filter: submitted on or before this ISO 8601 timestamp' })
  ),
}).annotate({ identifier: 'ExportSubmissionsRequest' })

/** A practice quiz's « Check answer »: one graded question and the answer to check. */
export const quizCheckRequestSchema = Schema.Struct({
  question: Schema.String.annotate({ description: 'Name of the graded question to check' }),
  answer: Schema.optional(
    Schema.Unknown.annotate({ description: 'The answer given so far, as the form would send it' })
  ),
}).annotate({ identifier: 'QuizCheckRequest' })

/** What a practice quiz's check answers. */
export const quizCheckResponseSchema = Schema.Struct({
  right: Schema.Boolean.annotate({ description: 'Whether the answer is right' }),
  correct: Schema.Array(Schema.String).annotate({ description: 'The right answer or answers' }),
  message: Schema.String.annotate({
    description: 'Whether it is right and the right answer, worded in the page language',
  }),
  explanation: optionalField(
    Schema.String.annotate({
      description:
        'The explanation of the right answer a reviewer kept in the quiz’s explanations table, as written. Absent when the quiz keeps none for this question; a draft is never sent.',
    })
  ),
}).annotate({ identifier: 'QuizCheckResponse' })
