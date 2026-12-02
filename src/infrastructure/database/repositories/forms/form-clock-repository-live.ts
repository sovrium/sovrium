/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { and, eq, notInArray } from 'drizzle-orm'
import { Effect, Layer } from 'effect'
import {
  FormClockDatabaseError,
  FormClockRepository,
} from '@/application/ports/repositories/forms/form-clock-repository'
import { resolveDialectSchema } from '@/infrastructure/database/drizzle/dialect-schema'
import { Database } from '@/infrastructure/database/drizzle/layer'
import { formClocks as formClocksPg } from '@/infrastructure/database/drizzle/schema/form-clocks'
import { formClocks as formClocksSqlite } from '@/infrastructure/database/drizzle/schema-sqlite/form-clocks'
import { makeDbWrap } from '@/infrastructure/database/sql/db-effect'

/**
 * Drizzle implementation of the timed-form clock port, resolved once per dialect
 * (`system.form_clocks` on PostgreSQL, the flat `system_form_clocks` on SQLite).
 */
const formClocks = resolveDialectSchema(formClocksPg, formClocksSqlite)

const wrap = makeDbWrap((cause) => new FormClockDatabaseError({ cause }))

/** A stored instant as a `Date` (a driver may hand back a string or a number). */
const asDate = (value: unknown): Date =>
  value instanceof Date ? value : new Date(typeof value === 'number' ? value : String(value))

const clockOf = (userId: string, formName: string) =>
  and(eq(formClocks.userId, userId), eq(formClocks.formName, formName))

export const FormClockRepositoryLive = Layer.effect(
  FormClockRepository,
  Effect.map(Database, ({ client: db }) => {
    const readClock = (userId: string, formName: string) =>
      wrap(() =>
        db
          .select({ startedAt: formClocks.startedAt })
          .from(formClocks)
          .where(clockOf(userId, formName))
          .limit(1)
      ).pipe(
        Effect.map((rows) => {
          const [row] = rows as readonly { readonly startedAt: unknown }[]
          return row === undefined ? undefined : asDate(row.startedAt)
        })
      )
    return FormClockRepository.of({
      readClock,
      // Insert-if-absent, then read: two first openings at once keep the first written.
      startOrRead: (userId, formName, at) =>
        wrap(() =>
          db.insert(formClocks).values({ userId, formName, startedAt: at }).onConflictDoNothing()
        ).pipe(
          Effect.flatMap(() => readClock(userId, formName)),
          Effect.map((kept) => kept ?? at)
        ),
      forget: (userId, formName) =>
        wrap(() => db.delete(formClocks).where(clockOf(userId, formName))).pipe(Effect.asVoid),
      // `notInArray` of an empty list matches every row: no form is timed any more.
      forgetAllBut: (timedForms) =>
        wrap(() =>
          db
            .delete(formClocks)
            .where(notInArray(formClocks.formName, [...timedForms]))
            .returning({ formName: formClocks.formName })
        ).pipe(Effect.map((rows) => (rows as readonly unknown[]).length)),
      listForUser: (userId) =>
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
  })
)
