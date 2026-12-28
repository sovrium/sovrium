/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { FormSubmissionRepository } from '@/application/ports/repositories/forms/form-submission-repository'
import { RecordWriteUnit } from '@/application/ports/repositories/tables/record-write-unit'
import { noteWriteKeptOnCommit } from '@/application/ports/services/files-stored-for-write'
import {
  buildSyntheticSession,
  buildSystemSession,
} from '@/application/use-cases/automations/build-guest-session'
import { coerceScalarsForArrayColumns } from '@/application/use-cases/forms/coerce-array-columns'
import { coerceEmptySelectToNull } from '@/application/use-cases/forms/coerce-empty-select'
import { reserveLedgerSlot, writeLedgerRow } from '@/application/use-cases/forms/submit-form-ledger'
import { withBoundSignatureColumns } from '@/application/use-cases/signatures/form-signature-columns'
import { storedRowOf } from '@/application/use-cases/tables/record-stored-row'
import { createRecordWithSideEffects } from '@/application/use-cases/tables/record-write-roads'
import { SYSTEM_USER_ID } from '@/domain/models/app/auth/guest-session'
import { takesOneAnswerPerAccount } from '@/domain/models/app/forms/form-one-response-service'
import { hasOptionLimits } from '@/domain/models/app/forms/form-option-limit-service'
import { buildCreateAuthorshipOverrides } from '@/domain/models/app/tables/authorship-fields'
import { inWriteLanguage } from '@/domain/models/app/tables/translatable-write-service'
import { coerceLinkedRecordId } from './submit-form-body'
import { claimSeat, keepBookingLink, type SettledBooking } from './submit-form-booking'
import { filterTableBoundFields } from './submit-form-field-shaping'
import { writeRepeatRows } from './submit-form-repeat-write'
import type { JudgedAnswers } from '@/application/ports/repositories/forms/judged-answers'
import type { AttachmentWriter } from '@/application/use-cases/buckets/validate-attachment-references'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'
import type { SubmissionSurface } from '@/domain/models/app/forms/submission-ledger-service'

/**
 * Where an accepted submission is written: the bound table's record — through
 * the records API's one create path, so it fires the table's record-create
 * automations and create webhooks exactly as a records-API create does, once
 * the submission's one transaction committed — and the submission ledger.
 */

/** Outcome of {@link persistSubmission}: the IDs needed by the trigger + result. */
interface PersistOutcome {
  readonly submissionId: string | undefined
  readonly linkedRecordPresent: boolean
  readonly linkedRecordId: string | undefined
  /**
   * The bound-table row AS STORED — server stamps (`created-by`, `created-at`)
   * and column defaults included — which its record automations receive.
   */
  readonly linkedRecordFields?: Readonly<Record<string, unknown>>
}

/**
 * Write the bound-table row for a submission (when `submitTo.table` is set).
 *
 * Y-5 follow-up: native HTML `<select>` widgets always submit a scalar even
 * for `multi-select` columns (PostgreSQL `text[]`); the scalar values for
 * array-typed columns are coerced into single-element arrays so the SQL insert
 * receives the shape `buildInsertClauses` expects.
 *
 * Authorship: an authenticated submission is authored by the REAL submitter —
 * it writes with the submitter's session AND stamps every `created-by`-typed
 * column (the literal `created_by` AND any custom-named one, e.g. `author`) by
 * name (the infra injection only fills the literal columns).
 *
 * An anonymous submission has no submitter to name, so it is authored by the
 * system actor: it writes with the system session and stamps every
 * `created-by` column (literal or custom-named) with `SYSTEM_USER_ID` — the
 * same value an automation-authored create writes. Authorship columns carry no
 * foreign key to the user table, so the sentinel is valid there; the
 * activity-log row's user foreign key still resolves it to NULL
 * (`resolveActorUserId`).
 */
const writeBoundTableRecord = (input: {
  readonly app: Readonly<App>
  readonly form: Readonly<Form>
  readonly mapped: JudgedAnswers
  readonly submitterUserId: string | undefined
  readonly sender: AttachmentWriter
  /** The language the visitor answered in: a translatable field's answer is filed under it. */
  readonly language: string | undefined
  readonly userAgent: string | undefined
  /** Columns the server writes itself (a quiz's score), over anything the browser sent. */
  readonly gradedColumns?: Readonly<Record<string, unknown>> | undefined
}) =>
  Effect.gen(function* () {
    const { app, form, mapped, submitterUserId } = input
    if (form.submitTo.table === undefined) return undefined
    const tableName = form.submitTo.table
    const bound = filterTableBoundFields(mapped, form, app.tables)
    // The form writes with its own authority (no caller role judges the echo),
    // as its submitter or, for a signed-out visitor, as the system — which is
    // also who its record automations run for.
    const session =
      submitterUserId !== undefined ? buildSyntheticSession(submitterUserId) : buildSystemSession()
    // A signature field bound to a column signs the row as it is created, its evidence
    // recorded in the row's own transaction.
    const signing = { form, tableName, answers: mapped, submitterUserId }
    return yield* withBoundSignatureColumns({ ...signing, userAgent: input.userAgent }, (signed) =>
      createRecordWithSideEffects({
        // `app` resolves the bound table's many-to-many fields, split out of the
        // base insert and written as junction rows against the resolved id —
        // otherwise a form filing an m2m field fails with `column ... does not
        // exist`, on plain AND view-backed tables.
        app,
        session,
        tableName,
        // As before the form took this road: no SQLite AI baseline merge here.
        isSqlite: false,
        // Its links were judged by the form before anything was written, with
        // the form's authority and the submitter's facts: never as an administrator.
        linkReader: { session, role: '', judgedByForm: true },
        // Whoever sends the form names its files, whatever the row is written as.
        filesNamedBy: { asks: 'writer', writer: input.sender },
        // A record automation reads the answers no column stores, beneath the
        // row as stored — the stamps and the defaults included.
        triggerValues: mapped,
        fields: {
          // Order matters: `''` becomes `null` FIRST, so the array coercion
          // below sees an absent value and passes it through rather than
          // wrapping it into `['']` — which the option CHECK constraint would
          // reject just as surely as the bare `''`.
          ...inWriteLanguage(
            app,
            tableName,
            coerceScalarsForArrayColumns(
              coerceEmptySelectToNull(bound, app, tableName),
              app,
              tableName
            ),
            input.language
          ),
          ...buildCreateAuthorshipOverrides(
            app.tables,
            tableName,
            submitterUserId ?? SYSTEM_USER_ID
          ),
          ...input.gradedColumns,
          ...signed,
        },
      })
    )
  })

/**
 * Whether the ledger row is reserved, atomically, before the record is
 * written: under a cap, one answer per account, or an option that runs out
 * (on every surface), so the counted rows never exceed what is allowed.
 */
const reservesLedgerSlot = (form: Readonly<Form>): boolean =>
  form.availability?.maxSubmissions !== undefined ||
  takesOneAnswerPerAccount(form) ||
  hasOptionLimits(form)

/**
 * A row reserved before its record existed is told which record is its own,
 * so the edit link reaches the record.
 */
const linkReservedRow = (reservedId: string | undefined, linkedRecordId: string | undefined) =>
  reservedId === undefined || linkedRecordId === undefined
    ? Effect.void
    : Effect.flatMap(FormSubmissionRepository, (repo) =>
        repo.linkRecord({ id: reservedId, linkedRecordId })
      )

/** What one submission writes, and who answers it. */
interface SubmissionWrite {
  readonly app: Readonly<App>
  readonly form: Readonly<Form>
  readonly surface: SubmissionSurface
  /** Its answers, once every file they name was judged for {@link sender}. */
  readonly mapped: JudgedAnswers
  readonly sender: AttachmentWriter
  readonly submitterIpHash: string | undefined
  readonly userAgent: string | undefined
  readonly submitterUserId: string | undefined
  /** The language the visitor answered in, `?lang=` on the submission. */
  readonly language: string | undefined
  /** Columns the server writes itself on the bound row: a quiz's grade. */
  readonly gradedColumns?: Readonly<Record<string, unknown>> | undefined
  /** What the ledger keeps beside the answers: a quiz's `$score`, `$maxScore`, `$outcome`. */
  readonly ledgerExtras?: Readonly<Record<string, unknown>> | undefined
  /** The form's classification label at acceptance, kept on the ledger row. */
  readonly classification?: string | undefined
  /** The slot an appointment question books: the row takes the lowest free seat. */
  readonly booking?: SettledBooking | undefined
  /** The booking's first private link: its token's digest, and the language booked in. */
  readonly bookingLink?: {
    readonly digest?: string | undefined
    readonly language?: string | undefined
  }
}

/**
 * The writes of one submission, in order: the ledger row reserved (a cap, one
 * answer per account, an option that runs out), the form's record, the
 * reserved row told which record is its own, every row of every group linked
 * to that record, then the ledger row when none was reserved. Run inside one
 * transaction by {@link persistSubmission}.
 */
const writeSubmission = (input: SubmissionWrite) =>
  Effect.gen(function* () {
    const { app, form, mapped, submitterIpHash, userAgent, submitterUserId, sender } = input
    // The reserved row keeps a quiz's grade beside the answers, as a written one does.
    const { classification, ledgerExtras } = input
    const reservedId = reservesLedgerSlot(form)
      ? yield* reserveLedgerSlot({
          ...{ form, mapped, submitterIpHash, userAgent, submitterUserId, classification },
          ...{ tables: app.tables, ledgerExtras },
          maxSubmissions: form.availability?.maxSubmissions,
        })
      : undefined
    const { language, gradedColumns } = input
    const write = (booked: Readonly<Record<string, unknown>>) =>
      writeBoundTableRecord({
        ...{ app, form, mapped, submitterUserId, sender, userAgent, language },
        gradedColumns: { ...gradedColumns, ...booked },
      })
    const linkedRecord = yield* input.booking === undefined
      ? write({})
      : claimSeat(input.booking, write)
    const linkedRecordId = coerceLinkedRecordId(linkedRecord)
    yield* keepBookingLink(form, input.booking, {
      ...{ digest: input.bookingLink?.digest, recordId: linkedRecordId },
      language: input.bookingLink?.language,
    })
    yield* linkReservedRow(reservedId, linkedRecordId)
    const parentId = linkedRecordId
    yield* writeRepeatRows({ app, form, mapped, parentId, submitterUserId, sender })
    const submissionId =
      reservedId ??
      (yield* writeLedgerRow({
        ...{ form, tables: app.tables, surface: input.surface, mapped, linkedRecordId },
        ledgerExtras,
        ...{ submitterIpHash, userAgent, submitterUserId, classification },
      }))
    // Its files are the submission's own once it is committed, whatever follows.
    yield* noteWriteKeptOnCommit
    return {
      submissionId,
      linkedRecordPresent: linkedRecord !== undefined,
      linkedRecordId,
      ...(linkedRecord !== undefined && { linkedRecordFields: storedRowOf(linkedRecord) }),
    } satisfies PersistOutcome
  })

/**
 * Persist a processed submission in ONE transaction: the ledger row (reserved
 * or not), the form's record and every row of every repeating group are stored
 * together or not at all. Any refusal (a rule, a column check, a relationship
 * to a missing row, a database constraint, a cap reached, an option sold out)
 * stores nothing and takes no place of a cap or of a limited option. The
 * table's record automations, webhook deliveries and change announcements of
 * every row start only once it committed, in the order the rows were written.
 */
export const persistSubmission = (input: SubmissionWrite) =>
  Effect.flatMap(RecordWriteUnit, (unit) =>
    unit.inOneTransaction(input.submitterUserId, writeSubmission(input))
  ).pipe(Effect.withSpan('forms.persist-submission', { attributes: { form: input.form.name } }))
