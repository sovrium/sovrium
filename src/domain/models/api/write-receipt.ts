/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Wire contract of the write receipt: what a write answer says it changed.
 *
 * A page sends, with each write, a mutation id of its own choosing. The
 * answer names the tables and records the write changed — its own commit, and
 * an automation run it started that ended before the answer — so the page can
 * refresh exactly the elements that read them. The change events of the write
 * carry the mutation id back to the session that made it, so the page can
 * recognise its own change among everyone's.
 *
 * Four headers, each holding compact JSON (all values are engine-generated
 * identifiers and numbers, so the text stays ASCII):
 *
 * - `X-Sovrium-Mutation-Id` (request): a correlation token, never a permission
 *   and never a one-time token. A malformed value is refused with 400 before
 *   anything else is checked.
 * - `X-Sovrium-Wrote` (answer of a write): {@link writeReceiptSchema}.
 * - `X-Sovrium-Read-Set` (answer of an automation entry point whose run read
 *   tables): {@link readSetSchema}.
 * - `X-Sovrium-Min-Generation` (request of a read): {@link generationFloorSchema};
 *   a hint, never refused, ignored when malformed.
 *
 * Every table and every record id in a receipt or a read set is filtered by
 * what the caller may read: a table she may not read is left out, a record she
 * may read neither before nor after the write gives no id, and a table with no
 * such record left is left out entirely. A record she could read before the
 * write and cannot after it is also listed in its entry's `gone`, so the page
 * removes it from its lists without reading anything.
 */

import { Schema } from 'effect'
import { optionalField } from '@/domain/kernel/config-parsing/optional-field'

/**
 * The request header a page sends its mutation id in.
 * @public
 */
export const MUTATION_ID_HEADER = 'X-Sovrium-Mutation-Id'

/**
 * The answer header naming what a write changed.
 * @public
 */
export const WRITE_RECEIPT_HEADER = 'X-Sovrium-Wrote'

/**
 * The answer header naming what an automation entry point's run read.
 * @public
 */
export const READ_SET_HEADER = 'X-Sovrium-Read-Set'

/**
 * The request header a read sends the generations it must be at least as fresh as.
 * @public
 */
export const MIN_GENERATION_HEADER = 'X-Sovrium-Min-Generation'

/** The longest mutation id accepted. */
export const MUTATION_ID_MAX_LENGTH = 64

/** What a mutation id is made of: 1 to 64 letters, digits, `-` or `_`. */
export const MUTATION_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/

/** Past this many ids in one receipt, every table is listed without its ids. */
export const WRITE_RECEIPT_MAX_IDS = 100

/**
 * The longest header value, in bytes. A receipt or read set still longer once
 * its ids are dropped loses tables from the end and says `incomplete`.
 */
export const WRITE_RECEIPT_MAX_BYTES = 4096

/**
 * A mutation id: 1 to 64 letters, digits, `-` or `_`. A UUID and a base64url
 * token both fit. Anything else in the header is refused with 400.
 */
export const mutationIdSchema = Schema.String.annotate({
  description:
    'A token the page chooses for one write, to recognise the change events that write causes. 1 to 64 letters, digits, "-" or "_". Never a permission and never a one-time token.',
  examples: ['2f1c9a0e-7b3d-4c55-9e21-8d0f6a4b7c12'],
}).pipe(Schema.check(Schema.isPattern(MUTATION_ID_PATTERN)))

/** A table's write generation: a whole number bumped after each commit to the table. */
export const writeGenerationSchema = Schema.Finite.annotate({
  description:
    "The table's write generation, a whole number bumped after each commit that writes it, before the answer is sent",
  examples: [12],
}).pipe(Schema.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0)))

const tableNameSchema = Schema.String.annotate({
  description: 'The table, by the name the records API uses',
  examples: ['orders'],
}).pipe(Schema.check(Schema.isMinLength(1)))

/** One table a write changed. */
export const writeReceiptTableSchema = Schema.Struct({
  table: tableNameSchema,
  generation: writeGenerationSchema,
  ids: optionalField(
    Schema.Array(
      Schema.String.annotate({ description: 'A record id, as the records API writes it' })
    ).annotate({
      description:
        'The ids of the records written that the caller may read, each once, in the order written. Absent: read the whole table again.',
      examples: [['41', '42']],
    })
  ),
  gone: optionalField(
    Schema.Array(
      Schema.String.annotate({ description: 'A record id, as the records API writes it' })
    ).annotate({
      description:
        'The ids of the records written that the caller could read before the write and can no longer read after it, each also listed in ids. Absent when there are none, and whenever ids is absent.',
      examples: [['41']],
    })
  ),
}).annotate({ identifier: 'WriteReceiptTable' })

/** The value of `X-Sovrium-Wrote`. */
export const writeReceiptSchema = Schema.Struct({
  tables: Schema.Array(writeReceiptTableSchema).annotate({
    description:
      'Each table the request wrote, directly or through a run that ended before the answer, that the caller may read, sorted by name',
  }),
  pending: optionalField(
    Schema.Literal(true).annotate({
      description:
        'A run the request started was still running when the answer left; its later writes arrive as change events carrying the mutation id',
    })
  ),
  incomplete: optionalField(
    Schema.Literal(true).annotate({
      description:
        'Tables were dropped to keep the header within 4,096 bytes; read again everything the page shows',
    })
  ),
}).annotate({ identifier: 'WriteReceipt' })

/** The value of `X-Sovrium-Wrote`, as the header carries it. */
export const writeReceiptHeaderSchema = Schema.fromJsonString(writeReceiptSchema)

/** One table a run read. */
export const readSetTableSchema = Schema.Struct({
  table: tableNameSchema,
  generation: writeGenerationSchema,
}).annotate({ identifier: 'ReadSetTable' })

/** The value of `X-Sovrium-Read-Set`. */
export const readSetSchema = Schema.Struct({
  tables: Schema.Array(readSetTableSchema).annotate({
    description:
      'Each table the run read rows from that the caller may read, with its generation when it was read, sorted by name',
  }),
  incomplete: optionalField(
    Schema.Literal(true).annotate({
      description: 'Tables were dropped to keep the header within 4,096 bytes',
    })
  ),
}).annotate({ identifier: 'ReadSet' })

/** The value of `X-Sovrium-Read-Set`, as the header carries it. */
export const readSetHeaderSchema = Schema.fromJsonString(readSetSchema)

/**
 * The value of `X-Sovrium-Min-Generation`: for each table, the generation the
 * answer must be at least as fresh as. Inert while every read is live; a value
 * that does not decode is ignored, never refused.
 */
export const generationFloorSchema = Schema.Record(tableNameSchema, writeGenerationSchema).annotate(
  {
    identifier: 'GenerationFloor',
    description:
      'For each table, the generation a read must be at least as fresh as; a process that has not reached it reads live',
    examples: [{ orders: 12 }],
  }
)

/** The value of `X-Sovrium-Min-Generation`, as the header carries it. */
export const generationFloorHeaderSchema = Schema.fromJsonString(generationFloorSchema)

/** @public */
export type MutationId = Schema.Schema.Type<typeof mutationIdSchema>
/** @public */
export type WriteReceipt = Schema.Schema.Type<typeof writeReceiptSchema>
/** @public */
export type WriteReceiptTable = Schema.Schema.Type<typeof writeReceiptTableSchema>
/** @public */
export type ReadSet = Schema.Schema.Type<typeof readSetSchema>
/** @public */
export type GenerationFloor = Schema.Schema.Type<typeof generationFloorSchema>
