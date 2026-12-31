/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Wire contract of the batch read: `POST /api/reads`.
 *
 * A page that needs several reads asks for them in one request. Each entry is
 * exactly a `GET` the caller could have sent on its own, written as its path
 * and its query; each answer is exactly what that `GET` answers that caller:
 * the same status, the same body, error and not-found bodies included. The
 * batch adds no read the `GET`s would not allow and hides none they would.
 *
 * Only the record reads are batchable:
 *
 * - `/api/tables/<table>/records`, a records list
 * - `/api/tables/<table>/records/<record>`, one record
 * - `/api/tables/<table>/aggregate`, figures over a table
 * - `/api/tables/<table>/views/<view>/records`, a view's records
 *
 * The list itself lives in `batch-read-paths.ts`, which the browser's batching
 * reads too. Any other path is answered, for that entry only, the not-found
 * body of an unknown address, never a sign of whether such a route exists. The query is
 * a separate object rather than part of the path, so a path is matched as it
 * is written.
 */

import { Schema } from 'effect'
import { optionalField } from '@/domain/kernel/config-parsing/optional-field'
import { LIST_PARAMETER_MAX_LENGTH } from './list-parameter-bounds'

/** The most entries one batch may carry; a batch with more is refused whole. */
export const BATCH_READS_MAX_ENTRIES = 50

/** One query value: at most what a `GET` address carries, so an entry never carries more. */
const queryTextSchema = Schema.String.pipe(
  Schema.check(Schema.isMaxLength(LIST_PARAMETER_MAX_LENGTH))
)

/** One query parameter: a value, or the repeated values of a parameter sent several times. */
const queryValueSchema = Schema.Union([queryTextSchema, Schema.Array(queryTextSchema)])

/** One read of a batch: the `GET` it stands for, and the key its answer is returned under. */
export const batchReadEntrySchema = Schema.Struct({
  key: Schema.String.annotate({
    description:
      'Chosen by the caller, unique within the batch; the answer to this read carries the same key.',
    examples: ['deals-count'],
  }).pipe(Schema.check(Schema.isMinLength(1), Schema.isMaxLength(200))),
  path: Schema.String.annotate({
    description:
      'The path of the GET this entry stands for, without a query: a records list, one record, an aggregate, a view’s records or a record’s comment count under /api/tables, or a read model. Any other path is answered as an unknown address.',
    examples: ['/api/tables/deals/aggregate'],
  }).pipe(Schema.check(Schema.isMinLength(1), Schema.isMaxLength(2000))),
  query: optionalField(
    Schema.Record(Schema.String, queryValueSchema).annotate({
      description:
        'The query parameters of that GET, exactly as it would send them. A parameter sent several times is a list of its values.',
      examples: [{ aggregate: 'count', filter: '{"field":"stage","operator":"eq","value":"won"}' }],
    })
  ),
}).annotate({ identifier: 'BatchReadEntry' })

/** `POST /api/reads` request body. */
export const batchReadsRequestSchema = Schema.Struct({
  reads: Schema.Array(batchReadEntrySchema)
    .annotate({
      description: `The reads to answer, at most ${String(BATCH_READS_MAX_ENTRIES)}. A batch with more is refused whole and reads nothing. Every read counts against the caller's read budget, as the same GETs would.`,
    })
    .pipe(
      Schema.check(
        Schema.isMinLength(1),
        Schema.isMaxLength(BATCH_READS_MAX_ENTRIES),
        Schema.makeFilter((reads) =>
          new Set(reads.map((read) => read.key)).size === reads.length
            ? undefined
            : 'Each read of a batch needs its own key'
        )
      )
    ),
}).annotate({ identifier: 'BatchReadsRequest' })

/** The answer to one read of a batch. */
export const batchReadAnswerSchema = Schema.Struct({
  key: Schema.String.annotate({ description: 'The key the read was sent with.' }),
  status: Schema.Int.annotate({
    description:
      'The status the GET would have answered: 200, or the 4xx or 5xx of its own refusal (404 for a table, record or view the caller may not read, or an unknown address).',
    examples: [200, 404],
  }).pipe(Schema.check(Schema.isBetween({ minimum: 100, maximum: 599 }))),
  body: Schema.Unknown.annotate({
    description:
      'The JSON body the GET would have answered this caller, unchanged: its rows or figures, or its error body.',
  }),
}).annotate({ identifier: 'BatchReadAnswer' })

/** `POST /api/reads` response body: one answer per read, in the order the reads were sent. */
export const batchReadsResponseSchema = Schema.Struct({
  answers: Schema.Array(batchReadAnswerSchema).annotate({
    description: 'One answer per read, in the order the reads were sent.',
  }),
}).annotate({ identifier: 'BatchReadsResponse' })

/** @public */
export type BatchReadEntry = Schema.Schema.Type<typeof batchReadEntrySchema>
/** @public */
export type BatchReadsRequest = Schema.Schema.Type<typeof batchReadsRequestSchema>
/** @public */
export type BatchReadAnswer = Schema.Schema.Type<typeof batchReadAnswerSchema>
/** @public */
export type BatchReadsResponse = Schema.Schema.Type<typeof batchReadsResponseSchema>
