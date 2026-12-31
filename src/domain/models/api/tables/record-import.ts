/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { optionalField } from '@/domain/kernel/config-parsing/optional-field'
import { withDefault } from '../schema-defaults'
import { fieldValueSchema } from './tables'

/**
 * Wire contracts for a table's file import.
 *
 * `POST /api/tables/:table/records/import` writes one part of the file, and
 * `POST /api/tables/:table/records/import/check` answers what the import of the
 * WHOLE file would do, without writing. The check says which rows to send, in
 * which parts and with which strategy, so that the verdict on a row never
 * depends on the part it travels in. Before both,
 * `POST /api/tables/:table/records/import/columns` answers which field each
 * column of the file is, from its name alone.
 */

/** The most rows one import call writes. */
export const MAX_ROWS_PER_IMPORT_CALL = 100

/** The most rows one import check judges. */
export const MAX_ROWS_PER_IMPORT_CHECK = 50_000

/** The most columns one question about a file's columns names. */
export const MAX_COLUMNS_PER_IMPORT = 1000

// ============================================================================
// Shared pieces
// ============================================================================

/** One row of the file, in the record envelope. */
const importRowSchema = Schema.Struct({
  fields: Schema.Record(Schema.String, fieldValueSchema)
    .annotate({
      description:
        "Field values keyed by field name. A relationship field takes a record's id (a number) or the linked record's name (a text)",
    })
    .pipe(withDefault({})),
}).annotate({ description: 'One imported row.' })

/** What a `match` import does with the rows, one count per outcome. */
export const importOutcomesSchema = Schema.Struct({
  added: Schema.Finite.annotate({ description: 'Rows that are new records' }),
  alreadyHere: Schema.Finite.annotate({
    description: 'Rows the table already holds, with nothing to add',
  }),
  completed: Schema.Finite.annotate({
    description: 'Existing records whose empty fields are filled from the file',
  }),
  kept: Schema.Finite.annotate({
    description: 'Existing records left as they are because the file gives another value',
  }),
  leftOut: Schema.Finite.annotate({
    description: 'Rows left out because they could be several records',
  }),
}).annotate({ description: 'What becomes of the rows, one count per outcome' })

/** What the names given in one relationship field became. */
export const importLinkSummarySchema = Schema.Struct({
  field: Schema.String.annotate({ description: 'The relationship field that received names' }),
  tied: Schema.Finite.annotate({ description: 'Rows tied to a linked record' }),
  added: Schema.Array(
    Schema.String.annotate({ description: 'Name of a linked record, as the file first writes it' })
  ).annotate({ description: 'Names of the linked records added because none had that name' }),
}).annotate({ description: 'What the names given in one relationship field became' })

/** Why something was not done as the file says. */
export const importNoteReasonSchema = Schema.Literals([
  'several',
  'not-allowed',
  'missing-field',
  'not-tied',
  'differs',
  'several-records',
  'several-rows',
  'not-changed',
  'invalid',
  'unclear',
  'taken',
  'rule',
]).annotate({
  description:
    'Why. About a name in a relationship field, the row being tied to nothing: `several` (`count` records share the name), `not-allowed` (no record has it and the caller may not add one there), `missing-field` (no record has it and adding one needs the fields in `missing`), `not-tied` (the text is written as an id and no record the caller may read has it, the name cannot be written on that record, or the links would form a loop). About the row itself: `differs` (the record keeps its own value of `field`), `several-records` (`count` records hold the value that recognises the row, which is left out), `several-rows` (`count` rows of the file give that value, and they are left out), `not-changed` (the caller may not change the record). About a row that is not imported: `invalid` (`field` cannot take `value`), `unclear` (`value` is a number or a day that can be read in two ways and nothing in its column settles which), `taken` (a unique value is given by an earlier row or held by a record the caller may read), `rule` (a rule of the app refuses it, in the words of `message`)',
})

/** One thing that was not done as the file says. */
export const importNoteSchema = Schema.Struct({
  row: Schema.Finite.annotate({
    description: 'Position of the row in the `records` sent, starting at 0',
  }),
  reason: importNoteReasonSchema,
  field: optionalField(Schema.String.annotate({ description: 'The field concerned' })),
  value: optionalField(
    Schema.String.annotate({ description: 'What the file gives for that field, as text' })
  ),
  count: optionalField(
    Schema.Finite.annotate({ description: 'How many records, or rows of the file, it could be' })
  ),
  missing: optionalField(
    Schema.Array(Schema.String.annotate({ description: 'Name of a required field' })).annotate({
      description: 'The fields the linked table requires and the file does not give',
    })
  ),
  message: optionalField(
    Schema.String.annotate({ description: 'What the rule that refuses the row says' })
  ),
}).annotate({ description: 'One thing that was not done as the file says' })

/** The reasons that say a row is not imported at all. */
export const IMPORT_REFUSAL_REASONS = ['invalid', 'unclear', 'taken', 'rule'] as const

/** How the numbers or the days of one column are written, as the whole file shows it. */
const importReadingSchema = Schema.Struct({
  field: Schema.String.annotate({ description: 'The number, date or date-and-time field' }),
  as: Schema.Literals(['decimal-comma', 'decimal-point', 'day-first', 'month-first']).annotate({
    description:
      'How its values are written: `decimal-comma` (`1.250,50`), `decimal-point` (`1,250.50`), `day-first` (`24/09/2026`), `month-first` (`09/24/2026`)',
  }),
}).annotate({ description: 'How the values of one field are written in the file' })

const importLinksSchema = Schema.Array(importLinkSummarySchema).annotate({
  description: 'One entry per relationship field that received names',
})

const importNotesSchema = Schema.Array(importNoteSchema).annotate({
  description: 'What was not done as the file says, row by row',
})

const importReadingsSchema = Schema.Array(importReadingSchema)

// ============================================================================
// Import
// ============================================================================

/**
 * CSV import request schema — `POST /api/tables/:table/records/import`.
 *
 * The grid's CSV import is a named road, not a batch call: one chunk of the
 * file's rows, and what to do with a row the table may already hold. `skip` and
 * `overwrite` need `mergeOn`; `match` works its field out when none is given.
 * 1 to 100 rows per call, the upsert's cap.
 */
export const importRecordsRequestSchema = Schema.Struct({
  records: Schema.Array(importRowSchema)
    .annotate({ description: 'The rows of one import chunk, 1 to 100 per request' })
    .pipe(
      Schema.check(
        Schema.isMinLength(1).annotate({ message: 'At least one record is required' }),
        Schema.isMaxLength(MAX_ROWS_PER_IMPORT_CALL).annotate({
          message: `Maximum ${MAX_ROWS_PER_IMPORT_CALL} records per import call`,
        })
      )
    ),
  strategy: Schema.Literals(['create', 'skip', 'overwrite', 'match'])
    .annotate({
      description:
        'What to do with a row the table may already hold: `create` it anyway, `skip` it when a record holds its `mergeOn` value, `overwrite` that record, or `match` it: add the row only when it is new, fill the empty fields of the record it is, and never change a value already there',
    })
    .pipe(withDefault('create' as const)),
  mergeOn: optionalField(
    Schema.String.annotate({
      description:
        "The field that recognises a row; required by `skip` and `overwrite`. Without it, `match` takes the unique field the rows fill, else the record's name",
    })
  ),
  readings: optionalField(
    importReadingsSchema.annotate({
      description:
        'How the file writes its numbers and days, as the check of the whole file answered. Without it, the rows of this call alone show it',
    })
  ),
}).pipe(
  Schema.check(
    Schema.makeFilter((body) =>
      (body.strategy === 'skip' || body.strategy === 'overwrite') && body.mergeOn === undefined
        ? `The ${body.strategy} strategy needs a mergeOn field`
        : undefined
    )
  )
)

/**
 * CSV import response schema: what one import call did with its rows.
 *
 * `outcomes`, `links` and `notes` are absent when there is nothing to say, so a
 * plain import still answers its three counts and no more.
 */
export const importRecordsResponseSchema = Schema.Struct({
  created: Schema.Finite.annotate({ description: 'Rows created' }),
  updated: Schema.Finite.annotate({ description: 'Existing records changed' }),
  skipped: Schema.Finite.annotate({ description: 'Rows that wrote nothing' }),
  outcomes: optionalField(importOutcomesSchema),
  links: optionalField(importLinksSchema),
  notes: optionalField(importNotesSchema),
})

// ============================================================================
// Check
// ============================================================================

/**
 * Import check request schema — `POST /api/tables/:table/records/import/check`.
 *
 * The whole file at once, since a name shared by two far-apart rows can only be
 * judged with both in sight.
 */
export const checkImportRequestSchema = Schema.Struct({
  records: Schema.Array(importRowSchema)
    .annotate({ description: 'Every row of the file, 1 to 50000' })
    .pipe(
      Schema.check(
        Schema.isMinLength(1).annotate({ message: 'At least one record is required' }),
        Schema.isMaxLength(MAX_ROWS_PER_IMPORT_CHECK).annotate({
          message: `Maximum ${MAX_ROWS_PER_IMPORT_CHECK} records per import check`,
        })
      )
    ),
  strategy: Schema.Literals(['match', 'create', 'overwrite'])
    .annotate({
      description:
        'What the import would do with a row the table may already hold: `match` it, `create` it anyway, or `overwrite` the record that holds its `mergeOn` value',
    })
    .pipe(withDefault('match' as const)),
  mergeOn: optionalField(
    Schema.String.annotate({
      description:
        "The field that recognises a row. Without it, the unique field the rows fill, else the record's name",
    })
  ),
})

/** One import call to make: which rows, and with which strategy. */
const importPartSchema = Schema.Struct({
  strategy: Schema.Literals(['create', 'match', 'overwrite']).annotate({
    description: 'The strategy to send these rows with',
  }),
  rows: Schema.Array(
    Schema.Finite.annotate({
      description: 'Position of a row in the `records` checked, starting at 0',
    })
  )
    .annotate({ description: 'The rows to send together, in order, 1 to 100' })
    .pipe(Schema.check(Schema.isMinLength(1), Schema.isMaxLength(MAX_ROWS_PER_IMPORT_CALL))),
}).annotate({ description: 'One import call to make' })

/** Import check response schema: what the import would do. Nothing is written. */
export const checkImportResponseSchema = Schema.Struct({
  mergeOn: optionalField(
    Schema.String.annotate({
      description: 'The field the rows are recognised by; absent when there is none',
    })
  ),
  outcomes: optionalField(importOutcomesSchema),
  links: importLinksSchema,
  notes: importNotesSchema,
  readings: optionalField(
    importReadingsSchema.annotate({
      description:
        'How the file writes its numbers and days, to send back with every import call; absent when no column needed it',
    })
  ),
  parts: Schema.Array(importPartSchema).annotate({
    description:
      'The import calls to make, in order. A row in no part is not to be sent: it is already here, kept as it is, left out, or refused',
  }),
})

// ============================================================================
// Columns
// ============================================================================

/**
 * Import columns request schema — `POST /api/tables/:table/records/import/columns`.
 *
 * The names of the file's columns and nothing else: no row leaves the browser
 * before the person has seen where each column goes.
 */
export const importColumnsRequestSchema = Schema.Struct({
  columns: Schema.Array(
    Schema.String.annotate({ description: 'The name of a column, as the file writes it' })
  )
    .annotate({ description: 'The columns of the file, in order, 1 to 1000' })
    .pipe(
      Schema.check(
        Schema.isMinLength(1).annotate({ message: 'At least one column is required' }),
        Schema.isMaxLength(MAX_COLUMNS_PER_IMPORT).annotate({
          message: `Maximum ${MAX_COLUMNS_PER_IMPORT} columns per file`,
        })
      )
    ),
})

/** Where one column of the file goes. */
const importColumnSchema = Schema.Struct({
  field: optionalField(
    Schema.String.annotate({
      description:
        'The field the column fills, `name.fr` for its value in one language; absent when no field is named like it, or when the caller may not fill it',
    })
  ),
  place: optionalField(
    Schema.Finite.annotate({
      description:
        'Among the columns put together in that field, the place of this one, starting at 0; absent when it fills the field alone',
    })
  ),
}).annotate({ description: 'Where one column of the file goes' })

/** The other words one option of a choice field has. */
const importOptionWordsSchema = Schema.Struct({
  field: Schema.String.annotate({ description: 'The choice field' }),
  option: Schema.String.annotate({ description: 'The option, as the field declares it' }),
  words: Schema.Array(
    Schema.String.annotate({ description: 'A word the app says means that option' })
  ).annotate({ description: 'The words that mean the option' }),
}).annotate({ description: 'The other words one option of a choice field has' })

/** Import columns response schema: which field each column is. Nothing is written. */
export const importColumnsResponseSchema = Schema.Struct({
  columns: Schema.Array(importColumnSchema).annotate({
    description: 'One entry per column asked about, in the same order',
  }),
  options: Schema.Array(importOptionWordsSchema).annotate({
    description:
      'The words the app gives to the options of the choice fields the columns fill; empty when it gives none',
  }),
})

// ============================================================================
// TypeScript Types
// ============================================================================

export type ImportColumnsRequest = typeof importColumnsRequestSchema.Type
export type ImportColumnsResponse = typeof importColumnsResponseSchema.Type
export type ImportRecordsRequest = typeof importRecordsRequestSchema.Type
export type ImportRecordsResponse = typeof importRecordsResponseSchema.Type
export type CheckImportRequest = typeof checkImportRequestSchema.Type
export type CheckImportResponse = typeof checkImportResponseSchema.Type
export type ImportOutcomes = typeof importOutcomesSchema.Type
export type ImportLinkSummary = typeof importLinkSummarySchema.Type
export type ImportNote = typeof importNoteSchema.Type
export type ImportNoteReason = typeof importNoteReasonSchema.Type
export type ImportReading = typeof importReadingSchema.Type
