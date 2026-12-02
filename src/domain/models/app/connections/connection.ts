/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { FtpPropsSchema, SftpPropsSchema } from './file-transfer'
import { providerIssue } from './oauth2-provider-validation'
import { ConnectionOperationsSchema, operationsIssue } from './operations'
import {
  OAuth2PropsSchema,
  ApiKeyPropsSchema,
  BasicPropsSchema,
  BearerPropsSchema,
  TokenExchangePropsSchema,
} from './props'
import { MysqlPropsSchema, PostgresPropsSchema } from './sql-source'
import { SshPropsSchema } from './ssh'

// ─── Connection Base Fields ──────────────────────────────────────────────────

const ConnectionBaseFields = {
  /** Connection name (kebab-case identifier, used as $connection.NAME) */
  name: Schema.String.pipe(
    Schema.annotate({
      description: 'Connection name (kebab-case). Referenced in actions as $connection.NAME',
    }),
    Schema.check(Schema.isPattern(/^[a-z][a-z0-9-]*$/), Schema.isMaxLength(100))
  ),

  /** Human-readable label */
  label: Schema.optional(
    Schema.String.pipe(Schema.annotate({ description: 'Human-readable label for this connection' }))
  ),

  /** Description of what this connection is for */
  description: Schema.optional(
    Schema.String.pipe(
      Schema.annotate({ description: 'Description of this connection and its purpose' })
    )
  ),

  /** Root URL of the service's API; every operation path is appended to it */
  baseUrl: Schema.optional(
    Schema.String.pipe(
      Schema.annotate({
        description:
          'Root URL of the service API: an http(s) URL, $env.VAR, or $token.FIELD for a URL the provider returns with the token (declared in the OAuth2 tokenFields). Each operation path is appended to it, and every call passes the same outbound-address guard as the http actions. It also binds the credential: an http or webhook step that names this connection sends the credential only to the origin of baseUrl, or to one listed in allowedOrigins. Required when the connection declares operations or is named by an http or webhook step.',
        examples: ['https://thirdparty.qonto.com/v2', '$env.SALESFORCE_INSTANCE_URL'],
      }),
      Schema.check(
        Schema.isPattern(
          /^(https?:\/\/\S+|\$env\.[A-Z][A-Z0-9_]*\S*|\$token\.[a-z_][a-z0-9_]*\S*)$/
        )
      )
    )
  ),

  /** Further origins the credential may be sent to, for an API spread over several hosts */
  allowedOrigins: Schema.optional(
    Schema.Array(
      Schema.String.pipe(
        Schema.annotate({
          description:
            'An origin (scheme, host and optional port, no path) such as https://sheets.googleapis.com, or $env.VAR',
        }),
        Schema.check(Schema.isPattern(/^(https?:\/\/[^\s/?#]+|\$env\.[A-Z][A-Z0-9_]*)$/))
      )
    ).pipe(
      Schema.annotate({
        description:
          "Further origins an http or webhook step may send this connection's credential to, besides the origin of baseUrl. Use it for a service whose API is spread over several hosts. A request to any other origin is not sent.",
        examples: [['https://sheets.googleapis.com', 'https://docs.googleapis.com']],
      }),
      Schema.check(Schema.isMinLength(1), Schema.isMaxLength(20))
    )
  ),

  /** Endpoints of the service, callable by name from automation steps */
  operations: Schema.optional(ConnectionOperationsSchema),

  /** The messaging API shape an engine feature sends through, rather than an automation step */
  provider: Schema.optional(
    Schema.Literals(['twilio']).pipe(
      Schema.annotate({
        description:
          'The messaging API behind this connection, for an engine feature that sends through it itself, such as the text-message codes of a signing flow. twilio: the Messages API, reached at baseUrl (https://api.twilio.com when baseUrl is left out), with a basic connection whose username is the account id and whose password is the auth token.',
        defaultNote: 'twilio, the only shape supported today',
      })
    )
  ),
}

// ─── OAuth2 Connection ───────────────────────────────────────────────────────

export const OAuth2ConnectionSchema = Schema.Struct({
  ...ConnectionBaseFields,
  type: Schema.Literal('oauth2').pipe(
    Schema.annotate({
      description: "Constant value 'oauth2' for type discrimination in discriminated unions",
    })
  ),
  props: OAuth2PropsSchema,
}).pipe(
  Schema.annotate({
    identifier: 'OAuth2Connection',
    title: 'OAuth2 Connection',
    description: 'OAuth2 authentication for external services',
  })
)

// ─── API Key Connection ──────────────────────────────────────────────────────

export const ApiKeyConnectionSchema = Schema.Struct({
  ...ConnectionBaseFields,
  type: Schema.Literal('apiKey').pipe(
    Schema.annotate({
      description: "Constant value 'apiKey' for type discrimination in discriminated unions",
    })
  ),
  props: ApiKeyPropsSchema,
}).pipe(
  Schema.annotate({
    identifier: 'ApiKeyConnection',
    title: 'API Key Connection',
    description: 'API key authentication via HTTP header',
  })
)

// ─── Basic Auth Connection ───────────────────────────────────────────────────

export const BasicConnectionSchema = Schema.Struct({
  ...ConnectionBaseFields,
  type: Schema.Literal('basic').pipe(
    Schema.annotate({
      description: "Constant value 'basic' for type discrimination in discriminated unions",
    })
  ),
  props: BasicPropsSchema,
}).pipe(
  Schema.annotate({
    identifier: 'BasicConnection',
    title: 'Basic Auth Connection',
    description: 'HTTP Basic authentication (username/password)',
  })
)

// ─── Bearer Token Connection ─────────────────────────────────────────────────

export const BearerConnectionSchema = Schema.Struct({
  ...ConnectionBaseFields,
  type: Schema.Literal('bearer').pipe(
    Schema.annotate({
      description: "Constant value 'bearer' for type discrimination in discriminated unions",
    })
  ),
  props: BearerPropsSchema,
}).pipe(
  Schema.annotate({
    identifier: 'BearerConnection',
    title: 'Bearer Token Connection',
    description: 'Bearer token authentication via Authorization header',
  })
)

// ─── Token Exchange Connection ───────────────────────────────────────────────

export const TokenExchangeConnectionSchema = Schema.Struct({
  ...ConnectionBaseFields,
  type: Schema.Literal('tokenExchange').pipe(
    Schema.annotate({
      description: "Constant value 'tokenExchange' for type discrimination in discriminated unions",
    })
  ),
  props: TokenExchangePropsSchema,
}).pipe(
  Schema.annotate({
    identifier: 'TokenExchangeConnection',
    title: 'Token Exchange Connection',
    description:
      'A credential exchanged at a token endpoint for a short-lived token, cached until it expires',
  })
)

// ─── File-server Connections (SFTP, FTP over TLS) ───────────────────────────

/** The keys of the shared base that only an HTTP API connection reads. */
const HTTP_ONLY_KEYS = ['baseUrl', 'allowedOrigins', 'operations', 'provider'] as const

const httpOnlyKeyIssue = (connection: {
  readonly name: string
  readonly type: string
  readonly [key: string]: unknown
}): string | true => {
  const present = HTTP_ONLY_KEYS.find((key) => connection[key] !== undefined)
  return present === undefined
    ? true
    : `Connection '${connection.name}' is an ${connection.type} connection: '${present}' belongs to HTTP API connections and is not read for this kind of connection. Remove it.`
}

export const SftpConnectionSchema = Schema.Struct({
  ...ConnectionBaseFields,
  type: Schema.Literal('sftp').pipe(
    Schema.annotate({
      description: "Constant value 'sftp' for type discrimination in discriminated unions",
    })
  ),
  props: SftpPropsSchema,
}).pipe(
  Schema.annotate({
    identifier: 'SftpConnection',
    title: 'SFTP Connection',
    description:
      'An SSH File Transfer server the transfer steps upload to, download from, list, rename and delete on. Its host key fingerprint is required.',
  }),
  Schema.check(Schema.makeFilter(httpOnlyKeyIssue))
)

export const FtpConnectionSchema = Schema.Struct({
  ...ConnectionBaseFields,
  type: Schema.Literal('ftp').pipe(
    Schema.annotate({
      description: "Constant value 'ftp' for type discrimination in discriminated unions",
    })
  ),
  props: FtpPropsSchema,
}).pipe(
  Schema.annotate({
    identifier: 'FtpConnection',
    title: 'FTP Connection',
    description:
      'An FTP server reached over explicit TLS, which the transfer steps upload to, download from, list, rename and delete on',
  }),
  Schema.check(Schema.makeFilter(httpOnlyKeyIssue))
)

// ─── SSH Connection ──────────────────────────────────────────────────────────

export const SshConnectionSchema = Schema.Struct({
  ...ConnectionBaseFields,
  type: Schema.Literal('ssh').pipe(
    Schema.annotate({
      description: "Constant value 'ssh' for type discrimination in discriminated unions",
    })
  ),
  props: SshPropsSchema,
}).pipe(
  Schema.annotate({
    identifier: 'SshConnection',
    title: 'SSH Connection',
    description:
      'An SSH server the ssh/command step runs a command on, declared in the config. Its host key fingerprint is required.',
  }),
  Schema.check(Schema.makeFilter(httpOnlyKeyIssue))
)

// ─── Outside SQL Database Connections ────────────────────────────────────────

export const PostgresConnectionSchema = Schema.Struct({
  ...ConnectionBaseFields,
  type: Schema.Literal('postgres').pipe(
    Schema.annotate({
      description: "Constant value 'postgres' for type discrimination in discriminated unions",
    })
  ),
  props: PostgresPropsSchema,
}).pipe(
  Schema.annotate({
    identifier: 'PostgresConnection',
    title: 'PostgreSQL Connection',
    description:
      'An outside PostgreSQL database whose tables or views a table of the app reads, and may write, in place (the table names it as its source). Nothing is copied and nothing is migrated.',
  }),
  Schema.check(Schema.makeFilter(httpOnlyKeyIssue))
)

export const MysqlConnectionSchema = Schema.Struct({
  ...ConnectionBaseFields,
  type: Schema.Literal('mysql').pipe(
    Schema.annotate({
      description: "Constant value 'mysql' for type discrimination in discriminated unions",
    })
  ),
  props: MysqlPropsSchema,
}).pipe(
  Schema.annotate({
    identifier: 'MysqlConnection',
    title: 'MySQL Connection',
    description:
      'An outside MySQL or MariaDB database whose tables or views a table of the app reads, and may write, in place (the table names it as its source). Nothing is copied and nothing is migrated.',
  }),
  Schema.check(Schema.makeFilter(httpOnlyKeyIssue))
)

// ─── Connection Union ────────────────────────────────────────────────────────

export const ConnectionSchema = Schema.Union([
  OAuth2ConnectionSchema,
  ApiKeyConnectionSchema,
  BasicConnectionSchema,
  BearerConnectionSchema,
  TokenExchangeConnectionSchema,
  SftpConnectionSchema,
  FtpConnectionSchema,
  SshConnectionSchema,
  PostgresConnectionSchema,
  MysqlConnectionSchema,
]).pipe(
  Schema.annotate({
    identifier: 'Connection',
    title: 'Connection',
    description:
      'External service connection for authenticated API calls. Referenced via $connection.NAME in actions.',
  })
)

/** @public */
export type Connection = Schema.Schema.Type<typeof ConnectionSchema>

// ─── Connections Array ───────────────────────────────────────────────────────

export const ConnectionsSchema = Schema.Array(ConnectionSchema).pipe(
  Schema.annotate({
    identifier: 'Connections',
    title: 'Connections',
    description: 'External service connections for authenticated HTTP actions',
  }),
  Schema.check(
    Schema.makeFilter((connections) => {
      const names = connections.map((c) => c.name)
      const uniqueNames = new Set(names)
      if (names.length !== uniqueNames.size) return 'Connection names must be unique'
      return (
        connections
          .flatMap((connection) => [providerIssue(connection), operationsIssue(connection)])
          .find((issue) => issue !== undefined) ?? true
      )
    })
  )
)

/** @public */
export type Connections = Schema.Schema.Type<typeof ConnectionsSchema>
