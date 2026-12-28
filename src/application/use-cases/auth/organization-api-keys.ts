/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The API keys working in a customer organisation, as its owners see and end
 * them, and as one of its people sees hers. Whoever else asks reads
 * `undefined` or `false`, which the route answers as an organisation that does
 * not exist.
 */

import { DateTime, Effect } from 'effect'
import { OrganizationApiKeyRepository } from '@/application/ports/repositories/auth/organization-api-key-repository'
import { parseStoredApiKeyScope } from '@/domain/models/app/auth/api-key-scope-service'
import {
  organizationOfPageReader,
  ownedOrganization,
  roleInOrganization,
} from './active-organization'
import type { OrganizationApiKeyRecord } from '@/application/ports/repositories/auth/organization-api-key-repository'
import type { App } from '@/domain/models/app'
import type {
  OrganizationApiKey,
  OrganizationApiKeys,
} from '@/domain/models/app/auth/organization-api-keys-service'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'

/** A key as its list answers it. */
const toListed = ({
  scope,
  createdAt,
  lastUsedAt,
  holderName,
  ...key
}: OrganizationApiKeyRecord): OrganizationApiKey => ({
  ...key,
  holderName: holderName?.trim() || null,
  scope: parseStoredApiKeyScope(scope),
  createdAt: createdAt.toISOString(),
  lastUsedAt: lastUsedAt?.toISOString() ?? null,
})

/**
 * The keys that work in it: every one of its people's, for one of its owners;
 * the caller's own when she asks for hers (`holder: 'me'`), for any of its
 * people. `undefined` for anybody else.
 */
export const listOrganizationApiKeys = Effect.fn('auth.organization-api-keys.list')(function* (
  userId: string,
  organizationId: string,
  asked: { readonly holder?: 'me' | undefined } = {}
) {
  const role = yield* roleInOrganization(userId, organizationId)
  const hers = asked.holder === 'me'
  if (role === undefined || (role !== 'owner' && !hers)) return undefined
  const repository = yield* OrganizationApiKeyRepository
  const keys = yield* repository.list(organizationId, hers ? userId : undefined)
  return { apiKeys: keys.map(toListed) }
})

/**
 * The keys of the organisation a page's reader works in, with its name: every
 * one for an owner, her own for a member. Her membership and one read of the
 * keys, whatever their number. `undefined`, and no statement, for a visitor, a
 * guest, somebody who works in none, and an app serving no organisations or
 * making no keys.
 */
export const organizationApiKeysOfPageReader = Effect.fn(
  'auth.organization-api-keys.of-page-reader'
)(function* (app: App, session: SessionInfo | undefined) {
  if (!app.auth?.apiKeys) return undefined
  const reader = yield* organizationOfPageReader(app, session)
  if (reader === undefined) return undefined
  const { userId, id, name, role } = reader
  const owner = role === 'owner'
  const keys = yield* (yield* OrganizationApiKeyRepository).list(id, owner ? undefined : userId)
  const read: OrganizationApiKeys = {
    organization: { id, name },
    owner,
    reader: session?.email ?? '',
    apiKeys: keys.map(toListed),
    readAt: DateTime.formatIso(yield* DateTime.now),
  }
  return read
})

/** End one of them, as an owner: it is refused from its next request. */
export const revokeOrganizationApiKey = Effect.fn('auth.organization-api-keys.revoke')(function* (
  userId: string,
  target: { readonly organizationId: string; readonly keyId: string }
) {
  if ((yield* ownedOrganization(userId, target.organizationId)) === undefined) return false
  return yield* (yield* OrganizationApiKeyRepository).revoke(target.organizationId, target.keyId)
})
