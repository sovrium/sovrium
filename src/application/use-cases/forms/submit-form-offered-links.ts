/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A hosted form's submitted link must name a row the form offers.
 *
 * A form reads its relationship choices with its OWN authority, narrowed by the
 * field's option source (`optionsSource.filter`, or every row of the related
 * table when the field names no source), and publishes them to anyone who may
 * open it. That offered set is the form's read scope, so it is what judges a
 * submitted link: the submission endpoint accepts any posted id, and a scope
 * that is only drawn in the page is not enforced. A value naming a row outside
 * the set — withheld by the filter, soft-deleted, or missing altogether — is
 * refused with the answer a row that does not exist gets, before anything is
 * written.
 *
 * The set is the one the filter selects at submission, its `$currentUser`
 * references resolved for the submitter exactly as the render resolves them; a
 * reference that cannot be resolved offers nothing, as it does on the page. The
 * display `limit` and `sort` do not narrow what may be submitted. One read per
 * relationship field: the submitted keys, intersected with the filter, read
 * through the SAME gated read the choice list uses (`readAdmittedSourceRows`)
 * — so the related table's row-level read rule for the submitter, signed in or
 * not, withholds a row from the submission exactly as from the list, and a row
 * it hides is answered as a row that does not exist.
 *
 * A config-hidden relationship field draws no list, but its hidden input is
 * posted like any other value, so it is judged by the rows it would offer — its
 * `optionsSource`, else the related table's live rows. The server cannot
 * re-derive a `$query` or `$parent` prefill at submission, so this bounds the
 * value to the form's scope rather than to the one row the page carried.
 */

import { Effect } from 'effect'
import {
  collectSubmittableSources,
  sourceValueField,
  type FormOptionSourcePlan,
} from '@/domain/models/app/forms/form-option-source-service'
import {
  repeatGroupsOf,
  rowsOf,
  type RepeatGroupShape,
} from '@/domain/models/app/forms/form-repeat-service'
import { findTableByName } from '@/domain/models/app/tables/table-lookup-service'
import { keysTheSelectionHolds } from './form-link-selection'
import {
  readAdmittedSourceRows,
  resolveSourceFilter,
  visitorReaderOf,
  type FormOptionVisitor,
} from './resolve-form-option-sources'
import { filterTableBoundFields } from './submit-form-field-shaping'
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

/** The keys a submitted link or account value names; blanks name nothing. */
export const submittedKeysOf = (value: unknown): readonly string[] =>
  (Array.isArray(value) ? value : [value])
    .filter((key): key is string | number => typeof key === 'string' || typeof key === 'number')
    .map(String)
    .filter((key) => key !== '')

/** A question as the link plan reads it: its kind, its key, and its own source. */
interface QuestionShape {
  readonly kind: string
  readonly name?: string
  readonly column?: string
  readonly optionsSource?: FormOptionSourcePlan['source']
}

/**
 * The column a question's answer is written into, or `undefined` when it is
 * kept only in the ledger: a table-bound question writes its column, under its
 * `submitTo.mapping` target when it has one; any other question writes only
 * through the mapping. Answers are keyed by this column once mapped.
 */
const writtenColumnOf = (form: Form, question: QuestionShape): string | undefined => {
  const mapping: Readonly<Record<string, string>> = form.submitTo.mapping ?? {}
  const key = question.kind === 'table-field' ? question.column : question.name
  if (key === undefined) return undefined
  return mapping[key] ?? (question.kind === 'table-field' ? key : undefined)
}

/** The related table's rows, named and valued by id: a mapped link answer's default choices. */
const relatedRowsOf = (link: unknown): FormOptionSourcePlan['source'] | undefined => {
  const related = (link as { readonly relatedTable?: unknown }).relatedTable
  return typeof related === 'string'
    ? { table: related, displayField: 'id', valueField: 'id' }
    : undefined
}

/**
 * The plans of `form` for every question whose answer is written into a
 * `relationship` column of its table, keyed by that column. A question bound
 * to the link reads the rows it offers on submission (`collectSubmittableSources`);
 * a question `submitTo.mapping` files into the link is judged as one bound to
 * it: its own `optionsSource`, else the related table's rows by id.
 */
const relationshipPlans = (app: App, form: Form): readonly FormOptionSourcePlan[] => {
  const target = findTableByName(app.tables, form.submitTo.table)
  const bound = new Map(
    collectSubmittableSources(form, app.tables ?? []).map((plan) => [plan.field, plan.source])
  )
  return (form.fields as readonly QuestionShape[]).flatMap((question) => {
    const column = writtenColumnOf(form, question)
    const link = target?.fields.find((field) => field.name === column)
    if (column === undefined || link?.type !== 'relationship') return []
    const source =
      question.kind === 'table-field' && question.column === column
        ? bound.get(column)
        : (question.optionsSource ?? relatedRowsOf(link))
    return source === undefined ? [] : [{ field: column, source }]
  })
}

/**
 * The link columns of `form`'s table that `mapped` writes a key into without
 * any plan to judge it. The writes the form makes with its own authority
 * (`judgedByForm`) skip the records API's link checks, so a link column no
 * plan covers would be written unjudged: whatever question kind writes it, it
 * is answered as an unoffered link instead. Empty for every question the form
 * schema knows today; it holds the line for a kind added later.
 */
export const unplannedLinkColumns = (
  app: App,
  form: Form,
  mapped: Readonly<Record<string, unknown>>
): readonly string[] => {
  const target = findTableByName(app.tables, form.submitTo.table)
  const planned = new Set(relationshipPlans(app, form).map((plan) => plan.field))
  return Object.entries(filterTableBoundFields(mapped, form, app.tables))
    .filter(([column, value]) => !planned.has(column) && submittedKeysOf(value).length > 0)
    .filter(([column]) =>
      target?.fields.some((field) => field.name === column && field.type === 'relationship')
    )
    .map(([column]) => column)
}

/** Whether every key `plan` names in `mapped` is among the rows its source offers. */
const offersEveryKey = (
  asked: {
    readonly app: App
    /** The table the link question writes: the form's own, or a repeating group's. */
    readonly tableName: string
    readonly plan: FormOptionSourcePlan
    readonly keys: readonly string[]
  },
  visitor: FormOptionVisitor | undefined
): Effect.Effect<
  boolean,
  DataSourceDatabaseError | TableReadError,
  DataSourceRepository | AuthRepository | TableRepository | OrganizationBoundary
> =>
  Effect.gen(function* () {
    const { app, tableName, plan, keys } = asked
    const source = resolveSourceFilter(plan.source, visitorReaderOf(visitor, app))
    if (source === undefined) return false
    const valueField = sourceValueField(source)
    const query = {
      table: source.table,
      options: {
        fields: [valueField],
        filter: [...(source.filter ?? []), { field: valueField, operator: 'in', value: [...keys] }],
        pageSize: keys.length,
        liveOnly: true,
      },
    } as const
    const rows = yield* readAdmittedSourceRows(app, query, visitor)
    const admitted = rows.map((row) => String(row[valueField]))
    // A column with a selection offers only the rows it also holds, read as the form reads them.
    const held = yield* keysTheSelectionHolds({
      ...{ app, tableName, column: plan.field, visitor },
      keys: admitted,
    })
    const offered = new Set(held ?? admitted)
    return keys.every((key) => offered.has(key))
  })

/**
 * The first relationship field whose submitted value names a row the form does
 * not offer, or `undefined` when every link names an offered row. Reads
 * nothing for a form with no relationship field, or a submission that leaves
 * them empty.
 */
export const findUnofferedLinkField = (input: {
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
    const tableName = form.submitTo.table
    if (tableName === undefined) return undefined
    const [unplanned] = unplannedLinkColumns(app, form, mapped)
    if (unplanned !== undefined) return unplanned
    const named = relationshipPlans(app, form)
      .map((plan) => ({ plan, keys: submittedKeysOf(mapped[plan.field]) }))
      .filter((entry) => entry.keys.length > 0)
    const verdicts = yield* Effect.forEach(named, ({ plan, keys }) =>
      offersEveryKey({ app, tableName, plan, keys }, visitor).pipe(
        Effect.map((offered) => ({ plan, offered }))
      )
    )
    return verdicts.find((verdict) => !verdict.offered)?.plan.field
  }).pipe(Effect.withSpan('forms.find-unoffered-link-field'))

/**
 * The link questions of one repeating group, each judged as a top-level link
 * question is: every link column of the child table but the group's own link
 * to the record the submission creates, which the server sets. A question
 * offers the rows of its own `optionsSource`, else the related table's live
 * rows, under the related table's row rule for the respondent.
 */
const repeatLinkPlans = (app: App, group: RepeatGroupShape): readonly FormOptionSourcePlan[] => {
  const child = findTableByName(app.tables, group.table)
  return (group.fields as readonly QuestionShape[]).flatMap((question) => {
    const column = child?.fields.find((field) => field.name === question.column) as
      | { readonly type: string; readonly relatedTable?: unknown; readonly relationType?: unknown }
      | undefined
    if (column?.type !== 'relationship' || question.column === group.link) return []
    if (column.relationType === 'one-to-many' || question.column === undefined) return []
    const source = question.optionsSource ?? relatedRowsOf(column)
    return source === undefined ? [] : [{ field: question.column, source }]
  })
}

/**
 * The link columns of a group's child table (the records API judges every one
 * but a one-to-many) that its rows write a key into with no plan to judge it,
 * the group's own link to the record aside, which the server sets. The rows
 * are written with the form's authority (`judgedByForm`), so an unplanned
 * column is answered as an unoffered link: the line held for a road added later.
 */
export const unplannedRepeatLinkColumns = (
  app: App,
  group: RepeatGroupShape,
  rows: readonly Readonly<Record<string, unknown>>[]
): readonly string[] => {
  const planned = new Set(repeatLinkPlans(app, group).map((plan) => plan.field))
  const child = findTableByName(app.tables, group.table)
  return (child?.fields ?? [])
    .filter((field) => field.type === 'relationship' && field.name !== group.link)
    .filter(
      (field) => (field as { readonly relationType?: unknown }).relationType !== 'one-to-many'
    )
    .map((field) => field.name)
    .filter((column) => !planned.has(column))
    .filter((column) => rows.some((row) => submittedKeysOf(row[column]).length > 0))
}

/**
 * The first repeating group one of whose rows names, in a link column, a row
 * the form does not offer the respondent (outside its option source and the
 * column's selection, a row she may not read, or one that does not exist), or
 * `undefined`. Judged before anything is written, all of a group's rows in one
 * read per column.
 */
export const findUnofferedRepeatLink = (input: {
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
    const unplanned = repeatGroupsOf(form).find(
      (group) => unplannedRepeatLinkColumns(app, group, rowsOf(mapped[group.name])).length > 0
    )
    if (unplanned !== undefined) return unplanned.name
    const asked = repeatGroupsOf(form).flatMap((group) => {
      const rows = rowsOf(mapped[group.name])
      return repeatLinkPlans(app, group).flatMap((plan) => {
        const keys = [...new Set(rows.flatMap((row) => submittedKeysOf(row[plan.field])))]
        return keys.length === 0 ? [] : [{ group, plan, keys }]
      })
    })
    const verdicts = yield* Effect.forEach(asked, ({ group, plan, keys }) =>
      offersEveryKey({ app, tableName: group.table, plan, keys }, visitor).pipe(
        Effect.map((offered) => ({ group, offered }))
      )
    )
    return verdicts.find((verdict) => !verdict.offered)?.group.name
  }).pipe(Effect.withSpan('forms.find-unoffered-repeat-link'))
