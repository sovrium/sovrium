/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A link's `selection` when a hosted form writes the link, checked when the
 * config is read (`validateAppDeclarations`), so `sovrium validate` and
 * `sovrium start` refuse the same config with the same sentence.
 *
 * A form draws its choices with its own authority and publishes them to
 * everyone who may open it, so a form that writes a link with a selection is
 * one more writer of it, held to the bound a form's published choices already
 * hold (`form-option-source-validation.ts`): no field the view's filter or its
 * sort or the selection's filter names may be withheld by a field read rule
 * (an entry whose `read` is other than `all`), hidden from a signed-in role by
 * the built-in default read rules, write-only or masked. Beyond that bound:
 *
 * - a selection reading the record (`$record.<field>`) is refused: a form's
 *   choices are drawn before its answers are typed;
 * - a selection reading the signed-in person (`$currentUser`) is refused on a
 *   form anyone may open: nobody is signed in to read it by.
 *
 * A form writes a link through a question bound to it: a top-level question on
 * the form's own table (which also edits it when the form takes edits after
 * sending), a question `submitTo.mapping` files into it, or a repeating
 * group's question on its child table.
 */

import { valueNamesCurrentUser } from './current-user-mention'
import { formWithholdsColumn, isPublicForm } from './forms/form-option-source-validation'
import { maskedFieldsFor } from './tables/data-protection-service'
import {
  comparedFieldNames,
  recordFieldNames,
  selectionOf,
  type LinkSelection,
} from './tables/fields/field-types/relational/relationship-selection-service'
import {
  readClause,
  viewSortFieldNames,
} from './tables/fields/field-types/relational/relationship-selection-validation'
import { findViewByKey } from './tables/views/view-read-service'
import type { App } from '@/domain/models/app'

type AppTable = NonNullable<App['tables']>[number]

/** A form, as this rule reads it. */
interface LooseForm {
  readonly name: string
  readonly submitTo?: {
    readonly table?: string
    readonly mapping?: Readonly<Record<string, string>>
  }
  readonly access?: { readonly require?: unknown }
  readonly fields?: ReadonlyArray<{
    readonly kind?: string
    readonly column?: string
    readonly name?: string
    readonly table?: string
    readonly fields?: ReadonlyArray<{ readonly kind?: string; readonly column?: string }>
  }>
}

/**
 * Whether a top-level question of `form` writes `column` of its own table:
 * bound to it, or filed into it by `submitTo.mapping` (a table-bound question
 * under its column, any other under its name).
 */
const topLevelWrites = (form: LooseForm, column: string): boolean => {
  const mapping = form.submitTo?.mapping ?? {}
  return (form.fields ?? []).some((field) => {
    if (field.kind === 'table-field' && field.column !== undefined) {
      return field.column === column || mapping[field.column] === column
    }
    return field.kind !== 'repeat' && field.name !== undefined && mapping[field.name] === column
  })
}

/** Whether `form` asks a question writing `column` of `tableName`, at the top or in a group. */
const writesColumn = (form: LooseForm, tableName: string, column: string): boolean =>
  (form.submitTo?.table === tableName && topLevelWrites(form, column)) ||
  (form.fields ?? []).some(
    (field) =>
      field.kind === 'repeat' &&
      field.table === tableName &&
      (field.fields ?? []).some(
        (question) => question.kind === 'table-field' && question.column === column
      )
  )

/** How a form's published choices read `name` of `table`: whole, or withheld (masked or not at all). */
const formReadOf = (
  app: App,
  form: LooseForm,
  table: AppTable,
  name: string
): 'unreadable' | 'masked' | 'whole' => {
  if (formWithholdsColumn(form as never, (app.tables ?? []) as never, table.name, name)) {
    return 'unreadable'
  }
  return maskedFieldsFor(table, { isAdmin: false, roles: [] }).has(name) ? 'masked' : 'whole'
}

/** Whether a selection's filter, or its view's, compares a field with the signed-in person. */
const readsCurrentUser = (filter: unknown): boolean => {
  if (typeof filter !== 'object' || filter === null) return false
  if (Array.isArray(filter)) return filter.some(readsCurrentUser)
  const node = filter as Readonly<Record<string, unknown>>
  if ('field' in node) return valueNamesCurrentUser(node['value'])
  return readsCurrentUser(node['and']) || readsCurrentUser(node['or'])
}

/** One link with a selection, and the view it names. */
interface SelectedLink {
  readonly table: AppTable
  readonly field: string
  readonly related: AppTable
  readonly selection: LinkSelection
  readonly view:
    { readonly filters?: unknown; readonly sorts?: readonly { field: string }[] } | undefined
}

/** The first field among `names` of `table` the form does not read whole, and how it reads it. */
const firstWithheld = (app: App, form: LooseForm, table: AppTable, names: readonly string[]) =>
  names
    .map((name) => ({ name, read: formReadOf(app, form, table, name) }))
    .find(
      (entry): entry is { readonly name: string; readonly read: 'unreadable' | 'masked' } =>
        entry.read !== 'whole'
    )

/** Why `form`, which writes `link`, may not write it with its selection; `undefined` when it may. */
const formRefusal = (app: App, form: LooseForm, link: SelectedLink): string | undefined => {
  const { table, field, related, selection, view } = link
  const where = `${table.name}.${field}`
  const who = `form "${form.name}"`
  const [own] = recordFieldNames(selection.filter)
  if (own !== undefined) {
    return `${where}: selection reads $record.${own}, and ${who} writes this link: a form's choices are drawn before its answers are typed`
  }
  const publicForm = isPublicForm(form as never)
  if (publicForm && (readsCurrentUser(selection.filter) || readsCurrentUser(view?.filters))) {
    return `${where}: selection reads $currentUser, and ${who} writes this link without access.require: nobody is signed in to read it by`
  }
  const compared = [
    ...new Set([...comparedFieldNames(view?.filters), ...comparedFieldNames(selection.filter)]),
  ]
  const hidden = firstWithheld(app, form, related, compared)
  if (hidden !== undefined) {
    return `${where}: selection compares "${related.name}.${hidden.name}", which ${who} may write this link ${readClause(hidden.read)}`
  }
  const sorted = firstWithheld(app, form, related, viewSortFieldNames(view))
  if (sorted !== undefined) {
    return `${where}: selection.view "${selection.view ?? ''}" sorts by "${related.name}.${sorted.name}", which ${who} may write this link ${readClause(sorted.read)}`
  }
  return undefined
}

/** Every link with a selection whose related table and view resolve. */
const selectedLinksOf = (app: App): readonly SelectedLink[] =>
  (app.tables ?? []).flatMap((table) =>
    table.fields.flatMap((field) => {
      const loose = field as { readonly relatedTable?: unknown; readonly relationType?: unknown }
      const selection = selectionOf(field)
      if (field.type !== 'relationship' || selection === undefined) return []
      if (loose.relationType === 'one-to-many') return []
      const related = app.tables?.find((candidate) => candidate.name === loose.relatedTable)
      if (related === undefined) return []
      const view =
        selection.view === undefined ? undefined : findViewByKey(related.views, selection.view)
      return [{ table, field: field.name, related, selection, view }]
    })
  )

/**
 * Every form writing a link with a selection reads every field the choices
 * depend on whole, and the selection reads nothing a form cannot know. The
 * first refusal, links in declaration order, then forms.
 */
export const validateLinkSelectionForms = (app: {
  readonly tables?: unknown
  readonly forms?: unknown
}): true | string => {
  const full = app as App
  const forms = (full.forms ?? []) as readonly LooseForm[]
  if (forms.length === 0) return true
  const refusal = selectedLinksOf(full)
    .flatMap((link) =>
      forms
        .filter((form) => writesColumn(form, link.table.name, link.field))
        .map((form) => formRefusal(full, form, link))
    )
    .find((verdict): verdict is string => verdict !== undefined)
  return refusal ?? true
}
