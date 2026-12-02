/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { and, desc, eq, isNull } from 'drizzle-orm'
import { FormSubmissionDatabaseError } from '@/application/ports/repositories/forms/form-submission-repository'
import { formSubmissionsTable } from '@/infrastructure/database/drizzle/dialect-schema'
import { buildTopLevelInsertValues } from '@/infrastructure/database/form-submission-reserve-queries'
import { makeDbWrap } from '@/infrastructure/database/sql/db-effect'
import { withPromiseTransaction } from '@/infrastructure/database/transaction'
import type { FormSubmissionRepository } from '@/application/ports/repositories/forms/form-submission-repository'
import type { MembersOverDatabase } from '@/infrastructure/database/drizzle/layer'

/** Adapt a database failure to FormSubmissionDatabaseError. */
const toError = (cause: unknown) => new FormSubmissionDatabaseError({ cause })

/** Wrap a DB promise, adapting failures to FormSubmissionDatabaseError. */
const wrap = makeDbWrap(toError)

/** A stored `data` value as an object (JSONB parsed on PostgreSQL, JSON text on SQLite). */
const readStoredData = (value: unknown): Record<string, unknown> => {
  const parsed = typeof value === 'string' ? (JSON.parse(value) as unknown) : value
  return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
    ? (parsed as Record<string, unknown>)
    : {}
}

/**
 * The autosaved drafts of a signed-in respondent (`saveAndResume.autosave`): a
 * ledger row in status `draft` that names its account in `submitter_user_id`
 * and carries no token, so nothing but that account's session reaches it. The
 * same column the account export reads and account erasure deletes by, so the
 * draft goes with the account.
 */
const autosavedDraftOf = (formName: string, submitterUserId: string) => {
  const submissions = formSubmissionsTable()
  return and(
    eq(submissions.formName, formName),
    eq(submissions.status, 'draft'),
    eq(submissions.submitterUserId, submitterUserId),
    isNull(submissions.accessTokenHash),
    isNull(submissions.deletedAt)
  )
}

export const FormSubmissionAutosaveQueries: Pick<
  MembersOverDatabase<typeof FormSubmissionRepository>,
  'findAutosavedDraft' | 'replaceAutosavedDraft' | 'deleteAutosavedDrafts'
> = {
  findAutosavedDraft:
    (db) =>
    ({ formName, submitterUserId }) =>
      wrap(async () => {
        const submissions = formSubmissionsTable()
        const [row] = await db
          .select({
            id: submissions.id,
            data: submissions.data,
            submittedAt: submissions.submittedAt,
          })
          .from(submissions)
          .where(autosavedDraftOf(formName, submitterUserId))
          .orderBy(desc(submissions.submittedAt))
          .limit(1)
        if (row === undefined) return undefined
        return {
          id: row.id,
          data: readStoredData(row.data),
          savedAt: new Date(row.submittedAt),
        }
      }),

  replaceAutosavedDraft:
    (db, dialect) =>
    ({ formName, formId, submitterUserId, data }) =>
      withPromiseTransaction(
        db,
        async (tx) => {
          await tx.delete(formSubmissionsTable()).where(autosavedDraftOf(formName, submitterUserId))
          await tx.insert(formSubmissionsTable()).values(
            buildTopLevelInsertValues(dialect, {
              formName,
              formId,
              status: 'draft',
              data,
              submitterUserId,
            })
          )
        },
        toError
      ),

  deleteAutosavedDrafts:
    (db) =>
    ({ formName, submitterUserId }) =>
      wrap(() =>
        db
          .delete(formSubmissionsTable())
          .where(autosavedDraftOf(formName, submitterUserId))
          .then(() => undefined)
      ),
}
