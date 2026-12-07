/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The life of a person's connection to an OAuth client (an AI client such as
 * Claude) on the admin audit trail: allowed, refused, its access changed,
 * ended, and a refresh the token endpoint refused because the connection had
 * ended.
 *
 * Every entry is about one grant, one account and one client, named by the
 * grant id the console's list and disconnect use, so the whole life of one
 * account's connection to one client reads under one resource id whether or
 * not a consent stands. The metadata names the client as the console row names
 * it and the account by its id: never a token, a secret, the client's own
 * `client_id` (an address, for a client identified by its metadata document)
 * or a scope.
 *
 * Every write is total: the act it records has already happened, so a write
 * that fails is logged by the store and never fails the disconnect, the ban or
 * the access change or the token answer that caused it.
 */

import { Effect, Option, Schema } from 'effect'
import { OAuthConnectionRepository } from '@/application/ports/repositories/auth/oauth-connection-repository'
import { emitAuditEvent } from '@/application/use-cases/admin/audit-log-emit'
import { authorActor, type UserActAuthor } from '@/application/use-cases/auth/record-user-acts'
import { AUDIT_ACTIONS } from '@/domain/models/api/admin/audit-log/action-catalog'
import { connectedClientIdentity } from '@/domain/models/app/auth/oauth-client-identity-service'
import { logError } from '@/infrastructure/logging/logger'
import type { OAuthEndingCause } from '@/application/ports/contracts/auth-hook-policies'
import type { AuditLogRepository } from '@/application/ports/repositories/admin/audit-log-repository'
import type { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import type { OAuthClientRecord } from '@/application/ports/repositories/auth/oauth-connection-repository'
import type { Actor } from '@/domain/models/api/admin/envelope/actor'
import type { ConnectionAccess } from '@/domain/models/app/auth/oauth-connection-access-service'

/** Who did an act on a connection: a person, an automation by name, or the system. */
export type AiClientAuthor = UserActAuthor | { readonly kind: 'system' }

/** Why a connection is being ended, and by whom: what its `disconnected` entry says. */
export interface AiClientEnding {
  readonly cause: OAuthEndingCause
  readonly author: AiClientAuthor
}

/** The account and the client a grant id names. */
export interface GrantKey {
  readonly userId: string
  readonly clientRowId: string
}

const grantKeySchema = Schema.Tuple([Schema.NonEmptyString, Schema.NonEmptyString])

/** The opaque id of one grant: base64url of its account id and its client's stored row id. */
export const grantIdOf = (key: GrantKey): string =>
  Buffer.from(JSON.stringify([key.userId, key.clientRowId]), 'utf8').toString('base64url')

/** The grant a grant id names, or `undefined` for anything {@link grantIdOf} never minted. */
export const parseGrantId = (id: string): GrantKey | undefined => {
  const parsed = Option.liftThrowable(() =>
    JSON.parse(Buffer.from(id, 'base64url').toString('utf8'))
  )()
  return Option.match(Option.flatMap(parsed, Schema.decodeUnknownOption(grantKeySchema)), {
    onNone: () => undefined,
    // A re-encoding that differs is an id this module did not mint (padding, stray bytes).
    onSome: ([userId, clientRowId]) =>
      grantIdOf({ userId, clientRowId }) === id ? { userId, clientRowId } : undefined,
  })
}

/**
 * The longest client-supplied text an entry keeps. A client's name and its
 * redirect address come from its own registration or metadata document, which
 * nothing else bounds, and an entry is written per consent answer: unbounded,
 * one registered client could grow the trail by the request-body ceiling on
 * every refusal.
 */
const CLIENT_TEXT_MAX_LENGTH = 256

/** `text` as an entry keeps it: null when absent, else its first {@link CLIENT_TEXT_MAX_LENGTH} characters. */
const boundedClientText = (text: string | undefined): string | null =>
  text === undefined ? null : Array.from(text).slice(0, CLIENT_TEXT_MAX_LENGTH).join('')

/** The client and the account as every entry's metadata names them: an absent half is null. */
export const aiClientMetadata = (
  client: OAuthClientRecord,
  userId: string
): Readonly<Record<string, unknown>> => {
  const { identifiedBy, redirectOrigin } = connectedClientIdentity(client)
  return {
    client: boundedClientText(client.name),
    identifiedBy: boundedClientText(identifiedBy),
    redirectOrigin: boundedClientText(redirectOrigin),
    account: userId,
  }
}

const SYSTEM_ACTOR: Actor = { id: null, type: 'system', role: 'system' }

const actorOf = (author: AiClientAuthor): Effect.Effect<Actor, never, AuthRepository> =>
  author.kind === 'system' ? Effect.succeed(SYSTEM_ACTOR) : authorActor(author)

/** The automation's name, on an entry an automation made. */
const automationOf = (author: AiClientAuthor): Readonly<Record<string, unknown>> =>
  author.kind === 'automation' ? { automation: author.automation } : {}

/** One entry about one grant. */
const emitAiClientAct = (input: {
  readonly action: string
  readonly actor: Actor
  readonly client: OAuthClientRecord
  readonly userId: string
  readonly severity: 'info' | 'warning'
  readonly result: 'success' | 'failure'
  readonly extra?: Readonly<Record<string, unknown>>
}): Effect.Effect<void, never, AuditLogRepository> =>
  emitAuditEvent({
    action: input.action,
    actor: input.actor,
    resourceId: grantIdOf({ userId: input.userId, clientRowId: input.client.clientRowId }),
    severity: input.severity,
    result: input.result,
    transport: 'api',
    metadata: { ...aiClientMetadata(input.client, input.userId), ...input.extra },
  })

/**
 * Record the connections an act ended: one `ai_client.disconnected` entry per
 * connection, with its cause, none when it ended none.
 */
export const recordEndedConnections = (
  userId: string,
  ended: ReadonlyArray<OAuthClientRecord>,
  ending: AiClientEnding
): Effect.Effect<void, never, AuthRepository | AuditLogRepository> =>
  ended.length === 0
    ? Effect.void
    : Effect.gen(function* () {
        const actor = yield* actorOf(ending.author)
        yield* Effect.forEach(
          ended,
          (client) =>
            emitAiClientAct({
              action: AUDIT_ACTIONS.AI_CLIENT_DISCONNECTED,
              actor,
              client,
              userId,
              severity: 'warning',
              result: 'success',
              extra: { cause: ending.cause, ...automationOf(ending.author) },
            }),
          { discard: true }
        )
      }).pipe(Effect.withSpan('auth.record-ended-ai-connections'))

/**
 * The client `clientId` names, for an entry about it; `undefined` when it is
 * unknown or cannot be read, logged, so the act it records still stands.
 */
const describedClient = (
  clientId: string
): Effect.Effect<OAuthClientRecord | undefined, never, OAuthConnectionRepository> =>
  Effect.gen(function* () {
    return yield* (yield* OAuthConnectionRepository).findClient(clientId)
  }).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() => {
        logError('[audit-log] could not read the OAuth client an entry is about', cause)
      })
    ),
    // effect-swallow: logged above; the act already stood, and an entry that cannot name its client is not written rather than written about no one.
    Effect.orElseSucceed(() => undefined)
  )

/**
 * Record a person's answer on the consent screen: `ai_client.connected` when
 * she allowed the client, with the `access` the Allow recorded (a re-consent
 * too), `ai_client.denied` when she refused it. Her act, an `info` that stood
 * either way.
 */
export const recordConsentAnswer = (input: {
  readonly userId: string
  readonly clientId: string
  readonly allowed: boolean
  readonly access?: ConnectionAccess
}): Effect.Effect<void, never, AuthRepository | AuditLogRepository | OAuthConnectionRepository> =>
  Effect.gen(function* () {
    const client = yield* describedClient(input.clientId)
    if (client === undefined) return
    const actor = yield* actorOf({ kind: 'user', userId: input.userId })
    yield* emitAiClientAct({
      action: input.allowed ? AUDIT_ACTIONS.AI_CLIENT_CONNECTED : AUDIT_ACTIONS.AI_CLIENT_DENIED,
      actor,
      client,
      userId: input.userId,
      severity: 'info',
      result: 'success',
      extra: input.access === undefined ? {} : { access: input.access },
    })
  }).pipe(Effect.withSpan('auth.record-consent-answer'))

/**
 * Record a person changing what her connection to `client` may do:
 * `ai_client.access_changed`, her act, with the access from now on and the
 * access before. The caller writes it only for a change to another value.
 */
export const recordAccessChanged = (input: {
  readonly userId: string
  readonly client: OAuthClientRecord
  readonly access: ConnectionAccess
  readonly previousAccess: ConnectionAccess
}): Effect.Effect<void, never, AuthRepository | AuditLogRepository> =>
  Effect.gen(function* () {
    const actor = yield* actorOf({ kind: 'user', userId: input.userId })
    yield* emitAiClientAct({
      action: AUDIT_ACTIONS.AI_CLIENT_ACCESS_CHANGED,
      actor,
      client: input.client,
      userId: input.userId,
      severity: 'info',
      result: 'success',
      extra: { access: input.access, previousAccess: input.previousAccess },
    })
  }).pipe(Effect.withSpan('auth.record-ai-access-changed'))

/**
 * Record a refresh token the token endpoint refused and removed because the
 * connection it was issued on no longer stands: `ai_client.refresh_refused`,
 * acted by the system. The caller records only a token it knew (a stored row
 * naming an account and a client), and the refusal deleted it, so one token
 * writes one entry at most.
 */
export const recordRefreshRefused = (input: {
  readonly userId: string
  readonly clientId: string
}): Effect.Effect<void, never, AuditLogRepository | OAuthConnectionRepository> =>
  Effect.gen(function* () {
    const client = yield* describedClient(input.clientId)
    if (client === undefined) return
    yield* emitAiClientAct({
      action: AUDIT_ACTIONS.AI_CLIENT_REFRESH_REFUSED,
      actor: SYSTEM_ACTOR,
      client,
      userId: input.userId,
      severity: 'warning',
      result: 'failure',
    })
  }).pipe(Effect.withSpan('auth.record-refresh-refused'))
