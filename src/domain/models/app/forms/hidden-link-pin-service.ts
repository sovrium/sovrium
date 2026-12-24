/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Which hidden form fields are pinned, and to what.
 *
 * A form field hidden in the form's own declaration (`hidden: true`) and bound
 * to a `relationship` or a `user` column carries a value the visitor never
 * chose: the server rendered it, from the form's own starting value or from a
 * page that embeds the form with an `inlinePrefill`. Those are the values
 * permission rules are keyed on — whose record, under which row — so the
 * submission accepts only a value the server itself would have rendered there
 * for this submitter, re-derived at submission.
 *
 * This module is the form's pure half: which fields are pinned, the form's own
 * starting value for each, and what any prefill value could put into a link.
 * The pages that embed the form are read by `formEmbeddingPrefills` in the
 * pages model (a page may depend on a form, not the reverse). Resolving a source for one
 * submitter — who they are, which pages they may open, which records those
 * pages read for them — needs the database and lives in the application layer.
 *
 * A starting value read from the address — the query string (`$query.<name>`),
 * in the form's own prefill or a page's `inlinePrefill`, or a page address
 * parameter (`$param.<name>`) — is written by the visitor, so it pins nothing:
 * it admits a record of the linked table the submitter may read, never more.
 */

import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'

/** What one prefill value could put into a hidden link or account. */
export type PinSource =
  /** Itself: a literal id, or several. */
  | { readonly kind: 'literal'; readonly values: readonly string[] }
  /** A property of the signed-in submitter (`$user.<prop>`). */
  | { readonly kind: 'user'; readonly prop: string }
  /** A column of the record the embedding page reads (`$parent.<col>` / `$record.<col>`). */
  | { readonly kind: 'record'; readonly column: string }
  /** The query string, which the visitor writes (`$query.<name>`). */
  | { readonly kind: 'query' }
  /** A parameter of the page address, which the visitor writes too (`$param.<name>`). */
  | { readonly kind: 'param' }
  /** Nothing a link could hold: `$now`, a deeper path, an unknown token, a boolean. */
  | { readonly kind: 'none' }

const RECORD_PREFIXES = ['$parent.', '$record.'] as const

/** A token the visitor writes: the query string, or a named parameter of the page address. */
const addressSource = (value: string): PinSource => {
  if (value.startsWith('$query.')) return { kind: 'query' }
  return value.length > '$param.'.length ? { kind: 'param' } : { kind: 'none' }
}

const classifyToken = (value: string): PinSource => {
  if (value.startsWith('$query.') || value.startsWith('$param.')) return addressSource(value)
  if (value.startsWith('$user.')) {
    const prop = value.slice('$user.'.length)
    return prop === '' || prop.includes('.') ? { kind: 'none' } : { kind: 'user', prop }
  }
  const prefix = RECORD_PREFIXES.find((candidate) => value.startsWith(candidate))
  if (prefix !== undefined) {
    const column = value.slice(prefix.length)
    return column === '' || column.includes('.') ? { kind: 'none' } : { kind: 'record', column }
  }
  return value.startsWith('$') ? { kind: 'none' } : { kind: 'literal', values: [value] }
}

/** Whether `source` is read from the address the visitor writes (`$query`, `$param`). */
export const readsAddress = (source: PinSource): boolean =>
  source.kind === 'query' || source.kind === 'param'

/** Classify one prefill or default value by what it could put into a link. */
export const classifyPinSource = (value: unknown): PinSource => {
  if (typeof value === 'string') return classifyToken(value)
  if (typeof value === 'number') return { kind: 'literal', values: [String(value)] }
  if (Array.isArray(value)) {
    const values = value.filter(
      (item): item is string | number => typeof item === 'string' || typeof item === 'number'
    )
    return { kind: 'literal', values: values.map(String) }
  }
  return { kind: 'none' }
}

/** One pinned field: its column, and the form's own starting value for it. */
export interface PinnedField {
  /** The bound column — the key the submission carries the value under. */
  readonly column: string
  /** The form's own starting value (its `prefill`, else the field's `defaultValue`). */
  readonly formSource: PinSource
  /** The field's own `defaultValue`, which the field always accepts. */
  readonly defaultSource: PinSource
  /**
   * The table a `relationship` column links to, which an address prefill names
   * a record of the submitter may read. Absent when the field lists its own
   * `optionsSource`: the rows that source offers her are the ones she may name.
   */
  readonly relatedTable?: string
}

type FieldShape = {
  readonly kind?: unknown
  readonly column?: unknown
  readonly hidden?: unknown
  readonly defaultValue?: unknown
  readonly optionsSource?: unknown
}

/** A column a pin may hold: its name, and the table it links to when it is a `relationship`. */
interface PinnableColumn {
  readonly column: string
  readonly relatedTable: string | undefined
}

/** The table a link-typed field points at: a `relationship`'s `relatedTable`, none for a `user`. */
const relatedTableOf = (field: object): string | undefined => {
  const { relatedTable } = field as { readonly relatedTable?: unknown }
  return typeof relatedTable === 'string' ? relatedTable : undefined
}

/** The columns of `form` hidden in its own declaration and bound to a link or an account. */
const pinnableColumns = (app: App, form: Form): readonly PinnableColumn[] => {
  const target = app.tables?.find((table) => table.name === form.submitTo.table)
  if (target === undefined) return []
  const linkTyped = new Map(
    target.fields
      .filter((field) => field.type === 'relationship' || field.type === 'user')
      .map((field) => [field.name, relatedTableOf(field)] as const)
  )
  return (form.fields as readonly FieldShape[]).flatMap((field) =>
    field.kind === 'table-field' &&
    field.hidden === true &&
    typeof field.column === 'string' &&
    linkTyped.has(field.column)
      ? [
          {
            column: field.column,
            relatedTable:
              field.optionsSource === undefined ? linkTyped.get(field.column) : undefined,
          },
        ]
      : []
  )
}

/** The `defaultValue` the form declares on the table field bound to `column`. */
const fieldDefault = (form: Form, column: string): unknown =>
  (form.fields as readonly FieldShape[]).find(
    (candidate) => candidate.kind === 'table-field' && candidate.column === column
  )?.defaultValue

/** The form's own starting value for `column`: its `prefill` entry, else the field's default. */
const formStartingValue = (form: Form, column: string): unknown => {
  const { prefill } = form as { readonly prefill?: Readonly<Record<string, unknown>> }
  if (prefill !== undefined && column in prefill) return prefill[column]
  return fieldDefault(form, column)
}

/**
 * The pinned fields of `form`, each with the form's own starting value and the
 * field's default, which is always accepted. The pages that embed the form
 * add their own sources (`formEmbeddingPrefills` in the pages model).
 */
export const pinnedFieldsOf = (app: App, form: Form): readonly PinnedField[] =>
  pinnableColumns(app, form).map(({ column, relatedTable }) => ({
    column,
    formSource: classifyPinSource(formStartingValue(form, column)),
    defaultSource: classifyPinSource(fieldDefault(form, column)),
    ...(relatedTable !== undefined && { relatedTable }),
  }))
