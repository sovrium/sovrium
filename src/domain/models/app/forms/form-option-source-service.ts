/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The pure half of "choices read from a table" on a hosted form: which fields
 * read a table, what query each one runs, and how the rows become choices.
 *
 * The read itself happens in the application layer (the form route) or the
 * page renderer (an embedded `formRef`); both call {@link optionSourceQuery}
 * and {@link rowsToOptions} so a form offers the same choices wherever it is
 * served. The query projects ONLY the two named columns — the rest of a row
 * has no destination on the page and must not travel (S4) — and reads live
 * rows only, so a soft-deleted row is never offered.
 *
 * The shapes are structural, like the rest of the forms helpers, so this
 * module takes no `tables` import (feature isolation).
 */

import {
  SELECT_OPTION_SOURCE_DEFAULT_LIMIT,
  SELECT_OPTION_SOURCE_DEFAULT_VALUE_FIELD,
  type SelectOptionSource,
} from '../table-option-source'
import { lookupDefaultPlans } from './form-lookup-default-service'

/** One resolved choice: the value stored, and the text shown. */
export interface FormOptionItem {
  readonly value: string
  readonly label: string
}

/**
 * Resolved choices for one render, keyed by the field's submit identifier
 * (`column` for a table-bound field, `name` for a standalone one).
 */
export type FormOptionSets = Readonly<Record<string, ReadonlyArray<FormOptionItem>>>

/** A field that reads its choices from a table, and the source it reads. */
export interface FormOptionSourcePlan {
  readonly field: string
  readonly source: SelectOptionSource
}

/** The read a plan runs: one table, two columns, bounded, live rows only. */
export interface OptionSourceQuery {
  readonly table: string
  readonly options: {
    readonly fields: readonly string[]
    readonly filter?: SelectOptionSource['filter']
    readonly sort?: SelectOptionSource['sort']
    readonly pageSize: number
    readonly liveOnly: true
  }
}

interface FieldShape {
  readonly kind: string
  readonly name?: string
  readonly column?: string
  readonly hidden?: boolean
  readonly optionsSource?: SelectOptionSource
}

interface ColumnShape {
  readonly name: string
  readonly type?: string
  readonly relatedTable?: string
  readonly displayField?: string
  readonly candidates?: unknown
}

interface TableShape {
  readonly name: string
  readonly fields?: ReadonlyArray<ColumnShape>
}

interface FormShape {
  readonly submitTo: { readonly table?: string }
  readonly fields: ReadonlyArray<FieldShape>
}

/**
 * Hard ceiling on one choice list, mirroring the schema's `limit` bound. The
 * list is served inside the page, so it stays bounded even for a config that
 * reached here without being decoded.
 */
const MAX_OPTIONS = 1000

/**
 * The source a `relationship` column offers when the field names none: the
 * related table's rows, labelled by the column's `displayField`, valued by
 * the row id. `undefined` when the column declares no `displayField` — the
 * boot refuses a visible field in that state, so only a hidden one reaches
 * here without a source.
 */
export const relationshipDefaultSource = (
  column: Readonly<ColumnShape>
): SelectOptionSource | undefined => {
  if (column.type !== 'relationship') return undefined
  if (typeof column.relatedTable !== 'string' || typeof column.displayField !== 'string') {
    return undefined
  }
  return {
    table: column.relatedTable,
    displayField: column.displayField,
    valueField: SELECT_OPTION_SOURCE_DEFAULT_VALUE_FIELD,
  }
}

/**
 * The source ONE field reads its choices from, or `undefined` when its choices
 * are written in the config (or it offers none). A standalone field reads its
 * own `optionsSource`; a table-bound field over a `relationship` column reads
 * its override, else the column's default.
 */
export const fieldOptionSource = (
  field: Readonly<FieldShape>,
  column: Readonly<ColumnShape> | undefined
): SelectOptionSource | undefined => {
  if (field.kind === 'standalone') return field.optionsSource
  if (field.kind !== 'table-field' || column?.type !== 'relationship') return undefined
  return field.optionsSource ?? relationshipDefaultSource(column)
}

/** One plan per field `sourceOf` gives a source, keyed by its submit identifier. */
const planFormSources = (
  form: Readonly<FormShape>,
  tables: ReadonlyArray<TableShape>,
  sourceOf: (
    field: Readonly<FieldShape>,
    column: Readonly<ColumnShape> | undefined
  ) => SelectOptionSource | undefined
): readonly FormOptionSourcePlan[] => {
  const target = tables.find((table) => table.name === form.submitTo.table)
  return form.fields.flatMap((field) => {
    const id = field.kind === 'table-field' ? field.column : field.name
    if (id === undefined) return []
    const column =
      field.kind === 'table-field'
        ? target?.fields?.find((candidate) => candidate.name === field.column)
        : undefined
    const source = sourceOf(field, column)
    return source === undefined ? [] : [{ field: id, source }]
  })
}

/**
 * Every field of `form` whose choices come from a table. A config-hidden field
 * is skipped: it renders a hidden input carrying its prefill, never a choice
 * list, so reading its table would be a query for nothing. Every lookup
 * default is read too, hidden or not: it is the one choice the field starts on
 * (`form-lookup-default-service.ts`).
 */
export const collectFormOptionSources = (
  form: Readonly<FormShape>,
  tables: ReadonlyArray<TableShape>
): readonly FormOptionSourcePlan[] => [
  ...planFormSources(form, tables, (field, column) =>
    field.hidden === true ? undefined : fieldOptionSource(field, column)
  ),
  ...lookupDefaultPlans(form),
]

/** The related table's rows, named and valued by id — a hidden link's fallback. */
const relatedRowsById = (
  column: Readonly<ColumnShape> | undefined
): SelectOptionSource | undefined =>
  column?.type === 'relationship' && typeof column.relatedTable === 'string'
    ? {
        table: column.relatedTable,
        displayField: SELECT_OPTION_SOURCE_DEFAULT_VALUE_FIELD,
        valueField: SELECT_OPTION_SOURCE_DEFAULT_VALUE_FIELD,
      }
    : undefined

/**
 * The rows every field of `form` may name on SUBMISSION, under its submit
 * identifier. A visible field may name what it offers
 * ({@link collectFormOptionSources}). A config-hidden field draws no list yet
 * still posts a value — a prefill carried in a hidden input, which the
 * submitter can change — so it is judged by the set it WOULD offer: its
 * `optionsSource`, else its relationship column's rows. A hidden relationship
 * column with no `displayField` has no label to draw, only keys, so its rows
 * are named by id.
 */
export const collectSubmittableSources = (
  form: Readonly<FormShape>,
  tables: ReadonlyArray<TableShape>
): readonly FormOptionSourcePlan[] =>
  planFormSources(form, tables, (field, column) =>
    field.hidden === true
      ? (fieldOptionSource(field, column) ?? relatedRowsById(column))
      : fieldOptionSource(field, column)
  )

/**
 * The most accounts one `user` picker offers. The list is served inside the
 * page, so it stays bounded whatever the size of the account directory; an
 * account past the bound is not offered.
 */
export const MAX_ACCOUNT_CHOICES = 500

/**
 * The submit identifiers of the visible fields of `form` bound to a `user`
 * column — the fields whose choices are the app's accounts. A config-hidden
 * field carries its prefill in a hidden input and offers no choice.
 */
export const collectFormUserColumns = (
  form: Readonly<FormShape>,
  tables: ReadonlyArray<TableShape>
): readonly string[] => {
  const target = tables.find((table) => table.name === form.submitTo.table)
  return form.fields.flatMap((field) => {
    if (field.kind !== 'table-field' || field.hidden === true || field.column === undefined) {
      return []
    }
    const column = target?.fields?.find((candidate) => candidate.name === field.column)
    return column?.type === 'user' ? [field.column] : []
  })
}

/** The roles a `user` column's `candidates` names, read structurally; none when it names none. */
const candidateRolesOfColumn = (column: ColumnShape | undefined): readonly string[] => {
  const { candidates } = column ?? {}
  if (typeof candidates !== 'object' || candidates === null) return []
  const { roles } = candidates as { readonly roles?: unknown }
  return Array.isArray(roles)
    ? roles.filter((role): role is string => typeof role === 'string')
    : []
}

/**
 * The candidate roles of each visible `user` field of `form` whose column
 * names them (`candidates`), keyed by the field's submit identifier: the
 * fields whose picker offers only the accounts holding one of those roles.
 */
export const collectFormUserColumnRoles = (
  form: Readonly<FormShape>,
  tables: ReadonlyArray<TableShape>
): ReadonlyMap<string, readonly string[]> => {
  const target = tables.find((table) => table.name === form.submitTo.table)
  return new Map(
    collectFormUserColumns(form, tables).flatMap((column) => {
      const roles = candidateRolesOfColumn(
        target?.fields?.find((candidate) => candidate.name === column)
      )
      return roles.length === 0 ? [] : [[column, roles] as const]
    })
  )
}

/** One account a `user` picker may offer, with the stored role its candidates are judged by. */
export interface AccountChoice extends FormOptionItem {
  readonly role?: string | undefined
}

/** One account as the directory read answers it: its id, its label and its stored role. */
export interface AccountChoiceRow {
  readonly id: string
  readonly label: string
  readonly role?: string
}

/** One candidate role list as a key, its order and repeats aside; `''` for the whole directory. */
const roleListKey = (list: readonly string[] | undefined): string =>
  list === undefined ? '' : `=${[...new Set(list)].toSorted().join('\u0000')}`

/**
 * The account reads the `user` fields of a form need, each a candidate role
 * list or `undefined` (the whole directory): one per distinct list, so a
 * field's candidates are read narrowed in the query and never cut off by the
 * cap the other accounts fill.
 */
export const accountChoiceReads = (
  columns: readonly string[],
  roles: ReadonlyMap<string, readonly string[]>
): readonly (readonly string[] | undefined)[] => {
  const lists = columns.map((column) => roles.get(column))
  const keys = lists.map(roleListKey)
  return lists.filter((_, index) => keys.indexOf(keys[index] ?? '') === index)
}

/** The accounts of several reads, each once, ordered by label as one read orders them. */
export const mergeAccountChoices = (
  reads: readonly (readonly AccountChoiceRow[])[]
): readonly AccountChoiceRow[] =>
  [...new Map(reads.flat().map((row) => [row.id, row] as const)).values()].toSorted((a, b) =>
    a.label.localeCompare(b.label)
  )

/**
 * The choice sets of `columns`, from the account reads a render makes
 * ({@link accountChoiceReads}): every column offered the same `accounts`,
 * except a column with candidate `roles`, offered only the accounts holding
 * one of them. No role leaves in a choice.
 */
export const accountChoiceSets = (
  columns: readonly string[],
  accounts: readonly AccountChoice[],
  roles: ReadonlyMap<string, readonly string[]> = new Map()
): FormOptionSets =>
  Object.fromEntries(
    columns.map((column) => {
      const allowed = roles.get(column)
      const offered = accounts.filter(
        (account) =>
          allowed === undefined || (account.role !== undefined && allowed.includes(account.role))
      )
      return [column, offered.map(({ value, label }) => ({ value, label }))]
    })
  )

/** The `valueField` a source stores — its own, or the row id. */
export const sourceValueField = (source: Readonly<SelectOptionSource>): string =>
  source.valueField ?? SELECT_OPTION_SOURCE_DEFAULT_VALUE_FIELD

/**
 * The read one source runs. `filter` is passed through as written: a
 * `$currentUser` reference is the caller's to resolve (it knows the session),
 * and a caller that cannot resolve one must not run the read at all.
 */
export const optionSourceQuery = (source: Readonly<SelectOptionSource>): OptionSourceQuery => {
  const valueField = sourceValueField(source)
  return {
    table: source.table,
    options: {
      fields: [...new Set([valueField, source.displayField])],
      ...(source.filter !== undefined && source.filter.length > 0 ? { filter: source.filter } : {}),
      ...(source.sort !== undefined ? { sort: source.sort } : {}),
      pageSize: Math.min(source.limit ?? SELECT_OPTION_SOURCE_DEFAULT_LIMIT, MAX_OPTIONS),
      liveOnly: true,
    },
  }
}

/**
 * Project one row into a choice.
 *
 * A row whose label or value is nullish is DROPPED rather than rendered as an
 * empty choice: a blank row in a dropdown is a control the user cannot reason
 * about, and `String(null)` would paint the literal text `null`.
 */
export const toOption = (
  row: Readonly<Record<string, unknown>>,
  displayField: string,
  valueField: string
): FormOptionItem | undefined => {
  const label = row[displayField]
  const value = row[valueField]
  if (label === null || label === undefined) return undefined
  if (value === null || value === undefined) return undefined
  return { label: String(label), value: String(value) }
}

/** Project the rows a source read into its choices, in the order they came. */
export const rowsToOptions = (
  rows: ReadonlyArray<Readonly<Record<string, unknown>>>,
  source: Readonly<SelectOptionSource>
): readonly FormOptionItem[] => {
  const valueField = sourceValueField(source)
  return rows
    .map((row) => toOption(row, source.displayField, valueField))
    .filter((option): option is FormOptionItem => option !== undefined)
}
