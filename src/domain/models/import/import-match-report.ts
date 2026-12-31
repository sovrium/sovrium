/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The report section of an import into an app that says, in its `import.yaml`,
 * what its own tables are called elsewhere: which of the app's tables were
 * filled, what was added to them, what was kept apart and why, and, on a later
 * import, what was left as the app holds it. Kept beside `import-report.ts`,
 * which composes it into the one report. Absent for an app with no such file.
 *
 * Every entry names a table or a field by the label a person reads on screen,
 * beside the name the config uses, so a report in plain words needs nothing
 * else.
 */

import { Schema } from 'effect'

const strict = { strictKeys: true, title: 'sovrium:strict-keys' } as const

const count = (description: string) =>
  Schema.Int.annotate({ description }).check(Schema.isGreaterThanOrEqualTo(0))

const table = Schema.String.annotate({ description: 'The table of the app, by name' })
const field = Schema.String.annotate({ description: 'The field of that table, by name' })
const label = Schema.String.annotate({ description: 'What the app calls it on screen' })

/** Where one source table's records are now. */
const importPlacedTableSchema = Schema.Struct({
  source: Schema.String.annotate({ description: 'The table name in the source' }),
  table,
  label,
  outcome: Schema.Literals(['filled', 'kept-apart', 'added']).annotate({
    description:
      'Its records are in a table the app already had; or in a list of their own because the import could not tell which table they belong to, or that table already receives another list; or in a list of their own because the app has no table for them',
  }),
  records: count('The records of the source table that are in it now'),
  couldBe: Schema.optional(
    Schema.Array(Schema.String).annotate({
      description: 'For a table kept apart, the tables of the app it could have been',
    })
  ),
  path: Schema.optional(
    Schema.String.annotate({ description: 'The page written for a list of its own' })
  ),
  again: Schema.Literals(['safe', 'unsafe']).annotate({
    description:
      'Whether importing it again finds each record: unsafe when nothing in the source tells one record from another',
  }),
}).annotate({ ...strict, identifier: 'ImportPlacedTable' })

/** The section: absent for an app with no `import.yaml`. */
export const importMatchSectionSchema = Schema.Struct({
  tables: Schema.Array(importPlacedTableSchema).annotate({
    description: 'Where the records of each source table are now',
  }),
  addedFields: Schema.Array(
    Schema.Struct({
      table,
      field,
      label,
      source: Schema.String.annotate({ description: 'The field name in the source' }),
      couldBe: Schema.optional(
        Schema.Array(Schema.String).annotate({
          description:
            'The fields the app already had that it could have been: another one of the source filled them, or nothing says it means the same',
        })
      ),
    }).annotate({ ...strict })
  ).annotate({
    description: 'The fields the app’s own tables gained, because the source had them',
  }),
  joinedFields: Schema.optional(
    Schema.Array(
      Schema.Struct({
        table,
        field,
        sources: Schema.Array(Schema.String).annotate({
          description: 'The source fields put together in it, in the order they are read',
        }),
      }).annotate({ ...strict })
    ).annotate({
      description:
        'The fields of the app that hold several source fields put together, such as a first and a last name',
    })
  ),
  linkedByName: Schema.optional(
    Schema.Array(
      Schema.Struct({
        table,
        field,
        source: Schema.String.annotate({
          description: 'The source field that holds the names, as text',
        }),
        to: Schema.String.annotate({ description: 'The table the names are looked up in' }),
        tied: count('The records tied to the one they name'),
        added: count('The records added to that table with only their name, found nowhere'),
      }).annotate({ ...strict })
    ).annotate({
      description: 'The links of the app filled from names the source wrote as text',
    })
  ),
  addedChoices: Schema.Array(
    Schema.Struct({
      table,
      field,
      choices: Schema.Array(Schema.String).annotate({ description: 'The choices added' }),
    }).annotate({ ...strict })
  ).annotate({ description: 'The choices the app’s own fields gained' }),
  keptValues: Schema.Array(
    Schema.Struct({
      table,
      field,
      keptIn: Schema.String.annotate({ description: 'The extra field that holds the values' }),
      records: count('The records holding a value the field could not take'),
    }).annotate({ ...strict })
  ).annotate({
    description: 'The values a field of the app could not take, kept as they were in an extra one',
  }),
  liftedRules: Schema.Array(
    Schema.Struct({
      table,
      field,
      rule: Schema.Literals(['required', 'unique']).annotate({
        description: 'The rule taken off: always filled in, or never twice the same',
      }),
      records: count('The records that do not follow it'),
    }).annotate({ ...strict })
  ).annotate({
    description: 'The rules of the app’s own fields the source’s records do not follow',
  }),
  shownToEveryone: Schema.optional(
    Schema.Array(
      Schema.Struct({
        table,
        view: Schema.optional(
          Schema.String.annotate({
            description: 'The view that shows them, by name; absent when the whole table does',
          })
        ),
      }).annotate({ ...strict })
    ).annotate({
      description:
        'The tables that received records and that the app shows to people who are not signed in',
    })
  ),
  keptChanges: Schema.optional(
    Schema.Array(
      Schema.Struct({
        table,
        record: Schema.String.annotate({ description: 'The record, by the name it shows' }),
        field,
        kept: Schema.String.annotate({ description: 'The value in the app, which stays' }),
        source: Schema.String.annotate({ description: 'The value in the source, not written' }),
      }).annotate({ ...strict })
    ).annotate({
      description:
        'On a later import, each value the app and the source no longer agree on, the app having changed it since the last one, or nothing saying which side did',
    })
  ),
  leftDeleted: Schema.optional(
    Schema.Array(
      Schema.Struct({ table, records: count('How many') }).annotate({ ...strict })
    ).annotate({
      description: 'Records deleted in the app that the source still holds: not brought back',
    })
  ),
  goneFromSource: Schema.optional(
    Schema.Array(
      Schema.Struct({ table, records: count('How many') }).annotate({ ...strict })
    ).annotate({ description: 'Records the source no longer holds: kept in the app' })
  ),
  leftOut: Schema.optional(
    Schema.Array(
      Schema.Struct({
        source: Schema.String.annotate({
          description: 'The source table, or its field as `<table>.<field>`',
        }),
        reason: Schema.String.annotate({ description: 'Why, in a sentence' }),
      }).annotate({ ...strict })
    ).annotate({
      description:
        'What this import did not write: a list whose records it could not tell apart, or one whose table or field was taken out of the app',
    })
  ),
}).annotate({ ...strict, identifier: 'ImportMatchSection' })
