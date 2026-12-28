/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A standalone question reading its choices from a table with `optionsSource`
 * is held to the rows its source offers when the form is sent, as a question
 * with listed `options` is held to them and a link to the rows it offers
 * (`submit-form-offered-links.ts`): a value its rows do not offer is refused
 * with the answer a value outside `options` gets.
 */

import { Effect } from 'effect'
import {
  sourceValueField,
  type FormOptionSourcePlan,
} from '@/domain/models/app/forms/form-option-source-service'
import {
  readAdmittedSourceRows,
  resolveSourceFilter,
  visitorReaderOf,
  type FormOptionVisitor,
} from './resolve-form-option-sources'
import { withheldChoiceRefusal, type NameRefusal } from './submit-form-constraint-errors'
import { submittedKeysOf } from './submit-form-offered-links'
import type { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import type {
  DataSourceDatabaseError,
  DataSourceRepository,
} from '@/application/ports/repositories/tables/data-source-repository'
import type {
  TableReadError,
  TableRepository,
} from '@/application/ports/repositories/tables/table-repository'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'

/** A question as this check reads it: its kind, its name, its type and its choices. */
interface QuestionShape {
  readonly kind: string
  readonly name?: string
  readonly inputType?: string
  readonly options?: unknown
  readonly optionsSource?: FormOptionSourcePlan['source']
}

/** The choice questions that read their options from a table: `select`, `multi-select`, `radio`. */
const SOURCED_CHOICE_INPUTS: ReadonlySet<string> = new Set(['select', 'multi-select', 'radio'])

/**
 * The standalone choice questions of `form` reading their choices with
 * `optionsSource` (and listing no `options`), each with the key its answer is
 * posted under once mapped.
 */
const sourcedChoicePlans = (
  form: Form
): readonly (FormOptionSourcePlan & { readonly answerKey: string })[] =>
  (
    form.fields as readonly (QuestionShape & {
      readonly inputType?: string
      readonly options?: unknown
    })[]
  ).flatMap((question) => {
    const { name, optionsSource, inputType } = question
    if (question.kind !== 'standalone' || name === undefined || optionsSource === undefined)
      return []
    if (question.options !== undefined || !SOURCED_CHOICE_INPUTS.has(inputType ?? '')) return []
    const answerKey = form.submitTo.mapping?.[name] ?? name
    return [{ field: name, source: optionsSource, answerKey }]
  })

/**
 * The first standalone question reading its choices from a table whose answer
 * names a value the source does not offer: a row its `filter` leaves out and a
 * value no row holds alike, value by value for a `multi-select`. The rows are
 * read as the choice list reads them (`readAdmittedSourceRows`), compared on
 * the source's `valueField`; `sort` and `limit` do not narrow what may be sent.
 * An empty answer is left to the required check.
 */
export const findUnofferedSourceChoice = (input: {
  readonly app: App
  readonly form: Form
  readonly mapped: Readonly<Record<string, unknown>>
  readonly visitor: FormOptionVisitor | undefined
}): Effect.Effect<
  string | undefined,
  DataSourceDatabaseError | TableReadError,
  DataSourceRepository | AuthRepository | TableRepository | OrganizationBoundary
> =>
  Effect.gen(function* () {
    const { app, form, mapped, visitor } = input
    const asked = sourcedChoicePlans(form).flatMap((plan) => {
      const keys = submittedKeysOf(mapped[plan.answerKey] ?? mapped[plan.field])
      return keys.length === 0 ? [] : [{ plan, keys }]
    })
    const verdicts = yield* Effect.forEach(asked, ({ plan, keys }) =>
      Effect.gen(function* () {
        const source = resolveSourceFilter(plan.source, visitorReaderOf(visitor, app))
        if (source === undefined) return { plan, offered: false }
        const valueField = sourceValueField(source)
        const filter = [
          ...(source.filter ?? []),
          { field: valueField, operator: 'in' as const, value: [...keys] },
        ]
        const query = {
          table: source.table,
          options: { fields: [valueField], filter, pageSize: keys.length, liveOnly: true },
        } as const
        const rows = yield* readAdmittedSourceRows(app, query, visitor)
        const offered = new Set(rows.map((row) => String(row[valueField])))
        return { plan, offered: keys.every((key) => offered.has(key)) }
      })
    )
    return verdicts.find((verdict) => !verdict.offered)?.plan.field
  }).pipe(Effect.withSpan('forms.find-unoffered-source-choice'))

/**
 * {@link findUnofferedSourceChoice} as a refusal of the submission: the
 * question's error, worded as for a value outside its `options`.
 */
export const refuseUnofferedSourceChoice = (
  input: Parameters<typeof findUnofferedSourceChoice>[0],
  nameRefusal: NameRefusal
) =>
  Effect.flatMap(findUnofferedSourceChoice(input), (field) =>
    field === undefined ? Effect.void : Effect.fail(withheldChoiceRefusal(field, nameRefusal))
  ).pipe(Effect.withSpan('forms.refuse-unoffered-source-choice'))
