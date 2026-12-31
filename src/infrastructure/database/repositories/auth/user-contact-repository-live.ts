/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The contact reads of the `AuthRepository`: an account's email, its name
 * and email, or its name and avatar, by id — singly, or for many ids in one query. Each is built over
 * the client of the `Database` the repository reads.
 */

import { and, asc, eq, inArray, isNull, or, sql } from 'drizzle-orm'
import { Effect } from 'effect'
import {
  AuthDatabaseError,
  type AuthRepository,
} from '@/application/ports/repositories/auth/auth-repository'
import { readableAddress } from '@/domain/models/app/auth/anonymous-sign-in-service'
import { storedAttributesOf } from '@/domain/models/app/auth/attributes-validation'
import { authUsersTable } from '@/infrastructure/database/drizzle/dialect-schema'
import { belongsTo } from '@/infrastructure/database/sql/auth-user-predicates'
import { makeDbWrap } from '@/infrastructure/database/sql/db-effect'
import type { PortableDb } from '@/infrastructure/database'

/** Wrap a DB promise, adapting failures to AuthDatabaseError. */
const wrap = makeDbWrap((error) => new AuthDatabaseError({ cause: error }))

/** An account's address as stored, when it is confirmed; `undefined` otherwise. */
export const findConfirmedEmailById = (db: PortableDb) => (userId: string) =>
  Effect.gen(function* () {
    const rows = yield* wrap(async () => {
      const users = authUsersTable()
      return await db
        .select({ email: users.email, emailVerified: users.emailVerified })
        .from(users)
        .where(eq(users.id, userId))
        .limit(1)
    })
    const row = rows[0]
    return row !== undefined && row.emailVerified === true
      ? (readableAddress(row.email) ?? undefined)
      : undefined
  })

/** The email of each of `userIds`, in one query, keyed by user id. */
export const findUserEmailsByIds = (db: PortableDb) => (userIds: readonly string[]) =>
  Effect.gen(function* () {
    const wanted = [...new Set(userIds)]
    if (wanted.length === 0) return new Map<string, string>()
    const rows = yield* wrap(async () => {
      const users = authUsersTable()
      return await db
        .select({ id: users.id, email: users.email })
        .from(users)
        .where(inArray(users.id, wanted))
    })
    // An account without an address (a guest's, one made by phone) has none to give.
    return new Map(
      rows.flatMap((row) => {
        const email = readableAddress(row.email)
        return email === null || email === '' ? [] : [[row.id, email] as const]
      })
    )
  })

/** An account's display name and email, by id. */
export const findUserContactById = (db: PortableDb) => (userId: string) =>
  Effect.gen(function* () {
    const result = yield* wrap(async () => {
      const users = authUsersTable()
      return await db
        .select({ name: users.name, email: users.email })
        .from(users)
        .where(eq(users.id, userId))
        .limit(1)
    })
    const row = result[0]
    return row === undefined
      ? undefined
      : { name: row.name ?? '', email: readableAddress(row.email) ?? '' }
  })

/** An account's name and avatar, by id, as stored. */
export const findUserProfileById = (db: PortableDb) => (userId: string) =>
  Effect.gen(function* () {
    const result = yield* wrap(async () => {
      const users = authUsersTable()
      return await db
        .select({ name: users.name, image: users.image })
        .from(users)
        .where(eq(users.id, userId))
        .limit(1)
    })
    const row = result[0]
    return row === undefined ? undefined : { name: row.name ?? null, image: row.image ?? null }
  })

/**
 * The display name, email and saved language (absent when none) of each of
 * `userIds`, in one query, keyed by user id.
 */
export const findUserContactsByIds = (db: PortableDb) => (userIds: readonly string[]) =>
  Effect.gen(function* () {
    const wanted = [...new Set(userIds)]
    if (wanted.length === 0)
      return new Map<string, { name: string; email: string; language?: string }>()
    const rows = yield* wrap(async () => {
      const users = authUsersTable()
      return await db
        .select({ id: users.id, name: users.name, email: users.email, language: users.language })
        .from(users)
        .where(inArray(users.id, wanted))
    })
    return new Map(
      rows
        .filter((row) => (readableAddress(row.email) ?? '') !== '')
        .map(
          (row) =>
            [
              row.id,
              {
                name: row.name ?? '',
                email: readableAddress(row.email) ?? '',
                ...(typeof row.language === 'string' && row.language !== ''
                  ? { language: row.language }
                  : {}),
              },
            ] as const
        )
    )
  })

/** An account's email, by id. */
export const findUserEmailById = (db: PortableDb) => (userId: string) =>
  Effect.gen(function* () {
    const result = yield* wrap(async () => {
      const users = authUsersTable()
      return await db
        .select({ email: users.email })
        .from(users)
        .where(eq(users.id, userId))
        .limit(1)
    })

    return readableAddress(result[0]?.email) ?? undefined
  })

/**
 * The values an administrator set on the account (`auth.attributes`): a JSON
 * object, stored as `jsonb` on PostgreSQL and as JSON text on SQLite. Anything
 * that is not an object (NULL, unreadable text) reads as no attribute.
 */
export const findUserAttributesById = (db: PortableDb) => (userId: string) =>
  Effect.gen(function* () {
    const result = yield* wrap(async () => {
      const users = authUsersTable()
      return await db
        .select({ attributes: users.attributes })
        .from(users)
        .where(eq(users.id, userId))
        .limit(1)
    })
    return storedAttributesOf(result[0]?.attributes)
  })

/**
 * The account id of each of `emails`, matched without regard to case, keyed by
 * the lowercased address.
 */
export const findUserIdsByEmails = (db: PortableDb) => (emails: readonly string[]) =>
  Effect.gen(function* () {
    // The engine's placeholder names no account: a typed placeholder matches nobody.
    const wanted = [...new Set(emails.map((email) => email.trim().toLowerCase()))].filter(
      (email) => email !== '' && readableAddress(email) !== null
    )
    if (wanted.length === 0) return new Map<string, string>()
    const rows = yield* wrap(async () => {
      const users = authUsersTable()
      return await db
        .select({ id: users.id, email: users.email })
        .from(users)
        .where(inArray(sql`lower(${users.email})`, wanted))
    })
    return new Map(rows.map((row) => [row.email.toLowerCase(), row.id] as const))
  })

/**
 * The accounts holding any of `roles`, not banned, with an email, ordered by
 * email and at most `limit`: who an approval request naming those roles is
 * emailed to. With `inside`, those holding one of its roles count too, while
 * they belong to its organisation. Naming no role reads nothing.
 */
export const findActiveAccountsWithRoles =
  (db: PortableDb) =>
  ({
    roles,
    inside,
    limit,
  }: Parameters<(typeof AuthRepository)['Service']['findActiveAccountsWithRoles']>[0]) =>
    Effect.gen(function* () {
      const held = inside === undefined || inside.roles.length === 0 ? undefined : inside
      if (roles.length === 0 && held === undefined) return []
      const rows = yield* wrap(async () => {
        const users = authUsersTable()
        return await db
          .select({ id: users.id, email: users.email })
          .from(users)
          .where(
            and(
              held === undefined
                ? inArray(users.role, [...roles])
                : or(
                    inArray(users.role, [...roles]),
                    and(inArray(users.role, [...held.roles]), belongsTo(db, held.organizationId))
                  ),
              or(isNull(users.banned), eq(users.banned, false))
            )
          )
          .orderBy(asc(users.email))
          .limit(limit)
      })
      return rows.flatMap((row) => {
        const email = readableAddress(row.email)
        return email === null || email === '' ? [] : [{ id: row.id, email }]
      })
    })

/**
 * The account's standing as one row: its role, its confirmed second factor,
 * its address and whether that address was proved, and its ban. `rows[0]` is `undefined`
 * for an absent row and `{ role: null }` for a NULL role: the two answers the
 * port keeps apart, without a second read.
 */
export const findUserRole = (db: PortableDb) => (userId: string) =>
  wrap(() => {
    const users = authUsersTable()
    return db
      .select({
        role: users.role,
        twoFactorEnabled: users.twoFactorEnabled,
        email: users.email,
        emailVerified: users.emailVerified,
        banned: users.banned,
        banExpires: users.banExpires,
      })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1)
  }).pipe(Effect.map((rows) => rows[0]))
