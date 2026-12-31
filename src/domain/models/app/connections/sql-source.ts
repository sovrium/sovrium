/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { envSecret, usernameField } from './file-transfer'

/**
 * Outside SQL databases: a PostgreSQL, MySQL or MariaDB server a table of the
 * app reads, and may write, in place.
 *
 * The credentials are environment variables, never literals. The connection
 * is opened at boot and per request, outside any automation run, so the
 * secret store (which only runs read) is not a source for them. The host is
 * resolved once per pool and the pool dials the address the outbound check
 * judged, while TLS verifies the declared host's name.
 *
 * The pool's size is the engine's, not the config's: at most 5 connections,
 * one idle for 30 s closed, every connection replaced after ten minutes. The
 * bound of one statement is the operator's
 * `SOVRIUM_SQL_SOURCE_STATEMENT_TIMEOUT_MS`.
 */

/** The default deadline of one statement on an outside database. */
export const DEFAULT_SQL_STATEMENT_TIMEOUT_MS = 10_000

/** The longest deadline the operator may give one statement. */
export const MAX_SQL_STATEMENT_TIMEOUT_MS = 60_000

const sqlHostField = Schema.String.pipe(
  Schema.annotate({
    description:
      'The database server: a host name, an IP address, or $env.NAME. It is resolved once each time the pool is built and the pool connects to the address the outbound check judged; a private, loopback or link-local address is refused unless the operator lists it in SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS.',
    examples: ['db.operations.example', '$env.OPS_DB_HOST'],
  }),
  Schema.check(
    Schema.isPattern(/^(\$env\.[A-Z][A-Z0-9_]*|[A-Za-z0-9.-]{1,253}|[0-9A-Fa-f:]{2,39})$/)
  )
)

const sqlPortField = (defaultPort: number) =>
  Schema.optional(
    Schema.Finite.pipe(
      Schema.annotate({
        defaultNote: String(defaultPort),
        description: `The server's port (1 to 65535), ${String(defaultPort)} when left out`,
      }),
      Schema.check(Schema.isInt(), Schema.isBetween({ minimum: 1, maximum: 65_535 }))
    )
  )

const databaseField = Schema.String.pipe(
  Schema.annotate({
    description: 'The database to open on the server: a name, or $env.NAME',
    examples: ['operations', '$env.OPS_DB_NAME'],
  }),
  Schema.check(Schema.isPattern(/^(\$env\.[A-Z][A-Z0-9_]*|[A-Za-z_][A-Za-z0-9_$-]{0,62})$/))
)

const TlsSchema = Schema.Struct({
  mode: Schema.optional(
    Schema.Literals(['verify-full', 'disable']).pipe(
      Schema.annotate({
        defaultNote: 'verify-full',
        description:
          "verify-full: the connection is encrypted and the server's certificate must chain to a trusted authority and name the declared host; a server that offers no TLS is never used in clear text. disable: no TLS, accepted only for a host the operator lists in SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS, and refused at start for any other.",
      })
    )
  ),
  ca: Schema.optional(
    envSecret(
      "The certificate authority (PEM) the server's certificate must chain to, as $env.NAME; the system's trusted authorities when left out",
      'a database credential'
    )
  ),
}).pipe(
  Schema.annotate({
    description: 'How the connection is encrypted and how the server is identified',
  })
)

const sqlSourcePropsFields = (defaultPort: number) => ({
  host: sqlHostField,
  port: sqlPortField(defaultPort),
  database: databaseField,
  username: usernameField,
  password: envSecret(
    'The password, as $env.NAME: an environment variable of the server. The secret store is not read for a database connection, which is opened outside any automation run.',
    'a database credential'
  ),
  tls: Schema.optional(TlsSchema),
})

export const PostgresPropsSchema = Schema.Struct(sqlSourcePropsFields(5432)).pipe(
  Schema.annotate({
    identifier: 'PostgresProps',
    title: 'PostgreSQL Connection Props',
    description:
      'Where a PostgreSQL server is, which database to open, how to sign in, and how the connection is encrypted',
  })
)

export const MysqlPropsSchema = Schema.Struct(sqlSourcePropsFields(3306)).pipe(
  Schema.annotate({
    identifier: 'MysqlProps',
    title: 'MySQL Connection Props',
    description:
      'Where a MySQL or MariaDB server is, which database to open, how to sign in, and how the connection is encrypted. The server kind is read when the first connection opens.',
  })
)

/** @public */
export type PostgresProps = Schema.Schema.Type<typeof PostgresPropsSchema>
/** @public */
export type MysqlProps = Schema.Schema.Type<typeof MysqlPropsSchema>
