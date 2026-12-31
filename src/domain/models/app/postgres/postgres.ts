/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { PostgresFunctionsSchema } from './functions'
import { PostgresSecretsSchema } from './secrets'
import { PostgresTriggersSchema } from './triggers'

/**
 * The `postgres` block: database-wide objects that exist only on PostgreSQL.
 *
 * Keyed by the names `tables[]` already declares (`table`, `table.field`) so
 * neither the table schema nor the field union carries a PostgreSQL-only key:
 * removing the block returns a plain app that runs on either engine. An app
 * declaring the block runs on PostgreSQL only.
 *
 * This module holds the SHAPE. Which extensions an app may declare, the
 * cross-references to `tables[]`, and everything that needs the server
 * (a provided extension, a known type, a table access method) are checked
 * elsewhere, by `sovrium validate` and at boot.
 *
 * @example
 * ```yaml
 * postgres:
 *   extensions:
 *     - name: citext
 *     - name: vector
 *       version: '0.8.0'
 *   types:
 *     - { name: ticket_priority, kind: enum, values: [low, normal, urgent] }
 *     - { name: positive_amount, kind: domain, base: 'numeric(12,2)', check: 'VALUE > 0' }
 *   columns:
 *     contacts.email: citext
 *     notes.embedding: vector(3)
 *     tickets.priority: ticket_priority
 * ```
 */

/** A PostgreSQL name the engine writes into DDL as an identifier. */
const PostgresIdentifierSchema = Schema.String.annotate({
  description:
    'A lowercase PostgreSQL name: letters, digits and underscores, starting with a letter or underscore.',
}).check(Schema.isPattern(/^[a-z_][a-z0-9_]{0,62}$/))

/**
 * A column or base type as SQL spells it: `citext`, `vector(3)`, `numeric(12,2)`,
 * `text[]`, `extensions.citext`, `double precision`.
 *
 * The spelling is restricted because a type cannot be passed as a parameter:
 * it is written into the table's definition, so quotes, semicolons and comment
 * markers never reach it.
 */
const PostgresTypeSpellingSchema = Schema.String.annotate({
  description:
    'A PostgreSQL type as SQL spells it, such as citext, vector(3), numeric(12,2), text[] or extensions.citext.',
}).check(Schema.isPattern(/^[a-z_][a-z0-9_ .,()[\]]{0,127}$/))

const PostgresExtensionSchema = Schema.Struct({
  name: Schema.String.annotate({
    description:
      'The extension, as the server lists it (citext, vector, pg_trgm, uuid-ossp). It must be on the list of extensions an app may declare and provided by the server.',
  }).check(Schema.isPattern(/^[a-z][a-z0-9_-]{0,62}$/)),
  version: Schema.optional(
    Schema.String.annotate({
      description:
        'The version to create the extension at, or to update an installed one to. Without it the server default is used and an installed extension is never updated.',
    }).check(Schema.isPattern(/^[0-9A-Za-z][0-9A-Za-z._-]{0,31}$/))
  ),
  schema: Schema.optional(
    PostgresIdentifierSchema.annotate({
      description:
        'The database schema the extension is installed in, created when missing. Defaults to public, where the app tables live.',
    })
  ),
}).annotate({
  title: 'PostgreSQL extension',
  description: 'One extension the engine installs on the app database.',
})

const PostgresEnumTypeSchema = Schema.Struct({
  name: PostgresIdentifierSchema,
  kind: Schema.Literal('enum').annotate({
    description: 'An enumerated type: a closed list of values.',
  }),
  values: Schema.Array(
    Schema.String.annotate({ description: 'One value of the type.' }).check(Schema.isMinLength(1))
  )
    .annotate({
      description:
        'The values, in their sort order. A value can be appended later; one removed is refused, since PostgreSQL cannot drop an enum value.',
    })
    .check(Schema.isMinLength(1)),
}).annotate({
  title: 'Enum type',
  description:
    'A type whose values are a closed list, for a single-select column offering the same options.',
})

const PostgresDomainTypeSchema = Schema.Struct({
  name: PostgresIdentifierSchema,
  kind: Schema.Literal('domain').annotate({
    description: 'A domain: a base type narrowed by an optional check.',
  }),
  base: PostgresTypeSpellingSchema.annotate({
    description: 'The type the domain narrows, such as text or numeric(12,2).',
  }),
  check: Schema.optional(
    Schema.String.annotate({
      description:
        'A SQL condition every value must meet, written over VALUE, such as VALUE > 0. A write that breaks it is answered 400.',
    }).check(Schema.isMinLength(1))
  ),
}).annotate({
  title: 'Domain type',
  description: 'A base type narrowed by a check, enforced by the database on every write.',
})

const PostgresDeclaredTypeSchema = Schema.Union([
  PostgresEnumTypeSchema,
  PostgresDomainTypeSchema,
]).annotate({
  title: 'Declared PostgreSQL type',
  description: 'An enum or a domain the engine creates before the tables.',
})

/** `<table>.<field>`: the keys stay plain strings; the parts are checked by name elsewhere. */
const COLUMN_KEY = /^[^.\s]+\.[^.\s]+$/

const PostgresColumnsSchema = Schema.Record(Schema.String, PostgresTypeSpellingSchema).pipe(
  Schema.annotate({
    title: 'Column types',
    description:
      'Column types keyed by table.field: a built-in type (uuid, tstzrange), an extension type (citext, vector(3)) or a declared type. Allowed on text and single-select fields, and on integer and decimal fields as a declared numeric domain.',
    examples: [{ 'contacts.email': 'citext', 'notes.embedding': 'vector(3)' }],
  }),
  Schema.check(
    Schema.makeFilter((columns: Readonly<Record<string, string>>) => {
      const bad = Object.keys(columns).find((key) => !COLUMN_KEY.test(key))
      return bad === undefined
        ? true
        : `postgres.columns key "${bad}" is not of the form table.field`
    })
  )
)

const firstDuplicate = (names: readonly string[]): string | undefined =>
  names.find((name, index) => names.indexOf(name) !== index)

export const PostgresSchema = Schema.Struct({
  extensions: Schema.optional(
    Schema.Array(PostgresExtensionSchema).pipe(
      Schema.annotate({
        description:
          'Extensions the engine installs before the tables. Only extensions on the list an app may declare are accepted, and the server must provide each one.',
      }),
      Schema.check(
        Schema.makeFilter((extensions: ReadonlyArray<{ readonly name: string }>) => {
          const duplicate = firstDuplicate(extensions.map((extension) => extension.name))
          return duplicate === undefined
            ? true
            : `postgres.extensions declares "${duplicate}" twice`
        })
      )
    )
  ),
  types: Schema.optional(
    Schema.Array(PostgresDeclaredTypeSchema).pipe(
      Schema.annotate({
        description: 'Enum and domain types the engine creates before the tables.',
      }),
      Schema.check(
        Schema.makeFilter((types: ReadonlyArray<{ readonly name: string }>) => {
          const duplicate = firstDuplicate(types.map((type) => type.name))
          return duplicate === undefined ? true : `postgres.types declares "${duplicate}" twice`
        })
      )
    )
  ),
  columns: Schema.optional(PostgresColumnsSchema),
  functions: Schema.optional(PostgresFunctionsSchema),
  triggers: Schema.optional(PostgresTriggersSchema),
  secrets: Schema.optional(PostgresSecretsSchema),
}).pipe(
  Schema.annotate({
    identifier: 'Postgres',
    title: 'PostgreSQL objects',
    description:
      'Database objects that exist only on PostgreSQL: extensions, declared types, column types, table access methods, database functions, the triggers that run them and the secrets they read. An app declaring this block runs on PostgreSQL only.',
    examples: [
      {
        extensions: [{ name: 'citext' }],
        columns: { 'contacts.email': 'citext' },
      },
    ],
  })
)

/**
 * TypeScript type inferred from PostgresSchema.
 * @public
 */
export type Postgres = Schema.Schema.Type<typeof PostgresSchema>

/**
 * Encoded type of PostgresSchema (what goes in).
 * @public
 */
export type PostgresEncoded = Schema.Codec.Encoded<typeof PostgresSchema>
