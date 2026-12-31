/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { DateTime, Effect } from 'effect'
import { OAuthConnectionRepository } from '@/application/ports/repositories/auth/oauth-connection-repository'
import {
  connectedClientIdentity,
  displayedClientName,
} from '@/domain/models/app/auth/oauth-client-identity-service'
import { recordAccessChanged, recordEndedConnections, type AiClientEnding } from './ai-client-trail'
import type { AuditLogRepository } from '@/application/ports/repositories/admin/audit-log-repository'
import type { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import type {
  OAuthConnectionError,
  OAuthConnectionKey,
  OAuthConnectionRecord,
} from '@/application/ports/repositories/auth/oauth-connection-repository'
import type { AccountExportConnectedApp } from '@/domain/models/api/auth/account/export'
import type { ConnectionAccess } from '@/domain/models/app/auth/oauth-connection-access-service'

/**
 * A person's connections to OAuth clients: the consent she gave a client on
 * the consent screen, and the grants it bought.
 *
 * A connection ends when she disconnects the client, an administrator bans
 * her or her password is reset, each through {@link endOAuthConnections}, and
 * when her account is deleted, which removes the rows with it. Signing out, a
 * session expiring and a role change do not end it. A token is honoured only
 * while its connection stands (`api/auth/oauth-token-standing.ts`), so
 * ending one refuses the client's outstanding access tokens on their next use,
 * not only its next refresh.
 */

/** What ending connections answers: whether the named connection was the person's. */
export type EndedConnections = { readonly ended: number } | { readonly notFound: true }

/**
 * End `userId`'s connection to the client whose stored row id is
 * `clientRowId`, or every connection she holds when it is absent: her consent
 * removed, her refresh tokens and stored access tokens deleted, together.
 *
 * A `clientRowId` that names no connection of hers, whoever else holds one to
 * that client, answers `notFound` and changes nothing, so a caller can answer
 * an unknown id and someone else's alike. Without one, a person holding no
 * connection ends none and answers `{ ended: 0 }`.
 *
 * Every connection that ended goes on the audit trail as one
 * `ai_client.disconnected` entry naming `ending`'s cause and author; an
 * ending that found no connection writes none. The entries are written once
 * the connections are gone, and a failed write never fails the ending.
 */
export const endOAuthConnections = (input: {
  readonly userId: string
  readonly clientRowId?: string
  readonly ending: AiClientEnding
}): Effect.Effect<
  EndedConnections,
  OAuthConnectionError,
  OAuthConnectionRepository | AuthRepository | AuditLogRepository
> =>
  Effect.gen(function* () {
    const repository = yield* OAuthConnectionRepository
    const clientId = yield* ownClientIdOf(input.userId, input.clientRowId)
    if (clientId === NOT_OWN) return { notFound: true } as const
    const ended = yield* repository.endConnections(input.userId, clientId)
    yield* recordEndedConnections(input.userId, ended, input.ending)
    return { ended: ended.length }
  }).pipe(Effect.withSpan('auth.end-oauth-connections'))

const NOT_OWN = Symbol('not-own')

/** The person's own connection to the client whose stored row id is `clientRowId`, if any. */
const ownConnectionOf = (
  userId: string,
  clientRowId: string
): Effect.Effect<
  OAuthConnectionRecord | undefined,
  OAuthConnectionError,
  OAuthConnectionRepository
> =>
  Effect.gen(function* () {
    return (yield* (yield* OAuthConnectionRepository).listConnections(userId)).find(
      (connection) => connection.clientRowId === clientRowId
    )
  })

/**
 * The OAuth `client_id` of the person's connection to the client whose stored
 * row id is `clientRowId`; `undefined` (every client) when none is named, and
 * {@link NOT_OWN} when it names no connection of hers.
 */
const ownClientIdOf = (
  userId: string,
  clientRowId: string | undefined
): Effect.Effect<
  string | undefined | typeof NOT_OWN,
  OAuthConnectionError,
  OAuthConnectionRepository
> =>
  Effect.gen(function* () {
    if (clientRowId === undefined) return undefined
    const own = yield* ownConnectionOf(userId, clientRowId)
    return own === undefined ? NOT_OWN : own.clientId
  })

/**
 * The access a consent held before a change to `access` wrote it: a
 * conditional change writes only a consent that read otherwise, and there
 * are two values.
 */
const otherAccess = (access: ConnectionAccess): ConnectionAccess =>
  access === 'full' ? 'read' : 'full'

/** What changing a connection's access answers: whether the named connection was the person's. */
export type ChangedConnectionAccess = { readonly changed: true } | { readonly notFound: true }

/**
 * Record what `userId`'s connection to the client whose stored row id is
 * `clientRowId` may do from now on. The connection is kept (no consent is
 * given again and no token is touched), and the MCP endpoint reads the new
 * access on the client's next call. A `clientRowId` that names no connection
 * of hers answers `notFound` and changes nothing.
 *
 * The change is conditional: only consents whose stored access reads
 * otherwise are written. When at least one was, the change goes on the audit
 * trail as one `ai_client.access_changed` entry, her act, whose previous
 * access is the other of the two values (the one the changed rows held).
 * When none was (the same value, or an identical change that landed first),
 * nothing is written and the answer is still `changed`. A failed audit write
 * never fails the change.
 */
export const setOAuthConnectionAccess = (input: {
  readonly userId: string
  readonly clientRowId: string
  readonly access: ConnectionAccess
}): Effect.Effect<
  ChangedConnectionAccess,
  OAuthConnectionError,
  OAuthConnectionRepository | AuthRepository | AuditLogRepository
> =>
  Effect.gen(function* () {
    const own = yield* ownConnectionOf(input.userId, input.clientRowId)
    if (own === undefined) return { notFound: true } as const
    const repository = yield* OAuthConnectionRepository
    const changedRows = yield* repository.changeConnectionAccess(
      input.userId,
      own.clientId,
      input.access
    )
    if (changedRows === 0) return { changed: true } as const
    yield* recordAccessChanged({
      userId: input.userId,
      client: own,
      access: input.access,
      previousAccess: otherAccess(input.access),
    })
    return { changed: true } as const
  }).pipe(Effect.withSpan('auth.set-oauth-connection-access'))

/**
 * What `userId`'s standing connection to the client `clientId` may do in the
 * organisation `organizationId`, `undefined` when she holds none there: her
 * connections to the same client in other organisations say nothing of it.
 */
export const oauthConnectionAccessIn = Effect.fn('auth.oauth-connection-access-in')(function* (
  connection: OAuthConnectionKey
) {
  const now = yield* DateTime.now
  return yield* (yield* OAuthConnectionRepository).connectionAccess(
    connection,
    DateTime.toDate(now)
  )
})

/**
 * Record the access a person chose when she allowed the client `clientId`,
 * on the consent the sign-in library has just written. Answers how many
 * consents carry it (none when the consent was not written).
 */
export const recordOAuthConnectionAccess = (input: {
  readonly userId: string
  readonly clientId: string
  readonly access: ConnectionAccess
  /** The organisation she named, when she named one: her other connections keep their access. */
  readonly organizationId?: string | undefined
}): Effect.Effect<number, OAuthConnectionError, OAuthConnectionRepository> =>
  Effect.gen(function* () {
    const repository = yield* OAuthConnectionRepository
    return yield* repository.setConnectionAccess(
      input.userId,
      input.clientId,
      input.access,
      input.organizationId
    )
  }).pipe(Effect.withSpan('auth.record-oauth-connection-access'))

/**
 * The connections, newest first: `userId`'s own when given, every person's
 * otherwise (the operator's list, each record naming its person).
 */
export const listOAuthConnections = (
  userId?: string
): Effect.Effect<
  ReadonlyArray<OAuthConnectionRecord>,
  OAuthConnectionError,
  OAuthConnectionRepository
> =>
  Effect.gen(function* () {
    const repository = yield* OAuthConnectionRepository
    return yield* repository.listConnections(userId)
  }).pipe(Effect.withSpan('auth.list-oauth-connections'))

/** The export's `connectedApps` section, as the export payload carries it. */
export interface ConnectedAppsExport {
  readonly connectedApps: readonly AccountExportConnectedApp[]
}

/**
 * `userId`'s connections as her data export lists them: each client named as
 * her connected apps page names it, newest first, with no id, token or scope.
 */
export const loadConnectedAppsExport = (
  userId: string
): Effect.Effect<ConnectedAppsExport, OAuthConnectionError, OAuthConnectionRepository> =>
  Effect.gen(function* () {
    const records = yield* listOAuthConnections(userId)
    return {
      connectedApps: records.map((record) => {
        const { identifiedBy, redirectOrigin } = connectedClientIdentity(record)
        return {
          name: displayedClientName(record.name) ?? null,
          identifiedBy: identifiedBy ?? null,
          redirectOrigin: redirectOrigin ?? null,
          connectedAt: record.connectedAt.toISOString(),
          lastActiveAt: record.lastActiveAt?.toISOString() ?? null,
          access: record.access,
        }
      }),
    }
  }).pipe(Effect.withSpan('account.load-connected-apps-export'))

/**
 * End `userId`'s connection to the client `clientId` (its OAuth `client_id`)
 * whose access choice could not be recorded, so no wider connection than the
 * one she chose stands. No audit entry: the connection never stood as chosen.
 */
export const endUnrecordedOAuthConnection = Effect.fn('auth.end-unrecorded-oauth-connection')(
  function* (userId: string, clientId: string) {
    const repository = yield* OAuthConnectionRepository
    yield* repository.endConnections(userId, clientId)
  }
)
