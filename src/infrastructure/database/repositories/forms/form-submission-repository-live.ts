/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { and, count, eq, gt, inArray, isNull, sql } from 'drizzle-orm'
import { Effect } from 'effect'
import {
  FormSubmissionDatabaseError,
  FormSubmissionRepository,
} from '@/application/ports/repositories/forms/form-submission-repository'
import {
  HeldAccountsOfUnit,
  filingIn,
  holdAuthor,
  writeWhileAccountExists,
  type HeldAccounts,
} from '@/infrastructure/database/account-hold'
import { formSubmissionsTable } from '@/infrastructure/database/drizzle/dialect-schema'
import { getPgDb } from '@/infrastructure/database/drizzle/portable-db'
import { chosenOptionsCountSql } from '@/infrastructure/database/form-option-stock-queries'
import {
  buildTopLevelInsertValues,
  devTimelineSubmittedAt,
  reserveInsertSql,
  type ReserveInput,
  type TopLevelInsertInput,
} from '@/infrastructure/database/form-submission-reserve-queries'
import { organizationWrittenIn } from '@/infrastructure/database/organizations/organization-hold'
import { makeDbWrap } from '@/infrastructure/database/sql/db-effect'
import { executeRawTypedOn } from '@/infrastructure/database/sql/dialect-execute'
import {
  organizationOfOwnedRow,
  ownedTowardsLimit,
  ownedWhereFiled,
} from '@/infrastructure/database/table-queries/statement/owned-rows'
import {
  layerWithinOrganization,
  type MembersWithinBoundary,
  type TenantDialect,
} from '@/infrastructure/database/table-queries/statement/tenant-relation'
import { withPromiseTransaction } from '@/infrastructure/database/transaction'
import { onDevTimeline } from '@/infrastructure/process/server-boot-instant'
import { FormQuizExplanationQueries } from './form-quiz-explanation-repository-live'
import { FormSubmissionAccessQueries } from './form-submission-access-repository-live'
import { FormSubmissionAutosaveQueries } from './form-submission-autosave-repository-live'
import { FormSubmissionEarlierQueries } from './form-submission-earlier-repository-live'
import { FormSubmissionResultTokenQueries } from './form-submission-result-token-repository-live'
import type { TopLevelFormSubmissionRow } from '@/application/ports/repositories/forms/form-submission-repository'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'
import type { formSubmissions } from '@/infrastructure/database/drizzle/schema/form-submissions'

/** Wrap a DB promise, adapting failures to FormSubmissionDatabaseError. */
const toError = (cause: unknown) => new FormSubmissionDatabaseError({ cause })
const wrap = makeDbWrap(toError)

/**
 * Project a Drizzle insert result back into the port's
 * `TopLevelFormSubmissionRow` shape. Falls back to the input values
 * when the row is missing — should never happen, but the renderer must
 * stay robust against unexpected driver behaviour.
 */
const shapeTopLevelRow = (
  row: Readonly<typeof formSubmissions.$inferSelect> | undefined,
  input: Readonly<TopLevelInsertInput>
): TopLevelFormSubmissionRow => {
  if (row === undefined) {
    return {
      id: '',
      formName: input.formName,
      formId: input.formId,
      status: input.status,
      data: input.data,
      linkedRecordTable: null,
      linkedRecordId: null,
    }
  }
  return {
    id: row.id,
    formName: row.formName ?? input.formName,
    formId: row.formId ?? input.formId,
    status: row.status ?? input.status,
    data: (row.data ?? input.data) as Record<string, unknown>,
    linkedRecordTable: row.linkedRecordTable ?? null,
    linkedRecordId: row.linkedRecordId ?? null,
  }
}

/** The transaction-scoped PostgreSQL lock every reservation and limited edit of a form takes. */
const formLockSql = (formName: string) =>
  sql`SELECT pg_advisory_xact_lock(hashtextextended(${formName}, 0))`

/**
 * Atomic cap-reservation insert.
 *
 * The `INSERT ... SELECT ... WHERE (count) < cap` statement is not race-free
 * on its own under PostgreSQL READ COMMITTED — concurrent transactions each
 * see only committed rows, so several can observe the same pre-insert count
 * and overshoot the cap. To serialize reservations per form we acquire a
 * transaction-scoped advisory lock keyed on the form name BEFORE the insert;
 * the lock auto-releases at commit. Each lock holder therefore sees every
 * prior holder's committed row, so at most `maxSubmissions` inserts succeed.
 *
 * SQLite serialises all writes via its database-level write lock, so the
 * advisory-lock dance is unnecessary there — the bare insert is already
 * atomic against concurrent writers.
 *
 * Returns the inserted row, or `undefined` when the cap was already reached
 * (the WHERE guard short-circuits the SELECT so zero rows insert).
 */
const reserveSlot = (
  db: PortableDb,
  dialect: TenantDialect,
  input: ReserveInput
): Effect.Effect<typeof formSubmissions.$inferSelect | undefined, FormSubmissionDatabaseError> => {
  if (dialect.sql.singleWriter) {
    // `drizzle-orm/sqlite-core` exposes run/all/get/values and has NO
    // `.execute()`; calling it here threw a TypeError that the forms route
    // reported as a 422 validation rejection. `executeRawTyped` is the
    // dialect-aware seam that picks `.all()` on this engine — and `.all()`
    // returns the RETURNING row for SQLite >= 3.35, which Bun ships.
    return writeWhileAccountExists(
      filingIn({ client: db, dialect }),
      input.submitterUserId,
      async (held) => {
        const rows = await executeRawTypedOn<typeof formSubmissions.$inferSelect>(
          dialect.kind,
          held,
          reserveInsertSql(dialect, input)
        )
        return rows[0]
      },
      toError
    )
  }
  const who = { author: input.submitterUserId, organization: organizationWrittenIn(dialect) }
  const reserve = (held: HeldAccounts) =>
    withPromiseTransaction(
      db,
      async (portableTx) => {
        await holdAuthor({ tx: portableTx, dialect }, who, held)
        const tx = getPgDb({ tx: portableTx, dialect })
        // Transaction-scoped advisory lock keyed on the form name. `hashtextextended`
        // maps the name to a bigint lock key; the lock blocks concurrent
        // reservations for the SAME form and is released automatically on commit.
        await tx.execute(formLockSql(input.formName))
        const rows = (await tx.execute(reserveInsertSql(dialect, input))) as ReadonlyArray<
          typeof formSubmissions.$inferSelect
        >
        return rows[0]
      },
      toError
    )
  return Effect.flatMap(HeldAccountsOfUnit, reserve)
}

const members: MembersWithinBoundary<typeof FormSubmissionRepository> = {
  create:
    (db, dialect) =>
    ({ pageName, shareToken, tableName, submittedData, guestEmail, ipAddress }) =>
      wrap(async () => {
        const [row] = await db
          .insert(formSubmissionsTable())
          .values({
            pageName,
            shareToken,
            tableName,
            submittedData,
            ...organizationOfOwnedRow(dialect),
            ...devTimelineSubmittedAt(),
            ...(guestEmail !== undefined ? { guestEmail } : {}),
            ...(ipAddress !== undefined ? { ipAddress } : {}),
          })
          .returning()
        return (row ?? {}) as Record<string, unknown>
      }),

  countRecentByIp:
    (db) =>
    ({ ipAddress, windowSeconds }) =>
      wrap(async () => {
        // On the same timeline the submissions are stamped on (`SOVRIUM_DEV_CLOCK`).
        const cutoff = onDevTimeline(new Date(Date.now() - windowSeconds * 1000))
        const submissions = formSubmissionsTable()
        const [row] = await db
          .select({ size: count() })
          .from(submissions)
          .where(
            and(
              eq(submissions.ipAddress, ipAddress),
              gt(submissions.submittedAt, cutoff),
              isNull(submissions.deletedAt)
            )
          )
        return Number(row?.size ?? 0)
      }),

  createTopLevel: (db, dialect) => (input) =>
    writeWhileAccountExists(
      filingIn({ client: db, dialect }),
      input.submitterUserId,
      async (held) => {
        const [row] = await held
          .insert(formSubmissionsTable())
          .values(buildTopLevelInsertValues(dialect, input))
          .returning()
        return shapeTopLevelRow(row, input)
      },
      toError
    ),

  countByFormNameAndStatus:
    (db, dialect) =>
    ({ formName, statuses, submitterUserId, table }) =>
      wrap(async () => {
        if (statuses.length === 0) return 0
        const submissions = formSubmissionsTable()
        const [row] = await db
          .select({ size: count() })
          .from(submissions)
          .where(
            and(
              eq(submissions.formName, formName),
              inArray(submissions.status, [...statuses]),
              isNull(submissions.deletedAt),
              submitterUserId === undefined
                ? undefined
                : eq(submissions.submitterUserId, submitterUserId),
              // One answer per account is one in each organisation she answers from.
              submitterUserId === undefined
                ? ownedTowardsLimit(dialect, table, submissions.organizationId)
                : ownedWhereFiled(dialect, submissions.organizationId)
            )
          )
        return Number(row?.size ?? 0)
      }),

  reserveTopLevelSlot: (db, dialect) => (input) =>
    // Atomic cap reservation: insert one row IFF the count of non-deleted
    // rows with a counted status is strictly below the cap. The count
    // subquery runs inside the INSERT...SELECT statement, so two
    // concurrent requests cannot both observe the same pre-insert count
    // and overshoot the cap — at most `maxSubmissions` inserts succeed.
    reserveSlot(db, dialect, input).pipe(
      Effect.flatMap((row) =>
        wrap(async () => (row === undefined ? undefined : shapeTopLevelRow(row, input)))
      )
    ),

  lockForm:
    (db, dialect) =>
    ({ formName }) =>
      dialect.sql.singleWriter
        ? Effect.void
        : wrap(() => getPgDb({ client: db, dialect }).execute(formLockSql(formName))).pipe(
            Effect.asVoid
          ),

  countChosenOptions: (db, dialect) => (input) =>
    wrap(async () => {
      if (input.options.length === 0 || input.statuses.length === 0) {
        return input.options.map(() => 0)
      }
      const rows = await executeRawTypedOn<Record<string, unknown>>(
        dialect.kind,
        db,
        chosenOptionsCountSql(dialect, input)
      )
      const [row] = rows
      return input.options.map((_, index) => Number(row?.[`c${index}`] ?? 0))
    }),

  updateStatus:
    (db) =>
    ({ id, status, statusReason }) =>
      wrap(() => {
        // Conditional spread keeps the column unchanged when the caller
        // omits a reason; explicitly passing `null` clears any prior
        // failure note (transitioning back to `done`).
        const reasonOverride = statusReason === undefined ? {} : { statusReason }
        const submissions = formSubmissionsTable()
        return db
          .update(submissions)
          .set({ status, ...reasonOverride })
          .where(eq(submissions.id, id))
          .then(() => undefined)
      }),

  ...FormSubmissionAccessQueries,
  ...FormSubmissionAutosaveQueries,
  ...FormSubmissionEarlierQueries,
  ...FormSubmissionResultTokenQueries,
  ...FormQuizExplanationQueries,
}

/**
 * Form Submission Repository Implementation (Drizzle).
 *
 * `countRecentByIp` filters by `submitted_at > now() - windowSeconds`
 * AND `deleted_at IS NULL`, so soft-deleted submissions don't count
 * toward the rate limit. The DB index on `(ip_address, submitted_at)`
 * makes this efficient even under heavy traffic.
 */
export const FormSubmissionRepositoryLive = layerWithinOrganization(
  FormSubmissionRepository,
  members
)
