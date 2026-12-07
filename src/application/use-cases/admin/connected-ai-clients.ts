/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The operator's view of the AI clients people connected to their accounts,
 * and its one action: ending a connection.
 *
 * A row is a grant, one account and one client, read from the same records
 * the person's own connected apps page reads (`listOAuthConnections`), with
 * the client named as the consent screen names it
 * (`connectedClientIdentity`), so the console and the person never disagree
 * about a client. The disconnect ends a grant through the same use-case the
 * person's own disconnect runs (`endOAuthConnections`): the consent removed,
 * the refresh tokens revoked, the outstanding access tokens refused.
 *
 * A grant is named by an opaque id carrying its account and its client's
 * stored row id. An id this read never handed out, or one naming a grant that
 * no longer stands, answers `notFound` alike, and ends nothing.
 */

import { Effect } from 'effect'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { grantIdOf, parseGrantId } from '@/application/use-cases/auth/ai-client-trail'
import {
  endOAuthConnections,
  listOAuthConnections,
} from '@/application/use-cases/auth/oauth-connections'
import {
  connectedClientIdentity,
  displayedClientName,
} from '@/domain/models/app/auth/oauth-client-identity-service'
import type { OAuthConnectionRecord } from '@/application/ports/repositories/auth/oauth-connection-repository'
import type {
  ConnectedAiClient,
  ConnectedAiClientsResponse,
} from '@/domain/models/api/admin/mcp/connected-clients'

/** Most recently used first, then most recently connected. */
const byRecency = (left: ConnectedAiClient, right: ConnectedAiClient): number =>
  (right.lastActiveAt ?? '').localeCompare(left.lastActiveAt ?? '') ||
  right.connectedAt.localeCompare(left.connectedAt)

/** The client's identity as the wire row carries it: an absent half is null. */
const rowIdentity = (record: OAuthConnectionRecord) => {
  const { identifiedBy, redirectOrigin } = connectedClientIdentity(record)
  return { identifiedBy: identifiedBy ?? null, redirectOrigin: redirectOrigin ?? null }
}

/** One grant as the console's row, beside the account that gave it. */
const rowOf = (
  record: OAuthConnectionRecord,
  account: { readonly name: string; readonly email: string } | undefined
): ConnectedAiClient => ({
  id: grantIdOf(record),
  name: displayedClientName(record.name) ?? null,
  ...rowIdentity(record),
  account: { id: record.userId, name: account?.name ?? '', email: account?.email ?? '' },
  connectedAt: record.connectedAt.toISOString(),
  lastActiveAt: record.lastActiveAt?.toISOString() ?? null,
  access: record.access,
})

/**
 * Every grant on the instance as the console lists it, each beside its
 * account, the accounts named in one lookup.
 */
export const listConnectedAiClients = Effect.fn('admin.list-connected-ai-clients')(function* () {
  const records = yield* listOAuthConnections()
  const auth = yield* AuthRepository
  const accounts = yield* auth.findUserContactsByIds([
    ...new Set(records.map((record) => record.userId)),
  ])
  const clients = records
    .map((record) => rowOf(record, accounts.get(record.userId)))
    .toSorted(byRecency)
  return { clients, total: clients.length } satisfies ConnectedAiClientsResponse
})

/** What a disconnect answers: whether the grant stood and ended. */
export type AiClientDisconnect = { readonly _tag: 'Disconnected' } | { readonly _tag: 'NotFound' }

const NOT_FOUND: AiClientDisconnect = { _tag: 'NotFound' }

/**
 * End the grant `grantId` names: its account's connection to that client,
 * exactly as the person's own disconnect ends it, recorded on the audit trail
 * as the administrator `adminId`'s act. An id that names no standing grant
 * ends nothing, records nothing and answers `NotFound`.
 */
export const disconnectAiClient = Effect.fn('admin.disconnect-ai-client')(function* (
  grantId: string,
  adminId: string
) {
  const key = parseGrantId(grantId)
  if (key === undefined) return NOT_FOUND
  const outcome = yield* endOAuthConnections({
    ...key,
    ending: { cause: 'operator', author: { kind: 'user', userId: adminId } },
  })
  if ('notFound' in outcome || outcome.ended === 0) return NOT_FOUND
  return { _tag: 'Disconnected' } satisfies AiClientDisconnect
})
