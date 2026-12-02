/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { and, eq, gt, isNull } from 'drizzle-orm'
import { Effect } from 'effect'
import {
  BootstrapTokenDatabaseError,
  BootstrapTokenRepository,
} from '@/application/ports/repositories/auth/bootstrap-token-repository'
import {
  BootstrapTokenAlreadyUsedError,
  BootstrapTokenExpiredError,
  BootstrapTokenNotFoundError,
  type BootstrapToken,
} from '@/domain/models/process-env'
import { resolveDialectSchema } from '@/infrastructure/database/drizzle/dialect-schema'
import {
  layerOverDatabase,
  type MembersOverDatabase,
} from '@/infrastructure/database/drizzle/layer'
import { sovriumBootstrapTokens as sovriumBootstrapTokensPg } from '@/infrastructure/database/drizzle/schema/bootstrap-tokens'
import { sovriumBootstrapTokens as sovriumBootstrapTokensSqlite } from '@/infrastructure/database/drizzle/schema-sqlite/bootstrap-tokens'
import { makeDbWrap } from '@/infrastructure/database/sql/db-effect'

const sovriumBootstrapTokens = resolveDialectSchema(
  sovriumBootstrapTokensPg,
  sovriumBootstrapTokensSqlite
)

/** Wrap a DB promise, adapting failures to BootstrapTokenDatabaseError. */
const wrap = makeDbWrap((cause) => new BootstrapTokenDatabaseError({ cause }))

/**
 * Bootstrap Token Repository Implementation (Drizzle).
 *
 * `claim` is a 3-step atomic flow:
 *
 *   1. Lookup row by `tokenHash`.
 *   2. Validate expiry + unused state.
 *   3. UPDATE ... SET used_at = now() WHERE token_hash = ? AND used_at IS NULL
 *      AND expires_at > now()  — a single conditional UPDATE so two
 *      concurrent claim requests for the same token cannot both win.
 *      If the UPDATE returns 0 rows, the second caller re-reads the row
 *      to decide whether to fail with `Expired` or `AlreadyUsed`.
 */
const decodeRow = (row: Readonly<Record<string, unknown>>): BootstrapToken => {
  const { usedAt } = row
  return {
    tokenHash: String(row['tokenHash']),
    expiresAt: row['expiresAt'] as Date,
    ...(usedAt instanceof Date ? { usedAt } : {}),
    createdAt: row['createdAt'] as Date,
  }
}

const members: MembersOverDatabase<typeof BootstrapTokenRepository> = {
  create:
    (db) =>
    ({ tokenHash, expiresAt }) =>
      wrap(async () => {
        const [row] = await db
          .insert(sovriumBootstrapTokens)
          .values({ tokenHash, expiresAt })
          .returning()
        return decodeRow((row ?? {}) as Record<string, unknown>)
      }),

  findClaimable: (db) => (tokenHash: string) =>
    Effect.gen(function* () {
      const rows = yield* wrap(() =>
        db
          .select()
          .from(sovriumBootstrapTokens)
          .where(eq(sovriumBootstrapTokens.tokenHash, tokenHash))
          .limit(1)
      )
      if (rows[0] === undefined) {
        return yield* new BootstrapTokenNotFoundError({ tokenHash })
      }
      const row = decodeRow(rows[0] as Record<string, unknown>)
      if (row.usedAt !== undefined) {
        return yield* new BootstrapTokenAlreadyUsedError({ usedAt: row.usedAt })
      }
      if (row.expiresAt.getTime() <= Date.now()) {
        return yield* new BootstrapTokenExpiredError({ expiresAt: row.expiresAt })
      }
      return row
    }),

  claim: (db) => (tokenHash: string) =>
    Effect.gen(function* () {
      const now = new Date()

      // Step 1: optimistic conditional update — succeeds atomically when
      // (token exists) AND (unused) AND (not expired).
      const updated = yield* wrap(() =>
        db
          .update(sovriumBootstrapTokens)
          .set({ usedAt: now })
          .where(
            and(
              eq(sovriumBootstrapTokens.tokenHash, tokenHash),
              isNull(sovriumBootstrapTokens.usedAt),
              gt(sovriumBootstrapTokens.expiresAt, now)
            )
          )
          .returning()
      )

      if (updated.length > 0 && updated[0] !== undefined) {
        return decodeRow(updated[0] as Record<string, unknown>)
      }

      // Step 2: claim failed — figure out *why* by reading the row.
      const rows = yield* wrap(() =>
        db
          .select()
          .from(sovriumBootstrapTokens)
          .where(eq(sovriumBootstrapTokens.tokenHash, tokenHash))
          .limit(1)
      )

      if (rows[0] === undefined) {
        return yield* new BootstrapTokenNotFoundError({ tokenHash })
      }

      const row = decodeRow(rows[0] as Record<string, unknown>)

      if (row.usedAt !== undefined) {
        return yield* new BootstrapTokenAlreadyUsedError({ usedAt: row.usedAt })
      }
      // The conditional UPDATE missed but the row is unused — must be expired.
      return yield* new BootstrapTokenExpiredError({ expiresAt: row.expiresAt })
    }),

  expireAll: (db) =>
    wrap(() => {
      const now = new Date()
      return db
        .update(sovriumBootstrapTokens)
        .set({ expiresAt: now })
        .where(
          and(
            isNull(sovriumBootstrapTokens.usedAt),
            // Only touch rows that haven't already expired, to keep the
            // operation idempotent and the audit clean.
            gt(sovriumBootstrapTokens.expiresAt, now)
          )
        )
    }).pipe(Effect.asVoid),

  // eslint-disable-next-line drizzle/enforce-delete-with-where -- intentional: purgeAll deletes EVERY row by design (bootstrap window closed)
  purgeAll: (db) => wrap(() => db.delete(sovriumBootstrapTokens)).pipe(Effect.asVoid),
}

export const BootstrapTokenRepositoryLive = layerOverDatabase(BootstrapTokenRepository, members)
