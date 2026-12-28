/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { strictKeysAnnotation } from '@/domain/kernel/config-parsing/strict-keys'
import type { ConnectionAccess } from '@/domain/models/app/auth/oauth-connection-access-service'

/**
 * The AI clients a person has connected to her account through the consent
 * screen, and how she ends one.
 *
 * - `GET /api/account/connected-apps` answers `{ connections }`, the caller's
 *   own connections only.
 * - `DELETE /api/account/connected-apps/{id}` disconnects one of them and
 *   answers `{ disconnected: true }`; an id that is not one of the caller's
 *   connections answers 404, whether it belongs to someone else or to no one.
 * - `PATCH /api/account/connected-apps/{id}` with `{ access: 'read' | 'full' }`
 *   changes what one of them may do, without reconnecting, and answers the
 *   row; another value answers 400, and an id that is not the caller's 404.
 *
 * A row describes a connection, never a credential: no token, no client
 * secret and no scope string leaves the server. The row is person-agnostic, so
 * the operator console lists the same rows for every account, each beside the
 * person it belongs to.
 */

/**
 * What the client may do as the person: `read` (only the tools that change
 * nothing, as a read-only API key) or `full` (read and change what her account
 * can). The words of an API key's scope.
 */
/**
 * The words, checked against the rule's own type: a word the rule does not
 * know fails the type check here, and a word the rule adds that this list
 * lacks fails the co-located test, so the wire can never drift from the rule.
 */
const CONNECTION_ACCESS_WORDS = ['read', 'full'] as const satisfies ReadonlyArray<ConnectionAccess>

export const connectionAccessSchema = Schema.Literals(CONNECTION_ACCESS_WORDS).annotate({
  description:
    'What the client may do as this person: `read` for only the tools that change nothing, `full` to also change what her account can. A connection made before the choice existed reads `full`',
})

const text = (description: string) => Schema.String.annotate({ description })
const nullableText = (description: string) => Schema.NullOr(Schema.String).annotate({ description })

export const connectedAppRowSchema = Schema.Struct({
  id: text(
    'Id of the connected client, unique among one person’s connections; the target of a disconnect. Never the client’s `client_id`, which for a client identified by its metadata document is an address'
  ),
  name: nullableText('The name the client gives itself; null when it gives none'),
  identifiedBy: nullableText(
    'For a client identified by its metadata document, the host that serves the document; null for a registered client. Proves control of that host, not who runs the client'
  ),
  redirectOrigin: nullableText(
    'For a registered client, the origin of its first registered redirect address, which nobody verified; null for a client identified by its metadata document'
  ),
  connectedAt: text('ISO 8601 instant the person gave her consent'),
  lastActiveAt: nullableText(
    'ISO 8601 instant the client last obtained access for this person (its sign-in or its last token refresh); null when unknown'
  ),
  role: text('The role the client acts as: the person’s own role, read when the list is answered'),
  tables: Schema.Array(Schema.String).annotate({
    description:
      'The tables the client reaches as this person: her role’s reach intersected with the connection’s access choice, judged as the AI tools judge them; empty when it reaches none',
  }),
  automations: Schema.Array(Schema.String).annotate({
    description:
      'The manual automations the client may start as this person, by name: those her role may start, and none when the connection is read only; empty when it may start none',
  }),
  access: connectionAccessSchema,
}).annotate({ identifier: 'ConnectedAppRow' })

export type ConnectedAppRow = Schema.Schema.Type<typeof connectedAppRowSchema>

/** `GET /api/account/connected-apps` — the caller's own connections. */
export const connectedAppsResponseSchema = Schema.Struct({
  connections: Schema.Array(connectedAppRowSchema).annotate({
    description: 'The caller’s connections, newest first; empty when she has none',
  }),
}).annotate({
  strictKeys: true,
  title: 'sovrium:strict-keys',
  identifier: 'ConnectedApps',
})

/** `PATCH /api/account/connected-apps/{id}` — the body: what the connection may do from now on. */
export const connectedAppAccessRequestSchema = Schema.Struct({
  access: connectionAccessSchema,
}).annotate(strictKeysAnnotation('ConnectedAppAccessRequest'))

/** `DELETE /api/account/connected-apps/{id}` — answered once the connection has ended. */
export const connectedAppDisconnectResponseSchema = Schema.Struct({
  disconnected: Schema.Literal(true).annotate({
    description:
      'The connection has ended: the consent is removed, its refresh tokens are revoked and its access tokens are refused',
  }),
}).annotate({ identifier: 'ConnectedAppDisconnect' })
