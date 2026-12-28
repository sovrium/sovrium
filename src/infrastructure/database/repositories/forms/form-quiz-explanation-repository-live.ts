/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sql, type SQL } from 'drizzle-orm'
import { FormSubmissionDatabaseError } from '@/application/ports/repositories/forms/form-submission-repository'
import { makeDbWrap } from '@/infrastructure/database/sql/db-effect'
import { executeRawTypedOn } from '@/infrastructure/database/sql/dialect-execute'
import { tenantRelation } from '@/infrastructure/database/table-queries/statement/tenant-relation'
import type { FormSubmissionRepository } from '@/application/ports/repositories/forms/form-submission-repository'
import type {
  MembersWithinBoundary,
  TenantDialect,
} from '@/infrastructure/database/table-queries/statement/tenant-relation'

/** Wrap a DB promise, adapting failures to FormSubmissionDatabaseError. */
const wrap = makeDbWrap((cause) => new FormSubmissionDatabaseError({ cause }))

/** Where a quiz's explanations are kept, and the graded questions they may explain. */
export interface KeptExplanationsQuery {
  readonly table: string
  readonly questionColumn: string
  readonly textColumn: string
  readonly keptColumn: string
  readonly questions: readonly string[]
}

/**
 * The one query reading a quiz's kept explanations: the live rows whose kept
 * column is ticked and whose question column names a graded question, one row
 * per question (the latest `updated_at`, then the highest id), and only the
 * question and its text. It returns at most as many rows as the quiz grades
 * questions, however many the table holds. Identifiers are validated names of
 * the config, written with `sql.identifier`; every value is bound.
 */
export const keptExplanationsSql = (dialect: TenantDialect, input: KeptExplanationsQuery): SQL => {
  const question = sql.identifier(input.questionColumn)
  const text = sql.identifier(input.textColumn)
  const kept = sql.identifier(input.keptColumn)
  const named = sql.join(
    input.questions.map((name) => sql`${name}`),
    sql`, `
  )
  return sql`SELECT question, text FROM (
      SELECT ${question} AS question, ${text} AS text,
        ROW_NUMBER() OVER (PARTITION BY ${question} ORDER BY updated_at DESC, id DESC) AS place
      FROM ${tenantRelation(dialect, input.table)}
      WHERE ${kept} = ${true} AND ${question} IN (${named}) AND deleted_at IS NULL
    ) ranked WHERE place = 1`
}

/** The query behind a quiz's explanations, on either engine. */
export const FormQuizExplanationQueries: Pick<
  MembersWithinBoundary<typeof FormSubmissionRepository>,
  'readKeptExplanations'
> = {
  readKeptExplanations: (db, dialect) => (input) =>
    wrap(async () => {
      if (input.questions.length === 0) return []
      const rows = await executeRawTypedOn<{ question: unknown; text: unknown }>(
        dialect.kind,
        db,
        keptExplanationsSql(dialect, input)
      )
      return rows.flatMap(({ question, text }) =>
        typeof question === 'string' && typeof text === 'string' ? [{ question, text }] : []
      )
    }),
}
