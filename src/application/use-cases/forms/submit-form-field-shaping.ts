/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  NOW_TOKEN,
  nowTokenColumnsOf,
  resolveNowToken,
  type NowTokenColumn,
} from '@/domain/kernel/time/now-token'
import { collectFieldsInHiddenGroups } from '@/domain/models/app/forms/field-groups-flow'
import { colourColumnsOf } from '@/domain/models/app/forms/form-colour-answer-service'
import {
  dateTimeQuestionsOf,
  withRangeColumns,
} from '@/domain/models/app/forms/form-date-time-answer-service'
import {
  buildConditionValueMap,
  fieldSubmitIdentifier,
  isFieldOpen,
  isFieldVisible,
} from '@/domain/models/app/forms/form-field-helpers'
import {
  geolocationPoint,
  placeColumnsOf,
} from '@/domain/models/app/forms/form-place-answer-service'
import { foldRepeatRows } from '@/domain/models/app/forms/form-repeat-service'
import { collectFieldsInSkippedSteps } from '@/domain/models/app/forms/multi-step-flow'
import { findTableByName } from '@/domain/models/app/tables/table-lookup-service'
import { serverNow } from '@/domain/models/process-env/dev-clock'
import { instanceZoneId } from '@/domain/models/process-env/timezone'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'

/**
 * Drop body entries whose owning field is
 * hidden by `visibleWhen`, or off by `enabledWhen`. Runs against the
 * submitter-supplied body so such a field never leaks into the bound-table
 * write OR into the submission ledger, regardless of whether the submitter
 * intentionally supplied a value (the page sends none for either, so a value
 * here was posted by hand) or whether a `defaultValue` would otherwise
 * overlay one.
 */
export const stripHiddenFields = (
  form: Readonly<Form>,
  body: Readonly<Record<string, unknown>>,
  clocks: ReadonlyArray<string>
): Readonly<Record<string, unknown>> => {
  const values = buildConditionValueMap(form, body, clocks)
  const hiddenIdentifiers = new Set<string>(
    form.fields
      .filter((field) => !isFieldVisible(field, values) || !isFieldOpen(field, values))
      .map((field) => fieldSubmitIdentifier(field))
      .filter((id): id is string => id !== undefined)
  )
  if (hiddenIdentifiers.size === 0) return { ...body }
  return Object.fromEntries(Object.entries(body).filter(([key]) => !hiddenIdentifiers.has(key)))
}

/**
 * Drop body entries belonging to a step whose
 * `visibleWhen` evaluates false. The whole step is treated as if it did
 * not exist — its fields are not validated AND their values do not land
 * in the bound table or the submission ledger, even if the submitter
 * (or a stale draft) supplied them.
 *
 * No-op when the form has no `steps[]` configured.
 */
export const stripSkippedStepFields = (
  form: Readonly<Form>,
  body: Readonly<Record<string, unknown>>,
  clocks: ReadonlyArray<string>
): Readonly<Record<string, unknown>> => {
  if (form.steps === undefined || form.steps.length === 0) return { ...body }
  const values = buildConditionValueMap(form, body, clocks)
  const skipped = collectFieldsInSkippedSteps(form, values)
  if (skipped.size === 0) return { ...body }
  return Object.fromEntries(Object.entries(body).filter(([key]) => !skipped.has(key)))
}

/**
 * Identify the field identifiers belonging to a single-page
 * `fieldGroups[]` group whose `visibleWhen` evaluates false. The whole group
 * is treated as hidden — its fields are dropped from the persisted record and
 * excluded from required-field validation.
 *
 * Returns an empty set when the form declares no `fieldGroups[]`.
 */
export const hiddenGroupFieldSet = (
  form: Readonly<Form>,
  body: Readonly<Record<string, unknown>>,
  clocks: ReadonlyArray<string>
): ReadonlySet<string> => {
  if (form.fieldGroups === undefined || form.fieldGroups.length === 0) return new Set<string>()
  const values = buildConditionValueMap(form, body, clocks)
  return collectFieldsInHiddenGroups(form, values)
}

export const stripHiddenGroupFields = (
  body: Readonly<Record<string, unknown>>,
  hidden: ReadonlySet<string>
): Readonly<Record<string, unknown>> => {
  if (hidden.size === 0) return { ...body }
  return Object.fromEntries(Object.entries(body).filter(([key]) => !hidden.has(key)))
}

/**
 * Apply `submitTo.mapping` (form-field -> column rename) to the data payload.
 * When no mapping is configured, returns the payload unchanged (identity).
 */
export const applyMapping = (
  data: Readonly<Record<string, unknown>>,
  mapping: Readonly<Record<string, string>> | undefined
): Readonly<Record<string, unknown>> => {
  if (!mapping) return { ...data }
  return Object.fromEntries(
    Object.entries(data).map(([key, value]) => [mapping[key] ?? key, value])
  )
}

/**
 * The moment a submission is taken at, as a `$now` default reads it: the
 * engine clock (`SOVRIUM_DEV_CLOCK` on a development server), the instance
 * zone (`SOVRIUM_TIMEZONE`) and the bound table's columns, keyed by name.
 */
export interface SubmitMoment {
  readonly now: Readonly<Date>
  readonly zone: string
  readonly columns: Readonly<Record<string, NowTokenColumn>>
}

/** The moment a `$now` default is taken at: the engine clock, the instance zone, the bound columns. */
const submitMomentOf = (
  app: Readonly<App>,
  form: Readonly<Form>,
  env: Readonly<Record<string, string | undefined>>
): SubmitMoment => ({
  now: serverNow(env),
  zone: instanceZoneId(env),
  columns: nowTokenColumnsOf(
    findTableByName(app.tables, form.submitTo.table)?.fields ?? [],
    form.submitTo.mapping
  ),
})

/**
 * Resolve a form-field `defaultValue` against a request context. Supports:
 * - `$query.{name}` — URL search-string parameter (string-typed)
 * - `$now` — the engine clock's instant at submit time, written as the field's
 *   column reads it: a `date` column takes its day in its zone, else the
 *   instance's (`resolveNowToken`, shared with the render-time prefill)
 * - any other literal value — passed through as-is
 *
 * Returns `undefined` when the reference cannot be resolved (e.g. the query
 * parameter was not supplied), so the caller can decide between "skip" and
 * "fall back to a literal default".
 *
 * TODO(phase-e): Phase E specs (`conditional-logic.spec.ts`,
 * `multi-step.spec.ts`) will need to evaluate `$query.X`, `$user.X`,
 * `$parent.X`, and `$now` references in *visibility* / *required* /
 * *goToWhen* expressions, not just defaults. When the second caller lands,
 * promote this helper to a sibling file (e.g. `resolve-form-references.ts`)
 * and broaden the input/output types beyond `string | number | boolean`.
 * Currently `$user.*` and `$parent.*` references fall through unresolved
 * because the submit context does not yet surface them.
 */
const resolveDefaultValue = (
  value: string | number | boolean,
  query: Readonly<Record<string, string>>,
  moment: SubmitMoment,
  column: NowTokenColumn | undefined
): string | number | boolean | undefined => {
  if (typeof value !== 'string') return value
  if (value === NOW_TOKEN) return resolveNowToken(moment.now, column, moment.zone)
  const queryMatch = /^\$query\.([a-zA-Z_][a-zA-Z0-9_]*)$/.exec(value)
  if (queryMatch) {
    const key = queryMatch[1]
    if (key === undefined) return undefined
    return query[key]
  }
  // `$user.*` and `$parent.*` — see TODO(phase-e) above.
  if (value.startsWith('$')) return undefined
  return value
}

/**
 * How a hidden field's default meets a submitted value: `always` replaces it
 * (an edit, which re-derives no prefill), `when-absent` only fills a value that
 * is missing or empty — a new submission, whose hidden values were already
 * held to what the server rendered (`submit-form-hidden-defaults.ts`).
 */
export type HiddenDefaultOverlay = 'always' | 'when-absent'

/** Whether a submitted value stands against the field's default. */
const keepsSubmittedValue = (
  isHidden: boolean,
  submitterSupplied: boolean,
  hiddenOverlay: HiddenDefaultOverlay
): boolean => submitterSupplied && (!isHidden || hiddenOverlay === 'when-absent')

/**
 * Compute the default-value overlay applied to the submission payload.
 * Hidden fields with a `defaultValue` are overlaid as `hiddenOverlay` says.
 * Visible fields with a default are only overlaid when the submitter omitted
 * the value entirely.
 *
 * Fields that are hidden by `visibleWhen` (evaluated against
 * the incoming body, NOT against accumulated defaults) are skipped entirely
 * — the field's `defaultValue` MUST NOT leak into the persisted record when
 * the submitter's branch keeps the field hidden. `visibleWhen` wins over
 * `defaultValue`. `clocks` are the form's time questions, read as a time of
 * day by the condition.
 */
export const applyFieldDefaults = (
  data: Readonly<Record<string, unknown>>,
  form: Readonly<Form>,
  {
    query,
    clocks,
    moment,
    hiddenOverlay = 'always',
  }: {
    readonly query: Readonly<Record<string, string>>
    readonly clocks: ReadonlyArray<string>
    readonly moment: SubmitMoment
    readonly hiddenOverlay?: HiddenDefaultOverlay | undefined
  }
): Readonly<Record<string, unknown>> => {
  const visibilityValues = buildConditionValueMap(form, data, clocks)
  return form.fields.reduce<Record<string, unknown>>(
    (acc, field) => {
      const identifier = fieldSubmitIdentifier(field)
      if (identifier === undefined) return acc
      if (!('defaultValue' in field) || field.defaultValue === undefined) return acc
      // visibleWhen short-circuits the overlay.
      if (!isFieldVisible(field, visibilityValues)) return acc
      const isHidden = (field as { readonly hidden?: boolean }).hidden === true
      const submitterSupplied = Object.hasOwn(acc, identifier) && acc[identifier] !== ''
      if (keepsSubmittedValue(isHidden, submitterSupplied, hiddenOverlay)) return acc
      // A hidden field's lookup is resolved before this overlay
      // (`submit-form-lookup-defaults.ts`); a visible field's starts the form
      // on its row, and what the submitter sends is what is kept.
      if (typeof field.defaultValue === 'object') return acc
      const resolved = resolveDefaultValue(
        field.defaultValue,
        query,
        moment,
        moment.columns[identifier]
      )
      if (resolved === undefined) return acc
      return { ...acc, [identifier]: resolved }
    },
    { ...data }
  )
}

/**
 * The posted answers, a repeating group's rows read as one list, with the
 * form's defaults overlaid: a `$now` default reads the engine clock of `env`
 * (`SOVRIUM_DEV_CLOCK` on a development server), its day counted in the
 * instance zone for a `date` column.
 */
export const answersWithDefaults = (
  app: Readonly<App>,
  form: Readonly<Form>,
  body: Readonly<Record<string, unknown>>,
  {
    env,
    ...options
  }: Omit<Parameters<typeof applyFieldDefaults>[2], 'moment'> & {
    readonly env: Readonly<Record<string, string | undefined>>
  }
): Readonly<Record<string, unknown>> =>
  applyFieldDefaults(foldRepeatRows(form, body), form, {
    ...options,
    moment: submitMomentOf(app, form, env),
  })

/**
 * The answers less every value for a field the form declares but does not
 * offer this submitter (`offered` is the form as narrowed for her, see
 * `formForCaller`): such a value is dropped before anything reads it — the
 * required check, a calculation, the bound row or the ledger — exactly as a
 * value for a field the form does not declare at all.
 */
export const withoutWithheldAnswers = (
  data: Readonly<Record<string, unknown>>,
  declared: Readonly<Form>,
  offered: Readonly<Form>
): Readonly<Record<string, unknown>> => {
  if (declared === offered) return data
  const kept = new Set(offered.fields.map((field) => fieldSubmitIdentifier(field)))
  const withheld = new Set(
    declared.fields
      .map((field) => fieldSubmitIdentifier(field))
      .filter(
        (identifier): identifier is string => identifier !== undefined && !kept.has(identifier)
      )
  )
  if (withheld.size === 0) return data
  return Object.fromEntries(Object.entries(data).filter(([key]) => !withheld.has(key)))
}

/**
 * Filter data to only include fields the form declares (by `column` for
 * table-field kind, by `name` for standalone kind). Hidden fields and
 * defaults are merged in by the caller before this filter is applied.
 *
 * Currently a permissive pass-through: the foundation tests rely on the
 * table layer to validate column constraints. Tightening this filter is
 * a downstream tier.
 */
export const filterDeclaredFields = (
  data: Readonly<Record<string, unknown>>,
  form: Readonly<Form>
): Readonly<Record<string, unknown>> => {
  const declared = new Set<string>(
    form.fields
      .map((field) => {
        if (field.kind === 'table-field') return field.column
        // A repeating group's rows ride under its name, as one list.
        if (field.kind === 'standalone' || field.kind === 'signature' || field.kind === 'repeat') {
          return field.name
        }
        // Calculation/section have no submitter-driven name.
        return undefined
      })
      .filter((name): name is string => name !== undefined)
  )
  if (declared.size === 0) return { ...data }
  return Object.fromEntries(Object.entries(data).filter(([key]) => declared.has(key)))
}

/** The record with each location written into a `geolocation` column as its point. */
const withPlacePoints = (
  record: Readonly<Record<string, unknown>>,
  columns: ReadonlyArray<{ readonly name: string; readonly type?: string }>
): Readonly<Record<string, unknown>> =>
  Object.fromEntries(
    Object.entries(record).map(([key, value]) => {
      const point =
        columns.find((column) => column.name === key)?.type === 'geolocation'
          ? geolocationPoint(value)
          : undefined
      return [key, point ?? value]
    })
  )

/**
 * Filter data to only include fields that target columns on
 * `submitTo.table`. After `applyMapping`, the keys are column names, so a
 * standalone field renamed via `submitTo.mapping` (e.g. `userEmail →
 * email`) lands in the table just like a table-bound field. Standalone
 * and signature fields without a mapping target stay in the submission
 * ledger only and must be stripped before the table insert.
 *
 * TODO(forms-validation): mapping targets are not currently
 * cross-validated against the bound table's columns. A typo in
 * `submitTo.mapping` (e.g. `{ userEmail: 'emial' }`) flows through this
 * filter and crashes at the SQL layer rather than at app-load time. Add
 * a `validateSubmitToMappingTargets` rule to `forms-validation.ts` so
 * the typo is caught up-front.
 */
export const filterTableBoundFields = (
  data: Readonly<Record<string, unknown>>,
  form: Readonly<Form>,
  tables: App['tables'] = []
): Readonly<Record<string, unknown>> => {
  const columns = tables?.find((table) => table.name === form.submitTo.table)?.fields ?? []
  const tableColumns = new Set<string>(
    form.fields
      .filter((field) => field.kind === 'table-field')
      .map((field) => (field as { readonly column: string }).column)
  )
  // Mapping targets are also table columns by definition (mapping is
  // form-field-name → table-column rename). Include them so renamed
  // standalone fields participate in the insert.
  const mappingTargets = Object.values(form.submitTo.mapping ?? {})
  const writable = new Set<string>([
    ...tableColumns,
    ...mappingTargets,
    // An address or a location named after the column that holds it is written into it.
    ...placeColumnsOf(form, columns),
    // So is a colour named after a text or colour column.
    ...colourColumnsOf(form, columns),
  ])
  // A date range is one answer written into two columns: its start and its `rangeEnd`.
  return withPlacePoints(
    withRangeColumns(
      dateTimeQuestionsOf(form.fields),
      Object.fromEntries(Object.entries(data).filter(([key]) => writable.has(key)))
    ),
    columns
  )
}
