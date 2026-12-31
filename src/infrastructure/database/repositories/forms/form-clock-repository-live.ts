/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { and, eq, notInArray } from 'drizzle-orm'
import { Effect } from 'effect'
import {
  FormClockDatabaseError,
  FormClockRepository,
} from '@/application/ports/repositories/forms/form-clock-repository'
import { writeWhileOrganizationOpen } from '@/infrastructure/database/account-hold'
import { resolveDialectSchema } from '@/infrastructure/database/drizzle/dialect-schema'
import { formClocks as formClocksPg } from '@/infrastructure/database/drizzle/schema/form-clocks'
import { formClocks as formClocksSqlite } from '@/infrastructure/database/drizzle/schema-sqlite/form-clocks'
import { makeDbWrap } from '@/infrastructure/database/sql/db-effect'
import {
  organizationOfOwnedRow,
  ownedWhereFiled,
} from '@/infrastructure/database/table-queries/statement/owned-rows'
import {
  layerWithinOrganization,
  type TenantDialect,
} from '@/infrastructure/database/table-queries/statement/tenant-relation'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

/**
 * Drizzle implementation of the timed-form clock port, resolved once per dialect
 * (`system.form_clocks` on PostgreSQL, the flat `system_form_clocks` on SQLite).
 */
const formClocks = resolveDialectSchema(formClocksPg, formClocksSqlite)

const failed = (cause: unknown) => new FormClockDatabaseError({ cause })

const wrap = makeDbWrap(failed)

/** A stored instant as a `Date` (a driver may hand back a string or a number). */
const asDate = (value: unknown): Date =>
  value instanceof Date ? value : new Date(typeof value === 'number' ? value : String(value))

/** Her clock on this form, where she works: another organisation's form is another one to answer. */
const clockOf = (dialect: TenantDialect, userId: string, formName: string) =>
  and(
    eq(formClocks.userId, userId),
    eq(formClocks.formName, formName),
    ownedWhereFiled(dialect, formClocks.organizationId)
  )

const readClock = (db: PortableDb, dialect: TenantDialect) => (userId: string, formName: string) =>
  wrap(() =>
    db
      .select({ startedAt: formClocks.startedAt })
      .from(formClocks)
      .where(clockOf(dialect, userId, formName))
      .limit(1)
  ).pipe(
    Effect.map((rows) => {
      const [row] = rows as readonly { readonly startedAt: unknown }[]
      return row === undefined ? undefined : asDate(row.startedAt)
    })
  )

export const FormClockRepositoryLive = layerWithinOrganization(FormClockRepository, {
  readClock,
  // Insert-if-absent, then read: two first openings at once keep the first written.
  startOrRead: (db, dialect) => (userId, formName, at) =>
    writeWhileOrganizationOpen(
      { client: db, dialect },
      (held) =>
        held
          .insert(formClocks)
          .values({ userId, formName, startedAt: at, ...organizationOfOwnedRow(dialect) })
          .onConflictDoNothing(),
      failed
    ).pipe(
      Effect.flatMap(() => readClock(db, dialect)(userId, formName)),
      Effect.map((kept) => kept ?? at)
    ),
  forget: (db, dialect) => (userId, formName) =>
    wrap(() => db.delete(formClocks).where(clockOf(dialect, userId, formName))).pipe(Effect.asVoid),
  // `notInArray` of an empty list matches every row: no form is timed any more.
  forgetAllBut: (db) => (timedForms) =>
    wrap(() =>
      db
        .delete(formClocks)
        .where(notInArray(formClocks.formName, [...timedForms]))
        .returning({ formName: formClocks.formName })
    ).pipe(Effect.map((rows) => (rows as readonly unknown[]).length)),
  // Her export: every organisation's.
  listForUser: (db) => (userId) =>
    wrap(() =>
      db
        .select({ formName: formClocks.formName, startedAt: formClocks.startedAt })
        .from(formClocks)
        .where(eq(formClocks.userId, userId))
    ).pipe(
      Effect.map((rows) =>
        (rows as readonly { readonly formName: string; readonly startedAt: unknown }[]).map(
          (row) => ({ formName: row.formName, startedAt: asDate(row.startedAt) })
        )
      )
    ),
})
