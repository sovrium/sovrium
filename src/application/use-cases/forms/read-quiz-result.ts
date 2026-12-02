/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { FormSubmissionRepository } from '@/application/ports/repositories/forms/form-submission-repository'
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import { buildSystemSession } from '@/application/use-cases/automations/build-guest-session'
import type { Form } from '@/domain/models/app/forms'

/**
 * A quiz respondent's own result (`quiz.release`): her accepted answers, as
 * the ledger keeps them, and her row of the form's table as it holds them
 * now, a reviewer's score, points, note and release included. Reached only by
 * the digest of her result-page token; `undefined` for a token that names no
 * live, accepted submission of this form (a wrong token, another form's, an
 * erased submission). Reads only her row: never another submission.
 */
export const readQuizResultProgram = (input: {
  readonly form: Readonly<Form>
  readonly resultTokenHash: string
}) =>
  Effect.gen(function* () {
    const { form, resultTokenHash } = input
    const repo = yield* FormSubmissionRepository
    const row = yield* repo.findByResultToken({ formName: form.name, resultTokenHash })
    if (row === undefined) return undefined
    const tableName = form.submitTo.table
    if (tableName === undefined || row.linkedRecordId === null) {
      return { answers: row.data, record: {} }
    }
    const tables = yield* TableRepository
    // The form's own authority reads her row, as it wrote it; the columns the
    // page shows were checked readable by everyone the form admits at load.
    const record = yield* tables.getRecord(buildSystemSession(), tableName, row.linkedRecordId)
    return record === null ? undefined : { answers: row.data, record }
  }).pipe(Effect.withSpan('forms.read-quiz-result', { attributes: { form: input.form.name } }))
