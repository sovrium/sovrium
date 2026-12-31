/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'

/**
 * `postgres.functions`: database functions an app declares, written in SQL
 * or PL/pgSQL, created on PostgreSQL by the engine and, when `call` names
 * roles, called over HTTP by a signed-in caller holding one of them.
 *
 * This module holds the SHAPE: the spelling of names and types, the closed
 * vocabularies, the bounds on the body. What needs the rest of the app (the
 * roles `call` names, a reserved word, a volatile function that is called)
 * and what needs the server are checked elsewhere, by `sovrium validate`
 * and at boot.
 *
 * @example
 * ```yaml
 * postgres:
 *   functions:
 *     - name: customer_revenue
 *       arguments:
 *         - { name: customer, type: integer }
 *       returns: numeric
 *       language: sql
 *       body: SELECT coalesce(sum(amount), 0) FROM orders WHERE customer_id = customer
 *       call: [admin, member]
 * ```
 */

/** The rule a function, argument or result column name follows, as validate words it. */
const NAME_RULE =
  'a name is a lower-case letter or underscore, then up to 62 lower-case letters, digits or underscores'

const NAME_PATTERN = /^[a-z_][a-z0-9_]{0,62}$/

/** A name the engine writes into DDL between double quotes, after this check. */
const FunctionNameSchema = (what: string) =>
  Schema.String.annotate({
    description: `The ${what}: a lower-case letter or underscore, then up to 62 lower-case letters, digits or underscores. A word PostgreSQL reserves is refused.`,
  }).check(
    Schema.makeFilter((name: string) =>
      NAME_PATTERN.test(name) ? true : `"${name}" cannot name ${what}: ${NAME_RULE}.`
    )
  )

/**
 * A type as SQL spells it. The full grammar (one type name, maybe with numbers
 * in parentheses or `[]` after it) is the one `postgres.columns` follows and is
 * checked by validate; this pattern only keeps quotes, semicolons and comment
 * markers out of the text.
 */
const FunctionTypeSchema = Schema.String.annotate({
  description:
    'A PostgreSQL type as SQL spells it, such as integer, text, numeric(12,2), date or text[]. A table row type is refused.',
}).check(Schema.isPattern(/^[a-z_][a-z0-9_ .,()[\]]{0,127}$/))

const FunctionArgumentSchema = Schema.Struct({
  name: FunctionNameSchema('a function argument'),
  type: FunctionTypeSchema,
}).annotate({
  title: 'Function argument',
  description:
    'One named argument. A call over HTTP passes it by name in a JSON object, and the database casts the value to the type.',
})

const FunctionResultColumnSchema = Schema.Struct({
  name: FunctionNameSchema('a result column'),
  type: FunctionTypeSchema,
}).annotate({
  title: 'Result column',
  description: 'One column of the rows a function returns.',
})

const FunctionReturnsSchema = Schema.Union([
  FunctionTypeSchema,
  Schema.Struct({
    table: Schema.Array(FunctionResultColumnSchema)
      .annotate({ description: 'The columns of each row the function returns, in order.' })
      .check(Schema.isMinLength(1), Schema.isMaxLength(50)),
  }).annotate({
    title: 'Rows',
    description: 'The function returns rows with these columns.',
  }),
]).annotate({
  title: 'What a function returns',
  description:
    'One value of a type, such as numeric or text, or rows described by their columns under table.',
})

/** The longest body the engine writes into a function's definition. */
const FUNCTION_BODY_MAX_LENGTH = 16_000

const PostgresFunctionSchema = Schema.Struct({
  name: FunctionNameSchema('a function'),
  arguments: Schema.optional(
    Schema.Array(FunctionArgumentSchema)
      .annotate({ description: 'The function arguments, in order. At most 20.' })
      .check(Schema.isMaxLength(20))
  ),
  returns: FunctionReturnsSchema,
  language: Schema.Literals(['sql', 'plpgsql']).annotate({
    description:
      'The language of the body: sql, or plpgsql for variables, conditions and loops. Other languages are refused.',
  }),
  volatility: Schema.optional(
    Schema.Literals(['immutable', 'stable', 'volatile']).annotate({
      description:
        'What the function promises the database: immutable (the same arguments always give the same result), stable (it reads but never writes), or volatile. Defaults to stable. Only an immutable or stable function can be called over HTTP.',
    })
  ),
  body: Schema.String.annotate({
    description:
      'The body of the function, as PostgreSQL reads it inside its definition: what follows AS in CREATE FUNCTION. At most 16,000 characters.',
  }).check(Schema.isMinLength(1), Schema.isMaxLength(FUNCTION_BODY_MAX_LENGTH)),
  call: Schema.optional(
    Schema.Union([
      Schema.Literal('authenticated'),
      Schema.Array(Schema.String.annotate({ description: 'A role this app declares.' })).check(
        Schema.isMinLength(1)
      ),
    ]).annotate({
      description:
        'Who may call the function over HTTP: a list of roles, or authenticated for every signed-in role. The function then runs with the reach of the caller role: the tables and fields that role reads in full. Without call the function is not reachable over HTTP.',
    })
  ),
}).annotate({
  title: 'Database function',
  description:
    'A function the engine creates on PostgreSQL, written in SQL or PL/pgSQL, and callable over HTTP by the roles call names.',
})

const firstDuplicate = (names: readonly string[]): string | undefined =>
  names.find((name, index) => names.indexOf(name) !== index)

/** `postgres.functions`, with names unique across the block (no overloading). */
export const PostgresFunctionsSchema = Schema.Array(PostgresFunctionSchema).pipe(
  Schema.annotate({
    description:
      'Functions the engine creates on PostgreSQL, each under a name of its own: a name is never declared twice, whatever the arguments.',
  }),
  Schema.check(
    Schema.makeFilter((functions: ReadonlyArray<{ readonly name: string }>) => {
      const duplicate = firstDuplicate(functions.map((declared) => declared.name))
      return duplicate === undefined ? true : `postgres.functions declares "${duplicate}" twice`
    })
  )
)

/**
 * One declared database function.
 * @public
 */
export type PostgresFunction = Schema.Schema.Type<typeof PostgresFunctionSchema>
