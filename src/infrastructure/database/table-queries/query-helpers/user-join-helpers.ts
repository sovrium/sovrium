/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readableAddress } from '@/domain/models/app/auth/anonymous-sign-in-service'
import type { UserMetadataWithOptionalImage } from '@/application/ports/contracts/user-metadata'

/**
 * Row shape from a LEFT JOIN on the users table
 *
 * Fields are nullable because LEFT JOIN returns NULL when no user matches.
 */
export interface UserJoinRow {
  readonly userId: string | null | undefined
  readonly userName: string | null | undefined
  readonly userEmail: string | null | undefined
  readonly userImage: string | null | undefined
}

/**
 * Extract user metadata from a LEFT JOIN row
 *
 * Returns undefined when required fields (userId, userName) are missing, which
 * happens when the LEFT JOIN finds no matching user. An account without an
 * address (a guest's, one made by phone) reads with an empty `email`.
 */
export function extractUserFromRow(row: UserJoinRow): UserMetadataWithOptionalImage | undefined {
  if (row.userId && row.userName && row.userEmail) {
    return {
      id: row.userId,
      name: row.userName,
      email: readableAddress(row.userEmail) ?? '',
      image: row.userImage ?? undefined,
    }
  }
  return undefined
}
