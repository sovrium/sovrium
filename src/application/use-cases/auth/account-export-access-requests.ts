/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { AccessRequestRepository } from '@/application/ports/repositories/auth/access-request-repository'
import { AccountDatabaseError } from '@/application/ports/repositories/auth/account-repository'
import { ACCESS_REQUEST_LIFETIME_MS } from '@/domain/models/app/auth/access-requests-service'

/** One pending access request, as the export shows it. */
export interface AccessRequestExport {
  readonly id: string
  readonly kind: 'invite' | 'role'
  readonly role: string
  readonly email: string | null
  readonly note: string | null
  readonly createdAt: string
}

/**
 * The caller's pending access requests for her export, oldest first, with the
 * address and the note she wrote: they are her own words about someone she
 * named, kept only while the request is pending.
 */
export const loadAccessRequestExport = (
  userId: string
): Effect.Effect<readonly AccessRequestExport[], AccountDatabaseError, AccessRequestRepository> =>
  Effect.gen(function* () {
    const rows = yield* (yield* AccessRequestRepository).listSince({
      since: new Date(Date.now() - ACCESS_REQUEST_LIFETIME_MS),
      requesterId: userId,
      limit: 100,
    })
    return rows.map((row) => ({
      id: row.id,
      kind: row.kind,
      role: row.role,
      email: row.email,
      note: row.note,
      createdAt: row.createdAt.toISOString(),
    }))
  }).pipe(
    Effect.mapError((error) => new AccountDatabaseError({ cause: error.cause })),
    Effect.withSpan('account.load-access-request-export')
  )
