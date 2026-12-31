/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { ProcessEnv } from '@/application/ports/services/process-env'
import {
  boundCheckboxColumns,
  coerceCheckboxAnswers,
} from '@/application/use-cases/forms/coerce-checkbox-columns'
import {
  boundDatetimeZones,
  coerceDatetimeAnswers,
} from '@/application/use-cases/forms/coerce-datetime-columns'
import {
  formFilledChoiceRefusal,
  withheldChoiceRefusal,
  type FormFieldConstraintError,
} from '@/application/use-cases/forms/submit-form-constraint-errors'
import { validateFieldFormats } from '@/application/use-cases/forms/submit-form-format-validation'
import { isFilledByTheFormOnly } from '@/application/use-cases/forms/submit-form-hidden-defaults'
import { readOtherChoices } from '@/application/use-cases/forms/submit-form-other-answers'
import { evaluateAvailabilityWindow } from '@/domain/models/app/forms/form-availability-flow'
import {
  buildConditionValueMap,
  formTimeQuestions,
  fieldSubmitIdentifier,
  isAbsentValue,
  isFieldOpen,
  isFieldRequired,
  isFieldVisible,
} from '@/domain/models/app/forms/form-field-helpers'
import { findWithheldChoice } from '@/domain/models/app/forms/form-option-subset-service'
import {
  recomputeCalculations,
  refuseAnswerShapes,
  storedAnswers,
  withRichTextAnswersRead,
} from './submit-form-answer-checks'
import { FormClosedError, FormFieldRequiredError, FormNotYetOpenError } from './submit-form-errors'
import {
  answersWithDefaults,
  hiddenGroupFieldSet,
  stripHiddenFields,
  stripHiddenGroupFields,
  stripSkippedStepFields,
} from './submit-form-field-shaping'
import { foldedAnswers } from './submit-form-kept-pins'
import {
  columnSentenceForReader,
  engineSentenceForReader,
  fieldRequiredMessageForReader,
  requiredMessageForReader,
} from './submit-form-messages'
import { checkRepeatRows } from './submit-form-repeat-rows'
import type { HiddenDefaultOverlay } from './submit-form-field-shaping'
import type { SubmissionReader } from './submit-form-messages'
import type { FormSubmitterMeta } from '@/application/use-cases/automations/trigger-form-submission'
import type { AttachmentWriter } from '@/application/use-cases/buckets/validate-attachment-references'
import type { FormFieldFormatError } from '@/application/use-cases/forms/submit-form-format-validation'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'

/**
 * The submission body as the form accepts it: required fields checked, the
 * availability window enforced, linked records coerced, and the submitter
 * recorded beside the values.
 */

/**
 * Form-level required-field validation. Walks `form.fields[]` and rejects
 * the submission when any field flagged `required: true` (or activated by
 * `requiredWhen`) is missing, empty-string, an empty array, or `null`.
 *
 * Hidden-by-condition fields are excluded from the check:
 * a `required: true` field that is hidden by `visibleWhen` does not block
 * submission because the submitter can't fill it in.
 *
 * A required checkbox is a consent: it must be TICKED, so an unticked answer
 * (already coerced to `false`, see `coerce-checkbox-columns.ts`) is missing.
 *
 * Runs BEFORE the bound-table write so attachment-required forms surface
 * a single 400 instead of a confusing column-level error chain.
 *
 * The reason names the field by its label in the submission's language, with
 * the answers it recalls put in place from this same submission.
 */
const checkFormRequiredFields = (
  reader: SubmissionReader,
  form: Readonly<Form>,
  body: Readonly<Record<string, unknown>>,
  skipped: {
    readonly hiddenGroupFields: ReadonlySet<string>
    readonly checkboxColumns: ReadonlySet<string>
    /** The form's time questions (`timeQuestionsOfForm`). */
    readonly clocks: ReadonlyArray<string>
  }
): Effect.Effect<void, FormFieldRequiredError, never> => {
  const { hiddenGroupFields, checkboxColumns, clocks } = skipped
  const values = buildConditionValueMap(form, body, clocks)
  const offending = form.fields.find((field) => {
    const identifier = fieldSubmitIdentifier(field)
    // A repeating group's count is its own check (`checkRepeatRows`).
    if (identifier === undefined || field.kind === 'repeat') return false
    // A required field inside a hidden fieldGroup is skipped.
    if (hiddenGroupFields.has(identifier)) return false
    if (!isFieldVisible(field, values) || !isFieldOpen(field, values)) return false
    if (!isFieldRequired(field, values)) return false
    if (!(identifier in body)) return true
    if (checkboxColumns.has(identifier)) return body[identifier] !== true
    return isAbsentValue(body[identifier])
  })
  if (offending === undefined) return Effect.void
  const fieldName = fieldSubmitIdentifier(offending) ?? 'field'
  return Effect.fail(
    new FormFieldRequiredError({
      fieldName,
      message: requiredMessageForReader(reader, form, fieldName, body),
      fieldMessage: fieldRequiredMessageForReader(reader, form, fieldName),
    })
  )
}

/** Each repeating group's count and rows, as every answer is judged; then the required fields. */
const checkCountsAndRequired = (
  reader: SubmissionReader,
  form: Readonly<Form>,
  body: Readonly<Record<string, unknown>>,
  skipped: Parameters<typeof checkFormRequiredFields>[3]
) =>
  Effect.andThen(
    checkRepeatRows(reader, form, body),
    checkFormRequiredFields(reader, form, body, skipped)
  )

export interface SubmitFormConfig {
  readonly app: Readonly<App>
  readonly formName: string
  /**
   * The form as offered to this submitter (`formName` narrowed to the fields
   * she may read or write): the required check and every later step run over
   * it alone. The form as declared when absent.
   */
  readonly form?: Readonly<Form>
  readonly body: Readonly<Record<string, unknown>>
  /** Who sends it, as the files her answers name are judged for her. */
  readonly sender: AttachmentWriter
  /**
   * SHA-256(salt + raw IP) computed at the route boundary, over a salt derived
   * from the install's root secret and stable across restarts.
   * The application + persistence layers NEVER see the raw IP: S5 GDPR
   * erasure requires hash-on-write. The hash also keys the
   * in-process rate-limiter's per-IP bucket.
   */
  readonly submitterIpHash?: string
  /**
   * SHA-256(salt + rate-limit key): the same digest over the address as every
   * per-address limit counts it — an IPv6 client by its /64. Keys the
   * in-process rate-limiter's per-address bucket; never stored. Falls back to
   * `submitterIpHash` when absent.
   */
  readonly rateLimitKeyHash?: string
  readonly userAgent?: string
  /**
   * Query-string parameters captured at the route boundary. Used to resolve
   * `$query.{name}` references in form-field `defaultValue` declarations
   * (e.g. `defaultValue: '$query.utm_source'` captures the UTM tag at
   * submission time).
   */
  readonly query?: Readonly<Record<string, string>>
  /**
   * Authenticated submitter id, captured by the route from the resolved
   * session. Stored on the ledger row's `submitter_user_id` column
   *. Absent for anonymous submissions.
   */
  readonly submitterUserId?: string
  /**
   * The signed-in submitter as the form's choices see them (`id`, `email`,
   * `role`), so a `$currentUser` option filter selects at submission exactly
   * the rows it offered on the page. Absent for anyone else.
   */
  readonly visitor?: Readonly<Record<string, unknown>>
  /** Digest of the edit-link token this submission is given (`editAfterSubmit`). */
  readonly editTokenHash?: string
  /** Digest of the resume-link token it was sent from; the draft is consumed. */
  readonly resumeTokenHash?: string
  /** Digest of the quiz result-page token minted for this submission (`quiz.release`). */
  readonly resultTokenHash?: string
  /** Digest of the private link token a booking is given (an appointment question). */
  readonly bookingTokenHash?: string
  /** The language a translatable answer is filed under; `?lang=` on the submission when absent. */
  readonly writeLanguage?: string
  /**
   * The submitter's browser sent a privacy signal (`DNT: 1`, `Sec-GPC: 1`) the
   * app honours, judged at the route, the only layer that sees the headers.
   * The submission is saved either way; only its analytics event is skipped.
   */
  readonly declinesTracking?: boolean
}

/**
 * Assemble the submitter context that form-triggered automations read at
 * `{{trigger.data.meta.<member>}}`. Absent members collapse to the empty
 * string so a template reference never renders an unresolved literal.
 *
 * `submitterIpHash` is passed through as the digest the route boundary
 * computed — the raw address is not available at this layer, and must not be
 * (see `SubmitFormConfig.submitterIpHash`): `trigger.data` is forwarded
 * verbatim by the email / http / code actions and retained in run history.
 */
export const buildSubmitterMeta = (config: Readonly<SubmitFormConfig>): FormSubmitterMeta => ({
  submittedAt: new Date().toISOString(),
  submitterUserId: config.submitterUserId ?? '',
  submitterUserAgent: config.userAgent ?? '',
  submitterIpHash: config.submitterIpHash ?? '',
})

/**
 * Coerce the freshly-created table record's `id` (which the create
 * program returns as either a number or a string) into a string suitable
 * for storing in the ledger's `linked_record_id` text column.
 */
export const coerceLinkedRecordId = (
  linkedRecord: { readonly id: unknown } | undefined
): string | undefined => {
  if (!linkedRecord) return undefined
  const { id } = linkedRecord
  if (typeof id === 'number') return String(id)
  if (typeof id === 'string') return id
  return undefined
}

/**
 * Submit-form orchestration program.
 *
 * Flow:
 *   1. Resolve the form from `app.forms[]` (404 when missing).
 *   2. Apply `submitTo.mapping` and field-declaration filter to the body.
 *   3. When `submitTo.table` is configured, write the row via the
 *      table-create program (validation + permissions + persistence).
 *   4. Unless `submitTo.storeSubmission: false`, write the ledger row in
 *      `system.form_submissions` so the submission appears in the admin
 *      Responses view.
 *   5. Return `{ submissionId, linkedRecordId }` to the API layer.
 *
 * When `storeSubmission` is disabled and the form has no table, the
 * submission is still treated as accepted but `submissionId` is empty
 * — the caller decides how to communicate that to the client.
 */
/**
 * Build the `linkedRecord` envelope shape consumed by the form trigger.
 * Returns null when no `submitTo.table` is configured (so action templates
 * can null-check against `{{trigger.data.linkedRecord}}`).
 */
export const buildLinkedRecord = (
  form: Readonly<Form>,
  linkedRecordPresent: boolean,
  linkedRecordId: string | undefined
): { readonly table: string; readonly id: string } | null => {
  if (!linkedRecordPresent || form.submitTo.table === undefined) {
    return null
  }
  return { table: form.submitTo.table, id: linkedRecordId ?? '' }
}

/**
 * Enforce the opensAt / closesAt window. Fails with
 * the matching availability error when the form is outside its window;
 * succeeds (void) when the form is open or has no window configured. Runs
 * BEFORE any write so a rejected submission leaves the ledger untouched.
 */
export const checkAvailabilityWindow = (
  form: Readonly<Form>,
  reader: SubmissionReader
): Effect.Effect<void, FormNotYetOpenError | FormClosedError, never> =>
  Effect.suspend((): Effect.Effect<void, FormNotYetOpenError | FormClosedError> => {
    const windowState = evaluateAvailabilityWindow(form.availability, Date.now())
    if (windowState.kind === 'not-yet-open') {
      const message = engineSentenceForReader(reader, 'form.notYetOpen', {})
      return Effect.fail(new FormNotYetOpenError({ opensAt: windowState.opensAt, message }))
    }
    if (windowState.kind === 'closed') {
      return Effect.fail(new FormClosedError({ closedAt: windowState.closedAt }))
    }
    return Effect.void
  }).pipe(Effect.withSpan('forms.check-availability-window', { attributes: { form: form.name } }))

/**
 * A value a field's `options` withhold is refused as one the column does not
 * hold, unless the form filled it itself, which is refused naming the value.
 * Both name the field by its label in the served language.
 */
const withheldRefusal = (
  reader: { readonly app: Readonly<App>; readonly lang: string | undefined },
  form: Readonly<Form>,
  withheld: { readonly column: string; readonly value: string }
): Readonly<FormFieldConstraintError> => {
  const nameRefusal = (
    key: string,
    column: string,
    values: Readonly<Record<string, string>> = {}
  ): string => columnSentenceForReader(reader, form, { key, column, values })
  return isFilledByTheFormOnly(reader.app, form, withheld.column)
    ? formFilledChoiceRefusal(withheld.column, withheld.value, nameRefusal)
    : withheldChoiceRefusal(withheld.column, nameRefusal)
}

/**
 * Run the body-processing pipeline: overlay defaults, drop hidden /
 * step-skipped / hidden-group field values, enforce form-level required
 * fields, then apply the `submitTo.mapping` rename. Returns the column-keyed
 * `mapped` payload ready for the bound-table write and ledger.
 *
 * Extracted from `submitFormProgram` so that orchestrator stays under the
 * per-function complexity / line caps. The ordering of the filters is
 * load-bearing — see the inline comments.
 */
export const processSubmissionBody = (
  app: Readonly<App>,
  form: Readonly<Form>,
  body: Readonly<Record<string, unknown>>,
  shaping: {
    /** The submission's own query string, for `$query` defaults. */
    readonly query: Readonly<Record<string, string>>
    /** The language refusals are worded in; the query string's `lang` when absent. */
    readonly lang?: string | undefined
    /** How a hidden field's default meets a submitted value; `always` when absent. */
    readonly hiddenOverlay?: HiddenDefaultOverlay
    /** The starting values the server offered this respondent (see `SubmissionReader`). */
    readonly starting?: Readonly<Record<string, unknown>>
  }
): Effect.Effect<
  Record<string, unknown>,
  FormFieldRequiredError | FormFieldFormatError | FormFieldConstraintError,
  never
> =>
  Effect.gen(function* () {
    // Overlay defaults (literals + `$query.X` / `$now`) BEFORE the
    // declared-fields filter so hidden-only identifiers survive. Mapping is
    // applied last so form-field name → table-column rename still works.
    const lang = shaping.lang ?? shaping.query['lang']
    const reader = { app, lang, starting: shaping.starting ?? {} }
    // Every condition on this form reads its time questions as a time of day.
    const clocks = formTimeQuestions(form, app.tables)
    // A repeating group's rows posted one key each are read as one list.
    const defaulted = withRichTextAnswersRead(
      app,
      form,
      answersWithDefaults(app, form, body, { ...shaping, clocks, env: yield* ProcessEnv })
    )
    // An Other choice's typed text is its question's answer from here on.
    const withDefaults = yield* readOtherChoices(reader, form, defaulted)
    // A shaped question's answer posted as text (a scale's number) is read as
    // what it holds — after the defaults, so a `$query` default is read too.
    const shaped = foldedAnswers(app, form, withDefaults, reader.starting)
    // Every bound checkbox holds `true` or `false` from here on — a box the
    // browser left out of the post is unticked, never an empty value.
    const checkboxColumns = boundCheckboxColumns(app, form)
    const checked = coerceCheckboxAnswers(shaped, checkboxColumns)
    // A date-and-time control posts a wall-clock reading; it is stored as the
    // instant it names in its column's zone, the zone the page drew it in.
    const answered = coerceDatetimeAnswers(
      checked,
      boundDatetimeZones(app, form, yield* ProcessEnv)
    )
    // Drop values for fields hidden by `visibleWhen`.
    const fieldVisibilityFiltered = stripHiddenFields(form, answered, clocks)
    // Drop values for steps skipped by `visibleWhen`.
    const stepFiltered = stripSkippedStepFields(form, fieldVisibilityFiltered, clocks)
    // Drop values for hidden single-page fieldGroups.
    const hiddenGroupFields = hiddenGroupFieldSet(form, stepFiltered, clocks)
    const visibilityFiltered = stripHiddenGroupFields(stepFiltered, hiddenGroupFields)
    // Groups' rows, then required fields, before any write so a missing field surfaces a focused 400.
    yield* checkCountsAndRequired(reader, form, visibilityFiltered, {
      hiddenGroupFields,
      checkboxColumns,
      clocks,
    })
    // Times, durations and ranges (all refused at once), masks, then shaped answers.
    yield* refuseAnswerShapes(reader, form, visibilityFiltered)
    // A value a field's `options` withhold is refused as one the column does
    // not hold — unless the form filled it itself, which is refused by name.
    const withheld = findWithheldChoice(form.fields, visibilityFiltered, clocks)
    if (withheld !== undefined) return yield* withheldRefusal(reader, form, withheld)
    // Server-side format validation (email, etc.) before any DB write so garbage never lands in the bound table.
    yield* validateFieldFormats(app, form, visibilityFiltered, lang)
    const calculated = yield* recomputeCalculations(reader, form, visibilityFiltered)
    return storedAnswers(app, form, visibilityFiltered, calculated)
  }).pipe(Effect.withSpan('forms.process-submission-body', { attributes: { form: form.name } }))
