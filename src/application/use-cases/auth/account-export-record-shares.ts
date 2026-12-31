/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The record-share half of the GDPR export: the shares the caller made or
 * last changed, each with the address or group she shared with, and the shares
 * naming her as their person recipient, with neither the name nor the address
 * of who made them. A share to a group she belongs to is the group's, and is
 * not listed. Newest first, ties by record id.
 */

import { Effect } from 'effect'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import {
  RecordShareRepository,
  type StoredRecordShare,
} from '@/application/ports/repositories/tables/record-share-repository'
import type {
  accountExportRecordShareMadeSchema,
  accountExportRecordShareReceivedSchema,
} from '@/domain/models/api/auth/account/export'

type AccountExportRecordShareMade = typeof accountExportRecordShareMadeSchema.Type
type AccountExportRecordShareReceived = typeof accountExportRecordShareReceivedSchema.Type

/** The record-shares section, as the export payload carries it. */
export interface RecordSharesExport {
  readonly recordShares: {
    readonly made: readonly AccountExportRecordShareMade[]
    readonly received: readonly AccountExportRecordShareReceived[]
  }
}

/** Newest first, ties by record id. */
const newestFirst = (shares: readonly StoredRecordShare[]) =>
  shares.toSorted(
    (a, b) => b.createdAt.getTime() - a.createdAt.getTime() || a.recordId.localeCompare(b.recordId)
  )

const iso = (date: Readonly<Date> | null): string | null =>
  date === null ? null : date.toISOString()

/** Gather and shape the caller's record shares. */
export const loadRecordShareExport = Effect.fn('account.load-record-share-export')(function* (
  userId: string
) {
  const { made, received } = yield* (yield* RecordShareRepository).listForAccount(userId)
  const recipients = made.flatMap((share) =>
    share.recipientUserId === null ? [] : [share.recipientUserId]
  )
  // effect-swallow: a recipient whose account is gone is named by no address.
  const contacts = yield* Effect.orElseSucceed(
    (yield* AuthRepository).findUserContactsByIds([...new Set(recipients)]),
    () => new Map()
  )
  return {
    recordShares: {
      made: newestFirst(made).map((share): AccountExportRecordShareMade => ({
        id: share.id,
        table: share.tableName,
        recordId: share.recordId,
        level: share.level,
        recipient:
          share.recipientUserId === null
            ? { kind: 'group', name: share.recipientGroup ?? '' }
            : { kind: 'user', email: contacts.get(share.recipientUserId)?.email ?? '' },
        createdAt: share.createdAt.toISOString(),
        updatedAt: share.updatedAt.toISOString(),
        expiresAt: iso(share.expiresAt),
      })),
      received: newestFirst(received).map((share): AccountExportRecordShareReceived => ({
        id: share.id,
        table: share.tableName,
        recordId: share.recordId,
        level: share.level,
        createdAt: share.createdAt.toISOString(),
        expiresAt: iso(share.expiresAt),
      })),
    },
  } satisfies RecordSharesExport
})
