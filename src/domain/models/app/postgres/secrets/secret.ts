/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'

/**
 * `postgres.secrets`: credentials the app's database functions read by name,
 * each taken from a variable `env` declares and handed to a call for the
 * roles the entry lists, and, when the entry says `triggers: true`, to the
 * database triggers of a write the records API makes for one of those roles.
 *
 * This module holds the SHAPE: the spelling of a name, the variable key and
 * the roles. What needs the rest of the app (the variable is declared and
 * always set, the roles exist and call a function) is checked by
 * `sovrium validate` and at boot.
 *
 * The value is never written into the database: each call made for a listed
 * role reads it, in its own transaction, as the setting
 * `sovrium_secret.<name>`; a call for any other role reads an empty string.
 * A trigger reads it only on a write made through the records API for a
 * caller of a listed role, and reads no value on any other write.
 *
 * @example
 * ```yaml
 * env:
 *   - key: DELIVERY_SIGNING_KEY
 *     fromStore: shipping/partner#signingKey
 * postgres:
 *   secrets:
 *     - name: delivery_key
 *       env: DELIVERY_SIGNING_KEY
 *       roles: [member]
 *       triggers: true
 * ```
 */

/** The most secrets one app declares. */
const SECRETS_MAX = 20

/** The rule a secret name follows, as validate words it. */
const SECRET_NAME_RULE =
  'a secret name is a lower-case letter or underscore, then up to 62 lower-case letters, digits or underscores'

const SECRET_NAME_PATTERN = /^[a-z_][a-z0-9_]{0,62}$/

const SecretNameSchema = Schema.String.annotate({
  description:
    'The name SQL reads the secret by, as the setting sovrium_secret.<name>: a lower-case letter or underscore, then up to 62 lower-case letters, digits or underscores. Unique in the block.',
}).check(
  Schema.makeFilter((name: string) =>
    SECRET_NAME_PATTERN.test(name) ? true : `"${name}" cannot name a secret: ${SECRET_NAME_RULE}.`
  )
)

const PostgresSecretSchema = Schema.Struct({
  name: SecretNameSchema,
  env: Schema.String.annotate({
    description:
      'The key of the env variable that holds the value: from the environment, its default, or the secret store when it is declared with fromStore. The variable must always have a value, and cannot be one Sovrium reads for its own access.',
  }).check(Schema.isPattern(/^[A-Z][A-Z0-9_]*$/)),
  roles: Schema.Union([
    Schema.Literal('authenticated'),
    Schema.Array(
      Schema.String.annotate({ description: 'A role this app declares, which calls a function.' })
    ).check(Schema.isMinLength(1)),
  ]).annotate({
    description:
      'The roles whose calls read the value, or authenticated for every role: the function called and every function it calls read it. A call for any other role reads an empty string. Each listed role must call some database function, unless triggers is true.',
  }),
  triggers: Schema.optional(
    Schema.Boolean.annotate({
      description:
        'When true, the database triggers of a write made through the records API for a caller of a listed role also read the value. Every other write (a form, an automation, a seed, a tool call, a write made directly in the database) and a caller of any other role read no value. Off when absent.',
    })
  ),
}).annotate({
  title: 'Database secret',
  description:
    'A credential the database functions of the listed roles read by name, handed to each of their calls, and to their records API writes when triggers is true, and never stored in the database.',
})

const firstDuplicate = (names: readonly string[]): string | undefined =>
  names.find((name, index) => names.indexOf(name) !== index)

/** `postgres.secrets`, at most 20, with names unique across the block. */
export const PostgresSecretsSchema = Schema.Array(PostgresSecretSchema).pipe(
  Schema.annotate({
    description:
      'Credentials the database functions read with current_setting, each from an env variable, for the roles it lists. At most 20.',
  }),
  Schema.check(
    Schema.isMaxLength(SECRETS_MAX),
    Schema.makeFilter((secrets: ReadonlyArray<{ readonly name: string }>) => {
      const duplicate = firstDuplicate(secrets.map((secret) => secret.name))
      return duplicate === undefined ? true : `postgres.secrets declares "${duplicate}" twice`
    })
  )
)

/**
 * One declared database secret.
 * @public
 */
export type PostgresSecret = Schema.Schema.Type<typeof PostgresSecretSchema>
