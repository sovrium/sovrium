/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Who a share request names: an account by its address, or a declared group.
 */

import { Effect } from 'effect'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { OrganizationRepository } from '@/application/ports/repositories/auth/organization-repository'
import { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import { logError } from '@/infrastructure/logging/logger'
import type { StoredRecordShare } from '@/application/ports/repositories/tables/record-share-repository'
import type { App, Table } from '@/domain/models/app'

/** The recipient of a share. */
export type ShareRecipient =
  | { readonly kind: 'user'; readonly userId: string; readonly email: string }
  | { readonly kind: 'group'; readonly group: string }

/** The recipient a request names, as it was sent. */
interface NamedRecipient {
  readonly email?: string | undefined
  readonly group?: string | undefined
}

const addressOf = (named: NamedRecipient): string => (named.email ?? '').trim().toLowerCase()

/**
 * Whether `userId` may open a record of `tableName` through a share made here:
 * a record of a customer is shared inside its organisation, so an account that
 * is not in it is answered as one that does not exist.
 */
const reachesRecordsOf = Effect.fnUntraced(function* (tableName: string, userId: string) {
  const reach = yield* OrganizationBoundary
  if (reach.kind !== 'one' || !reach.tables.has(sanitizeTableName(tableName))) return true
  const organizations = yield* OrganizationRepository
  return (yield* organizations.findMembership(userId, reach.organizationId)) !== undefined
})

/** The account or group a request names, or why it is refused. */
export const shareRecipientOf = Effect.fn('tables.record-share.recipient')(function* (
  target: {
    readonly app: App
    readonly table: Table
    readonly caller: { readonly userId: string }
  },
  named: NamedRecipient
) {
  const { app, table, caller } = target
  if (named.group !== undefined) {
    const declared = (app.auth?.groups ?? []).some((group) => group.name === named.group)
    return declared
      ? { kind: 'group' as const, group: named.group }
      : ({ kind: 'refused', code: 'share_recipient_unknown', group: true } as const)
  }
  const email = addressOf(named)
  const found = yield* (yield* AuthRepository).findUserIdsByEmails([email])
  const userId = found.get(email)
  if (userId === caller.userId) return { kind: 'refused', code: 'share_recipient_self' } as const
  if (userId === undefined || !(yield* reachesRecordsOf(table.name, userId))) {
    return { kind: 'refused', code: 'share_recipient_unknown' } as const
  }
  return { kind: 'user' as const, userId, email }
})

/** The accounts named by `userIds`, by id; none of them when they cannot be read. */
export const shareContactsOf = Effect.fn('tables.record-share.contacts')(function* (
  userIds: readonly string[]
) {
  const auth = yield* AuthRepository
  return yield* auth.findUserContactsByIds(userIds).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() =>
        logError('[record-share] the accounts of a share could not be read; naming nobody', cause)
      )
    ),
    // effect-swallow: logged above; a share whose people cannot be named is still a share.
    Effect.orElseSucceed(() => new Map())
  )
})

/**
 * Whether the request names a recipient who already holds a share of the
 * record, judged from the record's own shares alone (no address is looked up
 * in the app's accounts): a full record still takes a change of one of them.
 */
export const namesHolderOf = Effect.fn('tables.record-share.names-holder')(function* (
  stored: readonly StoredRecordShare[],
  named: NamedRecipient
) {
  if (named.group !== undefined) {
    return stored.some((share) => share.recipientGroup === named.group)
  }
  const email = addressOf(named)
  const ids = stored.flatMap((share) => (share.recipientUserId ? [share.recipientUserId] : []))
  if (ids.length === 0) return false
  const contacts = yield* shareContactsOf(ids)
  return [...contacts.values()].some((contact) => contact.email.toLowerCase() === email)
})
