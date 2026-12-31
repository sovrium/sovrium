/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The rows of a repeating group written as records of its child table, each
 * linked through `link` to the record the submission created, authored by the
 * submitter (the system for a signed-out visitor) so her data export and
 * erasure reach them.
 *
 * A group's rows go through the records' one batch create, inside the
 * submission's one transaction: each row's record automations and webhooks
 * start as any created record's, once that transaction committed. A refused
 * group, by a rule or by the database, rolls the whole submission back.
 */

import { Effect } from 'effect'
import {
  buildSyntheticSession,
  buildSystemSession,
} from '@/application/use-cases/automations/build-guest-session'
import { batchCreateWithSideEffects } from '@/application/use-cases/tables/record-batch-orchestration'
import { SYSTEM_USER_ID } from '@/domain/models/app/auth/guest-session'
import { repeatGroupsOf, rowsOf } from '@/domain/models/app/forms/form-repeat-service'
import { buildCreateAuthorshipOverrides } from '@/domain/models/app/tables/authorship-fields'
import { coerceScalarsForArrayColumns } from './coerce-array-columns'
import { coerceEmptySelectToNull } from './coerce-empty-select'
import type { AttachmentWriter } from '@/application/use-cases/buckets/validate-attachment-references'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'

/** The parent record's id as its child's relationship column stores it. */
const linkValueOf = (parentId: string): string | number =>
  /^\d+$/.test(parentId) ? Number(parentId) : parentId

/** Every group's rows written, one batch per group, in declaration order. */
const writeGroupRows = (input: {
  readonly app: Readonly<App>
  readonly form: Readonly<Form>
  readonly mapped: Readonly<Record<string, unknown>>
  readonly parentId: string
  readonly submitterUserId: string | undefined
  readonly sender: AttachmentWriter
}) =>
  Effect.forEach(
    repeatGroupsOf(input.form),
    (group) => {
      const rows = rowsOf(input.mapped[group.name])
      if (rows.length === 0) return Effect.void
      const { app, submitterUserId } = input
      const session =
        submitterUserId !== undefined
          ? buildSyntheticSession(submitterUserId)
          : buildSystemSession()
      const authorship = buildCreateAuthorshipOverrides(
        app.tables,
        group.table,
        submitterUserId ?? SYSTEM_USER_ID
      )
      return batchCreateWithSideEffects({
        session,
        app: app as App,
        tableName: group.table,
        // Each row's links were judged by the form before the transaction began.
        linkReader: { session, role: '', judgedByForm: true },
        // Whoever sends the form names the files of its rows.
        filesNamedBy: { asks: 'writer', writer: input.sender },
        returnRecords: false,
        rows: rows.map((row) => ({
          ...coerceScalarsForArrayColumns(
            coerceEmptySelectToNull(row, app, group.table),
            app,
            group.table
          ),
          [group.link]: linkValueOf(input.parentId),
          ...authorship,
        })),
      })
    },
    { discard: true }
  ).pipe(Effect.withSpan('forms.write-repeat-rows', { attributes: { form: input.form.name } }))

/**
 * Every group's rows written against the record the submission created, in
 * the submission's own transaction (`persistSubmission`): a refused row rolls
 * back the whole submission. Nothing to write without a record or a group.
 */
export const writeRepeatRows = (input: {
  readonly app: Readonly<App>
  readonly form: Readonly<Form>
  readonly mapped: Readonly<Record<string, unknown>>
  readonly parentId: string | undefined
  readonly submitterUserId: string | undefined
  readonly sender: AttachmentWriter
}) => {
  const { parentId } = input
  if (parentId === undefined || repeatGroupsOf(input.form).length === 0) return Effect.void
  return writeGroupRows({ ...input, parentId })
}
