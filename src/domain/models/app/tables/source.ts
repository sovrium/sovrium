/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'

/**
 * A table whose rows live in an outside PostgreSQL, MySQL or MariaDB table or
 * view, read (and, where declared, written) in place under the app's own
 * permissions. Nothing is copied and nothing is migrated: the engine reads the
 * outside table's columns at start and builds every statement from this
 * declaration, with names quoted and values bound.
 */

/** A plain SQL name: letters, digits, `_` and `$`, not starting with a digit. */
const SQL_NAME = /^[A-Za-z_][A-Za-z0-9_$]{0,62}$/

/** `table` or `schema.table`, each part a plain SQL name. */
const SQL_TABLE_NAME = /^[A-Za-z_][A-Za-z0-9_$]{0,62}(\.[A-Za-z_][A-Za-z0-9_$]{0,62})?$/

const columnName = (description: string) =>
  Schema.String.pipe(
    Schema.annotate({ description }),
    Schema.check(
      Schema.isPattern(SQL_NAME, {
        message:
          'an outside column is a plain name: letters, digits, _ and $, at most 63 characters, not starting with a digit',
      })
    )
  )

const PersonalDataSchema = Schema.Struct({
  userField: Schema.String.pipe(
    Schema.annotate({
      description:
        "The field of this table that holds the person's email address: the rows whose value is a person's address are that person's data",
      examples: ['email'],
    }),
    Schema.check(Schema.isMinLength(1))
  ),
  erasure: Schema.Literals(['delete', 'anonymise']).pipe(
    Schema.annotate({
      description:
        "What erasing a person's account does to the rows that hold her address. delete: they are deleted from the outside table (the source must declare the delete write). anonymise: every mapped column of those rows other than the primary key is set to NULL (the source must declare the update write, and the start is refused when a mapped column does not accept NULL). Her rows are matched without regard to capitals, and her account is erased only once none is left.",
    })
  ),
}).pipe(
  Schema.annotate({
    description:
      "How the rows of a person are found in the outside table, so that her data export lists them and erasing her account reaches them. Left out, her export names the table as held elsewhere and erasure leaves its rows to the database's operator.",
  })
)

export const TableSourceSchema = Schema.Struct({
  connection: Schema.String.pipe(
    Schema.annotate({
      description:
        'The postgres connection the rows live behind (a name from app.connections[]); a mysql connection is refused at validate in this version',
      examples: ['ops-db'],
    }),
    Schema.check(Schema.isPattern(/^[a-z][a-z0-9-]*$/))
  ),
  table: Schema.String.pipe(
    Schema.annotate({
      description:
        'The outside table or view, as table or schema.table. It must exist when the source is first reached; the engine never creates, alters or drops it.',
      examples: ['crm.customers', 'invoices'],
    }),
    Schema.check(
      Schema.isPattern(SQL_TABLE_NAME, {
        message:
          'an outside table is written table or schema.table, each part a plain name of letters, digits, _ and $',
      })
    )
  ),
  primaryKey: columnName(
    "The outside column that identifies one row. It is the record's id in the API, in links and in the console, and paging follows it."
  ),
  columns: Schema.optional(
    Schema.Record(Schema.String, columnName('The outside column this field reads and writes')).pipe(
      Schema.annotate({
        description:
          "The outside column of each field whose column has another name, keyed by field name. A field left out reads the column of its own name. At start, a field whose column is missing, or whose column's type the field cannot hold, stops the start and names the table, the field and the column.",
        examples: [{ email: 'email_address', tier: 'customer_tier' }],
      })
    )
  ),
  write: Schema.optional(
    Schema.Array(
      Schema.Literals(['create', 'update', 'delete']).pipe(
        Schema.annotate({ description: 'A kind of write the outside table accepts' })
      )
    ).pipe(
      Schema.annotate({
        defaultNote: 'none: the table is read-only',
        description:
          'The writes the engine may make to the outside table. Left out, the table is read-only, and a permission that grants a create, an update or a delete on it is refused at validate. A delete removes the outside row: an outside table keeps no deleted records, history or comments.',
        examples: [['create', 'update']],
      }),
      Schema.check(Schema.isMinLength(1), Schema.isMaxLength(3))
    )
  ),
  personalData: Schema.optional(PersonalDataSchema),
}).pipe(
  Schema.annotate({
    identifier: 'TableSource',
    title: 'Table Source',
    description:
      "Where the rows of this table live when they live in an outside database: a postgres connection and one of its tables or views, read and written in place. The table's permissions, field rules and row rules apply exactly as on a table the app stores, before any statement reaches the outside database. An outside table has no engine columns (no created or updated stamps, authors, deleted records, history, comments or attachments), no relationship, lookup, rollup or formula, no search index, no record triggers and no live updates; each of these is refused at validate. It is served by the records API and the page components that list or show records; an automation step, a form, AI tools and other page components naming it are refused at validate.",
  })
)

/** @public */
export type TableSource = Schema.Schema.Type<typeof TableSourceSchema>
