/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A time, duration or date-range question resolved to what the form draws: a
 * time is the browser's time control; a duration is a group of two number
 * boxes, Hours and Minutes; a date range a group of two date boxes, Start and
 * End. Each group's box words, and how its answer reads on the review page and
 * in a copy of the answers, are in the page language. A standalone question
 * and a table field resolve alike.
 */

import {
  datePartKey,
  dateTimeQuestionOf,
  dateTimeQuestionsOf,
  durationParts,
  joinRangeStartingValues,
  keptSecondsOf,
  rangeParts,
} from '@/domain/models/app/forms/form-date-time-answer-service'
import { resolveInterpreterString } from '@/domain/models/app/languages/translation-resolver'
import { resolveDocumentLang } from './form-document-lang'
import type { PrefillValue, ResolvedFormField } from './form-resolved-field'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'
import type { DateTimeField } from '@/domain/models/app/forms/form-date-time-answer-service'
import type { Languages } from '@/domain/models/app/languages'

/**
 * A form's starting values with each table range's two columns, filled from a
 * record (`prefetch.record`, a `$record.` value, the edit link), joined into
 * the one `{ start, end }` its two boxes start from.
 */
export const withRangeStartingValues = (
  app: App,
  form: Form,
  values: Readonly<Record<string, PrefillValue>>
): Readonly<Record<string, PrefillValue>> => {
  const columns = app.tables?.find((table) => table.name === form.submitTo.table)?.fields ?? []
  return joinRangeStartingValues(dateTimeQuestionsOf(form.fields, columns), values)
}

/**
 * A host page's `$record.` starting values less each duration that is not a
 * whole number of minutes. The submission cannot read that record again (its
 * address names it, the post does not), so a kept part could not be checked:
 * the duration's boxes start empty instead of rounded, and nothing is posted
 * for it unless she types, so no value is written rounded.
 */
export const withoutUncheckableDurations = (
  app: App,
  form: Form,
  values: Readonly<Record<string, PrefillValue>>
): Readonly<Record<string, PrefillValue>> => {
  const columns = app.tables?.find((table) => table.name === form.submitTo.table)?.fields ?? []
  const durations = new Set(
    dateTimeQuestionsOf(form.fields, columns).flatMap((question) =>
      question.kind === 'duration' ? [question.name] : []
    )
  )
  return Object.fromEntries(
    Object.entries(values).filter(([name, value]) => {
      const seconds = durations.has(name) ? keptSecondsOf(value) : undefined
      return seconds === undefined || seconds % 60 === 0
    })
  )
}

/**
 * A locked duration or date range as the parts its visible control posts
 * (`name[hours]`, `name[minutes]` and the seconds the boxes cannot show in
 * `name[kept]`; `name[start]`, `name[end]`), so the server folds it as it
 * folds a typed answer; `undefined` for any other field or a value that is
 * not one.
 */
export const lockedDateTimeParts = (
  field: Pick<ResolvedFormField, 'name' | 'inputElement'>,
  value: PrefillValue
): ReadonlyArray<{ readonly name: string; readonly value: string }> | undefined => {
  const part = (key: string, text: string | number) => ({
    name: datePartKey(field.name, key),
    value: String(text),
  })
  const seconds = field.inputElement === 'duration' ? keptSecondsOf(value) : undefined
  if (seconds !== undefined) {
    const { hours, minutes } = durationParts(seconds)
    const kept = seconds % 60 === 0 ? [] : [part('kept', seconds)]
    return [part('hours', hours), part('minutes', minutes), ...kept]
  }
  const range = field.inputElement === 'date-range' ? rangeParts(value) : undefined
  return range === undefined ? undefined : [part('start', range.start), part('end', range.end)]
}

/** The engine keys naming a group's two boxes and its answer, by kind. */
const PART_KEYS = {
  duration: ['form.durationHours', 'form.durationMinutes', 'form.durationValue'],
  'date-range': ['form.rangeStart', 'form.rangeEnd', 'form.rangeValue'],
} as const

/**
 * The control a time, duration or date-range question takes, and its group's
 * words; nothing for any other field.
 */
export const dateTimeOverlay = (
  field: DateTimeField,
  column: { readonly name: string; readonly type?: string } | undefined,
  page: { readonly languages: Languages | undefined; readonly activeLang: string | undefined }
): Partial<Pick<ResolvedFormField, 'inputElement' | 'htmlInputType' | 'dateParts'>> => {
  const question = dateTimeQuestionOf(field, column === undefined ? [] : [column])
  if (question === undefined) return {}
  if (question.kind === 'time') return { inputElement: 'time', htmlInputType: 'time' }
  const element = question.kind === 'duration' ? 'duration' : 'date-range'
  const lang = resolveDocumentLang(page.languages, page.activeLang)
  const [first, second, value] = PART_KEYS[element].map((key) =>
    resolveInterpreterString(key, lang, page.languages)
  ) as [string, string, string]
  return {
    inputElement: element,
    htmlInputType: element,
    dateParts: { kind: question.kind, first, second, value },
  }
}
