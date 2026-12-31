/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The reads of the `AuthRepository` about whom a person may choose: the
 * accounts a form offers, and which of the accounts a write names are her
 * colleagues. Each is built over the client of the `Database` the repository
 * reads, and limited to the organisation its caller works in.
 */

import { and, asc, inArray, isNull, not, or } from 'drizzle-orm'
import { Effect } from 'effect'
import { AuthDatabaseError } from '@/application/ports/repositories/auth/auth-repository'
import { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import { redactEmail } from '@/domain/kernel/sanitize/email-redaction'
import { readableAddress } from '@/domain/models/app/auth/anonymous-sign-in-service'
import { authUsersTable } from '@/infrastructure/database/drizzle/dialect-schema'
import { worksWithCaller } from '@/infrastructure/database/sql/auth-user-predicates'
import { makeDbWrap } from '@/infrastructure/database/sql/db-effect'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

/** The most accounts one list holds, far below both engines' parameter ceilings. */
const MAX_LISTED_ACCOUNTS = 1000

/** Wrap a DB promise, adapting failures to AuthDatabaseError. */
const wrap = makeDbWrap((error) => new AuthDatabaseError({ cause: error }))

/**
 * The label the account DIRECTORY prints: the name, or — for an account with
 * none — its email with the mailbox masked. The picker lists accounts to
 * every signed-in visitor, unlike a read surface, which labels only the
 * accounts a record the reader may see already references; an app open to
 * sign-up would otherwise publish its users' addresses to each of them.
 */
const directoryLabel = (row: { readonly name: string | null; readonly email: string }): string => {
  const name = typeof row.name === 'string' ? row.name.trim() : ''
  const email = readableAddress(row.email)
  return name.length > 0 || email === null ? name : redactEmail(email)
}

/** The accounts a `user` picker offers the caller, by label. */
export const listAccountChoices = (db: PortableDb) => (limit: number, roles?: readonly string[]) =>
  Effect.gen(function* () {
    const colleagues = worksWithCaller(db, yield* OrganizationBoundary)
    const bound = Math.max(0, Math.min(limit, MAX_LISTED_ACCOUNTS))
    if (bound === 0 || roles?.length === 0 || colleagues === 'nobody') return []
    const rows = yield* wrap(async () => {
      const users = authUsersTable()
      // No banned account, as in the directory; candidate roles narrow in the query.
      const held = roles === undefined ? undefined : inArray(users.role, [...roles])
      return await db
        .select({ id: users.id, name: users.name, email: users.email, role: users.role })
        .from(users)
        .where(and(or(isNull(users.banned), not(users.banned)), held, colleagues))
        .orderBy(asc(users.name), asc(users.email))
        .limit(bound)
    })
    return rows
      .map((row) => ({
        id: row.id,
        label: directoryLabel(row),
        ...(row.role ? { role: row.role } : {}),
      }))
      .toSorted((a, b) => a.label.localeCompare(b.label))
  })

/** Those of `userIds` who belong to the organisation the caller works in. */
export const colleaguesAmong = (db: PortableDb) => (userIds: readonly string[]) =>
  Effect.gen(function* () {
    const colleagues = worksWithCaller(db, yield* OrganizationBoundary)
    const ids = [...new Set(userIds)]
    if (colleagues === undefined) return new Set(ids)
    if (colleagues === 'nobody' || ids.length === 0) return new Set<string>()
    const rows = yield* wrap(async () => {
      const users = authUsersTable()
      return await db
        .select({ id: users.id })
        .from(users)
        .where(and(inArray(users.id, ids), colleagues))
    })
    return new Set(rows.map((row) => row.id))
  })
