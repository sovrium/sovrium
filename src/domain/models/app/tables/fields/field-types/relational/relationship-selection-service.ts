/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The pure half of a link's `selection`: which records a relationship field
 * offers. The write check and the picker both read it, so a `$record.<field>`
 * reference means the same thing on the server and in the browser.
 */

/** A filter node in the view filter grammar. */
export type SelectionFilterNode =
  | { readonly field: string; readonly operator: string; readonly value?: unknown }
  | { readonly and: readonly SelectionFilterNode[] }
  | { readonly or: readonly SelectionFilterNode[] }

/** A field's `selection`, as declared. */
export interface LinkSelection {
  readonly view?: string
  readonly filter?: SelectionFilterNode
}

/** The prefix naming a field of the record being written. */
const RECORD_PREFIX = '$record.'

const isNode = (value: unknown): value is SelectionFilterNode =>
  typeof value === 'object' &&
  value !== null &&
  ('field' in value || 'and' in value || 'or' in value)

/** The `selection` a relationship field declares, or `undefined`. */
export const selectionOf = (field: unknown): LinkSelection | undefined => {
  if (typeof field !== 'object' || field === null) return undefined
  const { selection } = field as { readonly selection?: unknown }
  if (typeof selection !== 'object' || selection === null) return undefined
  const { view, filter } = selection as { readonly view?: unknown; readonly filter?: unknown }
  return {
    ...(typeof view === 'string' ? { view } : {}),
    ...(isNode(filter) ? { filter } : {}),
  }
}

/** The field a `$record.<field>` value names, or `undefined` for any other value. */
export const recordReferenceOf = (value: unknown): string | undefined =>
  typeof value === 'string' &&
  value.startsWith(RECORD_PREFIX) &&
  value.length > RECORD_PREFIX.length
    ? value.slice(RECORD_PREFIX.length)
    : undefined

/** Every condition of a filter tree, in order. */
const conditionsOf = (
  node: SelectionFilterNode
): readonly Extract<SelectionFilterNode, { readonly field: string }>[] => {
  if ('and' in node) return node.and.flatMap(conditionsOf)
  if ('or' in node) return node.or.flatMap(conditionsOf)
  return [node]
}

/** The related table's fields a filter compares, in order, without repeats. */
export const comparedFieldNames = (filter: unknown): readonly string[] =>
  isNode(filter) ? [...new Set(conditionsOf(filter).map((condition) => condition.field))] : []

/** The fields of the record being written a filter reads as `$record.<field>`, without repeats. */
export const recordFieldNames = (filter: unknown): readonly string[] =>
  isNode(filter)
    ? [
        ...new Set(
          conditionsOf(filter).flatMap((condition) => {
            const name = recordReferenceOf(condition.value)
            return name === undefined ? [] : [name]
          })
        ),
      ]
    : []

/** The field types whose value a filter compares as a number: a link's key, or a number. */
const NUMERIC_TYPES: ReadonlySet<string> = new Set([
  'relationship',
  'integer',
  'number',
  'decimal',
  'currency',
  'percentage',
  'rating',
  'autonumber',
])

/** A finite number written as text, as a form or a query string sends one. */
const NUMBER_TEXT = /^-?\d{1,15}(\.\d{1,15})?$/

/** Whether a record value is blank: nothing a filter could compare with. */
const isBlank = (value: unknown): boolean =>
  value === undefined ||
  value === null ||
  value === '' ||
  (Array.isArray(value) && value.length === 0)

/** A record value as a filter compares it, typed by its field: a number sent as text reads as one. */
const comparedValue = (value: unknown, type: string | undefined): unknown => {
  const numeric = type !== undefined && NUMERIC_TYPES.has(type)
  return numeric && typeof value === 'string' && NUMBER_TEXT.test(value) ? Number(value) : value
}

/** A group no record meets: what a condition on a blank record value becomes. */
const MATCHES_NO_RECORD: SelectionFilterNode = { or: [] }

/**
 * The filter with every `$record.<field>` value replaced by that field of
 * `row`, the record as the write leaves it (or the draft a picker edits),
 * typed by `typeOf` (the field's declared type). A condition on a field the
 * row leaves blank matches no record, as a comparison with no value does.
 * The value stays a value: it is bound as a parameter where the filter is
 * compiled, never written into the query.
 */
export const withRecordValues = (
  filter: SelectionFilterNode,
  row: Readonly<Record<string, unknown>>,
  typeOf: (field: string) => string | undefined = () => undefined
): SelectionFilterNode => {
  if ('and' in filter) {
    return { and: filter.and.map((child) => withRecordValues(child, row, typeOf)) }
  }
  if ('or' in filter) return { or: filter.or.map((child) => withRecordValues(child, row, typeOf)) }
  const name = recordReferenceOf(filter.value)
  if (name === undefined) return filter
  const value = row[name]
  return isBlank(value)
    ? MATCHES_NO_RECORD
    : { ...filter, value: comparedValue(value, typeOf(name)) }
}

/** How a selection names the signed-in person: `$currentUser`, read as her id. */
const CURRENT_USER = '$currentUser'

/** A value with a bare `$currentUser` (alone or in a list) spelled as her id. */
const spelledValue = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(spelledValue)
  return value === CURRENT_USER ? `${CURRENT_USER}.id` : value
}

/** Whether a value names the signed-in person herself: `$currentUser` or its id, alone or in a list. */
const namesThePerson = (value: unknown): boolean =>
  Array.isArray(value)
    ? value.some(namesThePerson)
    : value === CURRENT_USER || value === `${CURRENT_USER}.id`

/** The related table's fields a filter compares with the signed-in person, without repeats. */
export const currentUserFieldNames = (filter: unknown): readonly string[] =>
  isNode(filter)
    ? [
        ...new Set(
          conditionsOf(filter)
            .filter((condition) => namesThePerson(condition.value))
            .map((condition) => condition.field)
        ),
      ]
    : []

/**
 * The filter with every bare `$currentUser` value read as the signed-in
 * person's id (`$currentUser.id`), the spelling every filter of the engine
 * resolves: a selection compares a link's people, or its owner, with her.
 */
export const withCurrentUserAsId = (filter: SelectionFilterNode): SelectionFilterNode => {
  if ('and' in filter) return { and: filter.and.map(withCurrentUserAsId) }
  if ('or' in filter) return { or: filter.or.map(withCurrentUserAsId) }
  return filter.value === undefined ? filter : { ...filter, value: spelledValue(filter.value) }
}

/**
 * The keys a write ADDS to a link: those it names that the record does not
 * already hold. A key held already is not judged again, so a record keeps a
 * link whose target has since left the selection, and saving it again adds
 * nothing.
 */
export const addedKeys = (named: readonly string[], held: readonly string[]): readonly string[] => {
  const holds = new Set(held)
  return [...new Set(named)].filter((key) => !holds.has(key))
}

/**
 * What a page carries of a link's selection, and nothing more: the
 * offered-records read its picker asks (`<table>.<field>`), and the record's own
 * fields the selection reads as `$record.<field>`, so the picker reads again
 * when one changes. Never the view, the filter, its values or a `$currentUser`.
 */
export interface LinkSelectionMeta {
  readonly offeredFor: string
  readonly reads: readonly string[]
}

/** The selection meta of `field` of `tableName`, or `undefined` for a link without one. */
export const selectionMetaOf = (
  tableName: string,
  field: Readonly<Record<string, unknown>> | undefined
): LinkSelectionMeta | undefined => {
  if (field?.['type'] !== 'relationship' || field['relationType'] === 'one-to-many')
    return undefined
  const selection = selectionOf(field)
  if (selection === undefined || (selection.view === undefined && selection.filter === undefined))
    return undefined
  return {
    offeredFor: `${tableName}.${String(field['name'])}`,
    reads: recordFieldNames(selection.filter),
  }
}

/** `{ selection }` with the meta of `field` of `tableName`, or nothing for a link without one. */
export const selectionEntryOf = (
  tableName: string,
  field: Readonly<Record<string, unknown>> | undefined
): { readonly selection?: LinkSelectionMeta } => {
  const selection = selectionMetaOf(tableName, field)
  return selection === undefined ? {} : { selection }
}
