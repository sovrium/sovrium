/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { and, desc, eq, inArray, isNull } from 'drizzle-orm'
import { FormSubmissionDatabaseError } from '@/application/ports/repositories/forms/form-submission-repository'
import { formSubmissionsTable } from '@/infrastructure/database/drizzle/dialect-schema'
import { makeDbWrap } from '@/infrastructure/database/sql/db-effect'
import type {
  EarlierSubmissionRow,
  FormSubmissionRepository,
} from '@/application/ports/repositories/forms/form-submission-repository'
import type { MembersOverDatabase } from '@/infrastructure/database/drizzle/layer'

const wrap = makeDbWrap((cause: unknown) => new FormSubmissionDatabaseError({ cause }))

/** A ledger id as both engines store it: a UUID. Anything else names no row. */
const LEDGER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** A selected row as the port answers it. */
const earlierRowOf = (row: {
  readonly id: string
  readonly data: unknown
  readonly submittedAt: Date
}): EarlierSubmissionRow => ({
  id: row.id,
  data: (row.data ?? {}) as Readonly<Record<string, unknown>>,
  submittedAt: row.submittedAt,
})

/**
 * A respondent's own earlier submissions of a form (`prefetch.earlierSubmission`):
 * her newest counted rows, bounded by the caller's `limit`, and one of them by
 * its id, found only when she submitted it. Built over the `Database` service
 * like the repository's own members, and spread into them.
 */
export const FormSubmissionEarlierQueries: Pick<
  MembersOverDatabase<typeof FormSubmissionRepository>,
  'listSubmitterSubmissions' | 'findSubmitterSubmission'
> = {
  listSubmitterSubmissions:
    (db) =>
    ({ formName, submitterUserId, statuses, limit }) =>
      wrap(async () => {
        const submissions = formSubmissionsTable()
        const rows = await db
          .select({
            id: submissions.id,
            data: submissions.data,
            submittedAt: submissions.submittedAt,
          })
          .from(submissions)
          .where(
            and(
              eq(submissions.formName, formName),
              eq(submissions.submitterUserId, submitterUserId),
              inArray(submissions.status, [...statuses]),
              isNull(submissions.deletedAt)
            )
          )
          .orderBy(desc(submissions.submittedAt))
          .limit(limit)
        return rows.map(earlierRowOf)
      }),

  findSubmitterSubmission:
    (db) =>
    ({ formName, submitterUserId, statuses, id }) =>
      wrap(async () => {
        if (!LEDGER_ID.test(id)) return undefined
        const submissions = formSubmissionsTable()
        const [row] = await db
          .select({
            id: submissions.id,
            data: submissions.data,
            submittedAt: submissions.submittedAt,
          })
          .from(submissions)
          .where(
            and(
              eq(submissions.id, id),
              eq(submissions.formName, formName),
              eq(submissions.submitterUserId, submitterUserId),
              inArray(submissions.status, [...statuses]),
              isNull(submissions.deletedAt)
            )
          )
          .limit(1)
        return row === undefined ? undefined : earlierRowOf(row)
      }),
}
