/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  and,
  count,
  desc,
  eq,
  inArray,
  isNull,
  lt,
  max,
  notInArray,
  sql,
  type SQL,
  type SQLWrapper,
} from 'drizzle-orm'
import { FormSubmissionDatabaseError } from '@/application/ports/repositories/forms/form-submission-repository'
import { formSubmissionsTable } from '@/infrastructure/database/drizzle/dialect-schema'
import { inReadWriteTransaction } from '@/infrastructure/database/read-write-sweep'
import { makeDbWrap } from '@/infrastructure/database/sql/db-effect'
import { dialectSqlStrategyFor } from '@/infrastructure/database/sql/dialect-sql-strategy'
import {
  ownedAsFiled,
  ownedByLink,
  ownedByLinkToWrite,
} from '@/infrastructure/database/table-queries/statement/owned-rows'
import { recordDbRowsReturned } from '@/infrastructure/telemetry/db-query-counter'
import type { FormSubmissionRepository } from '@/application/ports/repositories/forms/form-submission-repository'
import type { DatabaseDialect } from '@/domain/models/process-env/database/database-dialect'
import type { DatabaseService } from '@/infrastructure/database/drizzle/layer'
import type {
  MembersWithinBoundary,
  UnboundedMember,
} from '@/infrastructure/database/table-queries/statement/tenant-relation'

/** Wrap a DB promise, adapting failures to FormSubmissionDatabaseError. */
const wrap = makeDbWrap((cause) => new FormSubmissionDatabaseError({ cause }))

/**
 * A stored `data` value as an object: JSONB arrives parsed on PostgreSQL, while
 * SQLite's JSON text column may arrive as the raw string.
 */
const readStoredData = (value: unknown): Record<string, unknown> => {
  const parsed = typeof value === 'string' ? (JSON.parse(value) as unknown) : value
  return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
    ? (parsed as Record<string, unknown>)
    : {}
}

/**
 * The two draft sweeps open their transaction READ WRITE (`read-write-sweep.ts`)
 * on the service's client: the hourly sweep must keep deleting on a managed
 * PostgreSQL that has gone read-only for lack of disk.
 */
const deleteDraftsSavedBefore =
  (
    database: DatabaseService
  ): UnboundedMember<FormSubmissionRepository['Service']['deleteDraftsSavedBefore']> =>
  ({ formName, savedBefore }) =>
    wrap(async () => {
      const submissions = formSubmissionsTable()
      const removed = await inReadWriteTransaction(database, (tx) =>
        tx
          .delete(submissions)
          .where(
            and(
              eq(submissions.formName, formName),
              eq(submissions.status, 'draft'),
              lt(submissions.submittedAt, savedBefore)
            )
          )
          .returning({ id: submissions.id })
      )
      return removed.length
    })

const deleteDraftsOutside =
  (
    database: DatabaseService
  ): UnboundedMember<FormSubmissionRepository['Service']['deleteDraftsOutside']> =>
  ({ formNames }) =>
    wrap(async () => {
      const submissions = formSubmissionsTable()
      const drafts = eq(submissions.status, 'draft')
      const removed = await inReadWriteTransaction(database, (tx) =>
        tx
          .delete(submissions)
          .where(
            formNames.length === 0
              ? drafts
              : and(drafts, notInArray(submissions.formName, [...formNames]))
          )
          .returning({ id: submissions.id })
      )
      return removed.length
    })

/**
 * The sum of every row's submission instant, in milliseconds. It changes when
 * a row joins or leaves the set (a status moved, one deleted while another was
 * accepted), which the count and the newest instant can both miss.
 */
const instantsSum = (kind: DatabaseDialect, column: SQLWrapper): SQL<unknown> =>
  dialectSqlStrategyFor(kind).byEngine({
    sqlite: sql<unknown>`sum(${column})`,
    postgres: sql<unknown>`sum(floor(extract(epoch from ${column}) * 1000))`,
  })

const stampInstant = (value: unknown): string =>
  value === null || value === undefined ? '-' : String(new Date(value as string).getTime())

/** The accepted answers' count, and the stamp folding the aggregate read of them. */
const answersStampOf = (
  row:
    | {
        readonly total: number
        readonly newest: unknown
        readonly edited: unknown
        readonly instants: unknown
        readonly lastId: string | null
      }
    | undefined
): { readonly count: number; readonly stamp: string } => {
  const total = Number(row?.total ?? 0)
  const parts = [
    total,
    stampInstant(row?.newest),
    stampInstant(row?.edited),
    String(row?.instants ?? '-'),
    row?.lastId ?? '-',
  ]
  return { count: total, stamp: parts.join(':') }
}

/**
 * The ledger queries behind a form's private links — a draft's resume link
 * (`saveAndResume`) and a submission's edit link (`editAfterSubmit`): reach a
 * row by the digest of its token, rewrite its answers, and delete the drafts
 * nobody can reopen. Each is built over the `Database` service like the
 * repository's own members, and spread into them.
 */
export const FormSubmissionAccessQueries: Pick<
  MembersWithinBoundary<typeof FormSubmissionRepository>,
  | 'setAccessTokenHash'
  | 'findByAccessToken'
  | 'deleteById'
  | 'deleteDraftsSavedBefore'
  | 'deleteDraftsOutside'
  | 'listAcceptedAnswers'
  | 'readAcceptedAnswersStamp'
  | 'updateData'
  | 'linkRecord'
> = {
  setAccessTokenHash:
    (db) =>
    ({ id, accessTokenHash }) =>
      wrap(() => {
        const submissions = formSubmissionsTable()
        return db
          .update(submissions)
          .set({ accessTokenHash })
          .where(eq(submissions.id, id))
          .then(() => undefined)
      }),

  findByAccessToken:
    (db, dialect) =>
    ({ formName, accessTokenHash, toWrite }) =>
      wrap(async () => {
        const submissions = formSubmissionsTable()
        const opened = toWrite === true ? ownedByLinkToWrite : ownedByLink
        const [row] = await db
          .select({
            id: submissions.id,
            status: submissions.status,
            data: submissions.data,
            submittedAt: submissions.submittedAt,
            linkedRecordId: submissions.linkedRecordId,
            submitterUserId: submissions.submitterUserId,
          })
          .from(submissions)
          .where(
            and(
              eq(submissions.formName, formName),
              eq(submissions.accessTokenHash, accessTokenHash),
              isNull(submissions.deletedAt),
              opened(dialect, submissions.organizationId)
            )
          )
          .limit(1)
        if (row === undefined) return undefined
        return {
          id: row.id,
          status: row.status ?? '',
          data: readStoredData(row.data),
          submittedAt: new Date(row.submittedAt),
          linkedRecordId: row.linkedRecordId ?? null,
          submitterUserId: row.submitterUserId ?? null,
        }
      }),

  deleteById:
    (db) =>
    ({ id }) =>
      wrap(() => {
        const submissions = formSubmissionsTable()
        return db
          .delete(submissions)
          .where(eq(submissions.id, id))
          .then(() => undefined)
      }),

  deleteDraftsSavedBefore: (client, dialect) => deleteDraftsSavedBefore({ client, dialect }),

  deleteDraftsOutside: (client, dialect) => deleteDraftsOutside({ client, dialect }),

  listAcceptedAnswers:
    (db, dialect) =>
    ({ formName, statuses, limit }) =>
      wrap(async () => {
        if (statuses.length === 0) return []
        const submissions = formSubmissionsTable()
        const rows = await db
          .select({ data: submissions.data })
          .from(submissions)
          .where(
            and(
              eq(submissions.formName, formName),
              inArray(submissions.status, [...statuses]),
              isNull(submissions.deletedAt),
              ownedAsFiled(dialect, submissions.organizationId)
            )
          )
          .orderBy(desc(submissions.submittedAt), desc(submissions.id))
          .limit(limit)
        // The rows a summary reads count toward the operator's `X-Sovrium-Db-Rows`.
        recordDbRowsReturned(rows.length)
        return rows.map((row) => readStoredData(row.data))
      }),

  readAcceptedAnswersStamp:
    (db, dialect) =>
    ({ formName, statuses }) =>
      wrap(async () => {
        if (statuses.length === 0) return { count: 0, stamp: '0' }
        const submissions = formSubmissionsTable()
        const [row] = await db
          .select({
            total: count(),
            newest: max(submissions.submittedAt),
            edited: max(submissions.editedAt),
            instants: instantsSum(dialect.kind, submissions.submittedAt),
            lastId: max(submissions.id),
          })
          .from(submissions)
          .where(
            and(
              eq(submissions.formName, formName),
              inArray(submissions.status, [...statuses]),
              isNull(submissions.deletedAt),
              ownedAsFiled(dialect, submissions.organizationId)
            )
          )
        recordDbRowsReturned(row === undefined ? 0 : 1)
        return answersStampOf(row)
      }),

  updateData:
    (db, dialect) =>
    ({ id, data }) =>
      wrap(() => {
        const submissions = formSubmissionsTable()
        return db
          .update(submissions)
          .set({ data: dialect.sql.bindJsonb(data), editedAt: new Date() })
          .where(eq(submissions.id, id))
          .then(() => undefined)
      }),

  linkRecord:
    (db) =>
    ({ id, linkedRecordId }) =>
      wrap(() => {
        const submissions = formSubmissionsTable()
        return db
          .update(submissions)
          .set({ linkedRecordId })
          .where(eq(submissions.id, id))
          .then(() => undefined)
      }),
}
