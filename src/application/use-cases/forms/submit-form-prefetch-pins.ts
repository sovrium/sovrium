/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A hidden question filled by `prefetch.record` accepts only the value fetched
 * for the person sending, read again now with her rights, as a hidden default
 * is pinned to what the server could have drawn: another value is refused,
 * naming the question by its label, before anything is written. A visible
 * prefetched question is an ordinary answer, checked like any typed one.
 *
 * On the edit link the same question keeps the value stored with the
 * submission: another value is refused with the same sentence, and an edit
 * that posts none keeps the stored one.
 */

import { Effect } from 'effect'
import {
  EARLIER_SUBMISSION_PARAM,
  readEarlierAnswers,
  readPrefetchedRecord,
} from './read-form-prefetch'
import { FormFieldConstraintError } from './submit-form-constraint-errors'
import { postsSuppliedDuration, vouchedDurationValues } from './submit-form-kept-pins'
import { columnSentenceForReader } from './submit-form-messages'
import type { SubmitFormConfig } from './submit-form-body'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'

/** The hidden questions `prefetch.record` fills, by the name they are posted under. */
const prefetchedHiddenNames = (form: Readonly<Form>): readonly string[] => {
  const filled = Object.keys(form.prefetch?.record?.fields ?? {})
  return form.fields.flatMap((field) => {
    if (field.kind !== 'table-field' && field.kind !== 'standalone') return []
    const name = field.kind === 'table-field' ? field.column : field.name
    return field.hidden === true && filled.includes(name) ? [name] : []
  })
}

/** The respondent a prefetch reads for, from the submission's sender; nothing for a visitor. */
const senderOf = (config: Pick<SubmitFormConfig, 'submitterUserId' | 'visitor'>) => {
  const { submitterUserId, visitor } = config
  return submitterUserId === undefined || visitor === undefined
    ? undefined
    : { userId: submitterUserId, role: String(visitor['role'] ?? ''), account: visitor }
}

/**
 * The starting values a duration the app supplied is kept against, read again
 * now with the sender's rights, and the defaults of the durations left out
 * (`vouchedDurationValues`). When the post carries a supplied duration (a kept
 * part, a hidden one's value), the page's own prefetch is read too: the earlier
 * submission the page was opened with (`?from=`, posted back on the
 * submission's address) when the form lists them, read only when it is one of
 * her own (another id offers nothing, as no id does), else her record
 * (`prefetch.record`). Nothing is read for any other post. The final submit
 * and a step's advance read the same values, so neither accepts what the
 * other refuses.
 */
export const startingValuesFor = (input: {
  readonly app: App
  readonly form: Readonly<Form>
  readonly body: Readonly<Record<string, unknown>>
  readonly query: Readonly<Record<string, string>> | undefined
  readonly visitor: SubmitFormConfig['visitor']
  readonly submitterUserId: string | undefined
}) =>
  Effect.gen(function* () {
    const { app, form, body, visitor, submitterUserId } = input
    const vouched = yield* vouchedDurationValues({
      ...{ app, form: form as Form, body, visitor, submitterUserId },
    })
    if (!postsSuppliedDuration(app, form as Form, body)) return vouched
    const source = { app, form, reader: senderOf({ visitor, submitterUserId }) }
    const from = input.query?.[EARLIER_SUBMISSION_PARAM]
    const prefetched: Readonly<Record<string, unknown>> =
      from !== undefined && form.prefetch?.earlierSubmission !== undefined
        ? yield* readEarlierAnswers({ ...source, id: from })
        : form.prefetch?.record === undefined
          ? {}
          : yield* readPrefetchedRecord(source)
    return { ...prefetched, ...vouched }
  }).pipe(Effect.withSpan('forms.starting-values-for', { attributes: { form: input.form.name } }))

/** {@link startingValuesFor} for a submission. */
export const prefetchedStartingValues = (
  config: Readonly<SubmitFormConfig>,
  form: Readonly<Form>,
  body: Readonly<Record<string, unknown>>
) =>
  startingValuesFor({
    app: config.app as App,
    form,
    body,
    query: config.query,
    visitor: config.visitor,
    submitterUserId: config.submitterUserId,
  }).pipe(Effect.withSpan('forms.prefetched-starting-values', { attributes: { form: form.name } }))

/** Refuse a hidden prefetched answer other than the value fetched for the sender. */
export const refuseUnfetchedHiddenValues = (
  config: Readonly<SubmitFormConfig>,
  form: Readonly<Form>,
  body: Readonly<Record<string, unknown>>
) =>
  Effect.gen(function* () {
    const names = prefetchedHiddenNames(form).filter((name) => Object.hasOwn(body, name))
    if (names.length === 0) return
    const fetched: Readonly<Record<string, unknown>> = yield* readPrefetchedRecord({
      app: config.app as App,
      form,
      reader: senderOf(config),
    })
    const forged = names.find((name) => String(body[name] ?? '') !== String(fetched[name] ?? ''))
    if (forged === undefined) return
    return yield* new FormFieldConstraintError({
      fieldName: forged,
      message: columnSentenceForReader({ app: config.app, lang: config.query?.['lang'] }, form, {
        key: 'form.optionNotOfferedNamed',
        column: forged,
      }),
    })
  }).pipe(
    Effect.withSpan('forms.refuse-unfetched-hidden-values', { attributes: { form: form.name } })
  )

/**
 * An edit's answers with each hidden prefetched question pinned to the value
 * stored with the submission: absent, the stored value is put back; posted
 * with another value, the edit is refused before anything is written.
 */
export const pinStoredHiddenValues = (
  reader: { readonly app: App; readonly lang: string | undefined },
  form: Readonly<Form>,
  edit: {
    readonly stored: Readonly<Record<string, unknown>>
    readonly body: Readonly<Record<string, unknown>>
  }
) =>
  Effect.gen(function* () {
    const names = prefetchedHiddenNames(form)
    const forged = names.find(
      (name) =>
        Object.hasOwn(edit.body, name) &&
        String(edit.body[name] ?? '') !== String(edit.stored[name] ?? '')
    )
    if (forged !== undefined) {
      return yield* new FormFieldConstraintError({
        fieldName: forged,
        message: columnSentenceForReader(reader, form, {
          key: 'form.optionNotOfferedNamed',
          column: forged,
        }),
      })
    }
    const kept = names.flatMap((name) =>
      Object.hasOwn(edit.stored, name) ? [[name, edit.stored[name]] as const] : []
    )
    return { ...edit.body, ...Object.fromEntries(kept) }
  }).pipe(Effect.withSpan('forms.pin-stored-hidden-values', { attributes: { form: form.name } }))
