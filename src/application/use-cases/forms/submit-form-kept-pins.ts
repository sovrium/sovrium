/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A duration the app itself supplies is kept as stored, whatever its minute
 * alignment: the seconds the boxes of a locked prefill cannot show (its kept
 * part, `name[kept]`), and the one value a hidden duration posts. Such a value
 * is vouched for as every other value the server put on the page is
 * (`submit-form-hidden-pins.ts`): it is accepted only when the field's own
 * default, the form's `prefill` entry for it, or the `inlinePrefill` of an
 * embedding page that admits the submitter could have given it, re-derived now
 * with her rights (`$query` admitting any value, as it does for every hidden
 * value). A value no source vouches for is read as typed: whole minutes, or
 * refused. A duration the post leaves out takes its default, the app's own.
 */

import { Effect } from 'effect'
import {
  datePartKey,
  dateTimeFault,
  dateTimeQuestionsOf,
  keptSecondsOf,
} from '@/domain/models/app/forms/form-date-time-answer-service'
import { fieldSubmitIdentifier } from '@/domain/models/app/forms/form-field-helpers'
import { coerceQuestionAnswers } from '@/domain/models/app/forms/form-question-answers-service'
import { classifyScalarSource } from '@/domain/models/app/forms/hidden-default-pin-service'
import { findTableByName } from '@/domain/models/app/tables/table-lookup-service'
import { questionsOf } from './submit-form-answer-checks'
import { embeddingsOf, holdsOnlyRenderedValues } from './submit-form-hidden-pins'
import { loadSubmitter } from './submit-form-submitter'
import type { FormOptionVisitor } from './resolve-form-option-sources'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'

/** The form's duration questions, each with its config `defaultValue`. */
const durationsOf = (
  app: App,
  form: Form
): readonly { readonly name: string; readonly defaultValue: unknown }[] =>
  dateTimeQuestionsOf(form.fields, findTableByName(app.tables, form.submitTo.table)?.fields ?? [])
    .filter((question) => question.kind === 'duration')
    .map(({ name }) => ({
      name,
      defaultValue: (
        form.fields.find((field) => fieldSubmitIdentifier(field) === name) as
          { readonly defaultValue?: unknown } | undefined
      )?.defaultValue,
    }))

/**
 * The seconds a duration's post asks to keep as supplied: its kept part, else
 * its one posted value when that is text (a hidden input, a script's post) or
 * not whole minutes; `undefined` for boxes typed alone or a whole-minute number.
 */
const suppliedSecondsOf = (
  name: string,
  body: Readonly<Record<string, unknown>>
): number | undefined => {
  const kept = keptSecondsOf(body[datePartKey(name, 'kept')])
  if (kept !== undefined) return kept % 60 === 0 ? undefined : kept
  const posted = body[name]
  const seconds = keptSecondsOf(posted)
  if (seconds === undefined) return undefined
  return typeof posted === 'string' || seconds % 60 !== 0 ? seconds : undefined
}

/** Whether the post carries neither the duration's value nor its boxes. */
const leavesOut = (name: string, body: Readonly<Record<string, unknown>>): boolean =>
  !Object.hasOwn(body, name) && !Object.hasOwn(body, datePartKey(name, 'hours'))

/** Whether a post carries a duration the app supplied, which a starting value must vouch for. */
export const postsSuppliedDuration = (
  app: App,
  form: Form,
  body: Readonly<Record<string, unknown>>
): boolean => durationsOf(app, form).some(({ name }) => suppliedSecondsOf(name, body) !== undefined)

/**
 * The seconds of each supplied duration a source vouches for, and the default
 * of each duration left out, by name: the starting values against which they
 * are kept as they are.
 */
export const vouchedDurationValues = (input: {
  readonly app: App
  readonly form: Form
  readonly body: Readonly<Record<string, unknown>>
  readonly visitor: FormOptionVisitor | undefined
  readonly submitterUserId: string | undefined
}) =>
  Effect.gen(function* () {
    const { app, form, body } = input
    const { prefill } = form as { readonly prefill?: Readonly<Record<string, unknown>> }
    const durations = durationsOf(app, form)
    const defaults = Object.fromEntries(
      durations.flatMap(({ name, defaultValue }) => {
        const seconds = keptSecondsOf(defaultValue)
        return seconds === undefined || !leavesOut(name, body) ? [] : [[name, seconds] as const]
      })
    )
    const supplied = durations.flatMap(({ name, defaultValue }) => {
      const seconds = suppliedSecondsOf(name, body)
      if (seconds === undefined) return []
      const formSources = [
        ...(prefill !== undefined && name in prefill ? [classifyScalarSource(prefill[name])] : []),
        ...(defaultValue === undefined ? [] : [classifyScalarSource(defaultValue)]),
      ]
      const embeddings = embeddingsOf(app, form.name, name, classifyScalarSource)
      // Only a duration something on the page fills is vouched for; nothing is read for any other.
      return formSources.length + embeddings.length === 0
        ? []
        : [{ name, seconds, pin: { column: name, formSources, embeddings } }]
    })
    if (supplied.length === 0) return defaults
    const submitter = yield* loadSubmitter({
      app,
      table: findTableByName(app.tables, form.submitTo.table),
      visitor: input.visitor,
      submitterUserId: input.submitterUserId,
    })
    const held = yield* Effect.filter(supplied, ({ seconds, pin }) =>
      holdsOnlyRenderedValues({ app, pin, keys: [String(seconds)], submitter })
    )
    return { ...Object.fromEntries(held.map(({ name, seconds }) => [name, seconds])), ...defaults }
  }).pipe(
    Effect.withSpan('forms.vouched-duration-values', { attributes: { form: input.form.name } })
  )

/**
 * The folded answers less each hidden duration with no default whose value
 * nothing vouches for any more (its source changed, or she can no longer read
 * it): no value is written for it, as a hidden value with a default falls
 * back to that default, rather than a refusal naming a question she can
 * neither see nor change. A visible duration is judged as typed, as before.
 */
const withoutUnvouchedHiddenDurations = (
  app: App,
  form: Form,
  folded: Readonly<Record<string, unknown>>,
  starting: Readonly<Record<string, unknown>> = {}
): Readonly<Record<string, unknown>> => {
  const dropped = new Set(
    dateTimeQuestionsOf(form.fields, findTableByName(app.tables, form.submitTo.table)?.fields ?? [])
      .filter((question) => {
        if (question.kind !== 'duration' || !Object.hasOwn(folded, question.name)) return false
        const field = form.fields.find(
          (candidate) => fieldSubmitIdentifier(candidate) === question.name
        ) as { readonly hidden?: boolean; readonly defaultValue?: unknown } | undefined
        return (
          field?.hidden === true &&
          field.defaultValue === undefined &&
          dateTimeFault(question, folded[question.name], starting[question.name]) !== undefined
        )
      })
      .map(({ name }) => name)
  )
  return dropped.size === 0
    ? folded
    : Object.fromEntries(Object.entries(folded).filter(([key]) => !dropped.has(key)))
}

/**
 * The answers with each shaped question's parts read as its one answer (a
 * duration's boxes, a range's dates) against the vouched `starting` values,
 * less an unvouched hidden duration: how the submission and a step's advance
 * both read what was posted.
 */
export const foldedAnswers = (
  app: App,
  form: Form,
  body: Readonly<Record<string, unknown>>,
  starting: Readonly<Record<string, unknown>> = {}
): Readonly<Record<string, unknown>> =>
  withoutUnvouchedHiddenDurations(
    app,
    form,
    coerceQuestionAnswers(questionsOf(app, form), body, starting),
    starting
  )
