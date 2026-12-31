/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { and, eq, isNull } from 'drizzle-orm'
import { FormSubmissionDatabaseError } from '@/application/ports/repositories/forms/form-submission-repository'
import { formSubmissionsTable } from '@/infrastructure/database/drizzle/dialect-schema'
import { makeDbWrap } from '@/infrastructure/database/sql/db-effect'
import { ownedByLink } from '@/infrastructure/database/table-queries/statement/owned-rows'
import type { FormSubmissionRepository } from '@/application/ports/repositories/forms/form-submission-repository'
import type { MembersWithinBoundary } from '@/infrastructure/database/table-queries/statement/tenant-relation'

/** Wrap a DB promise, adapting failures to FormSubmissionDatabaseError. */
const wrap = makeDbWrap((cause) => new FormSubmissionDatabaseError({ cause }))

/** A stored `data` value as an object (JSONB parsed on PostgreSQL, JSON text on SQLite). */
const readStoredData = (value: unknown): Record<string, unknown> => {
  const parsed = typeof value === 'string' ? (JSON.parse(value) as unknown) : value
  return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
    ? (parsed as Record<string, unknown>)
    : {}
}

/**
 * The ledger queries behind a quiz respondent's private result page
 * (`quiz.release`): the digest of its token kept on her row, and her row
 * reached by that digest. Only accepted, live rows of the form are reached.
 */
export const FormSubmissionResultTokenQueries: Pick<
  MembersWithinBoundary<typeof FormSubmissionRepository>,
  'setResultTokenHash' | 'findByResultToken'
> = {
  setResultTokenHash:
    (db) =>
    ({ id, resultTokenHash }) =>
      wrap(() => {
        const submissions = formSubmissionsTable()
        return db
          .update(submissions)
          .set({ resultTokenHash })
          .where(eq(submissions.id, id))
          .then(() => undefined)
      }),

  findByResultToken:
    (db, dialect) =>
    ({ formName, resultTokenHash }) =>
      wrap(async () => {
        const submissions = formSubmissionsTable()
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
              eq(submissions.resultTokenHash, resultTokenHash),
              isNull(submissions.deletedAt),
              ownedByLink(dialect, submissions.organizationId)
            )
          )
          .limit(1)
        if (row === undefined || row.status === 'draft' || row.status === 'spam') return undefined
        return {
          id: row.id,
          status: row.status ?? '',
          data: readStoredData(row.data),
          submittedAt: new Date(row.submittedAt),
          linkedRecordId: row.linkedRecordId ?? null,
          submitterUserId: row.submitterUserId ?? null,
        }
      }),
}
