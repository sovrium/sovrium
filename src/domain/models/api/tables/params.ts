/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { optionalField } from '@/domain/kernel/config-parsing/optional-field'

// ============================================================================
// OpenAPI Path Parameter Schemas
// ============================================================================

/**
 * Table ID path parameter
 */
export const tableIdParamSchema = Schema.Struct({
  tableId: Schema.String.annotate({ description: 'Table identifier' }),
})

/**
 * Record ID path parameters (includes tableId)
 */
export const recordIdParamSchema = Schema.Struct({
  tableId: Schema.String.annotate({ description: 'Table identifier' }),
  recordId: Schema.String.annotate({ description: 'Record identifier' }),
})

/**
 * Comment ID path parameters (includes tableId and recordId)
 */
export const commentIdParamSchema = Schema.Struct({
  tableId: Schema.String.annotate({ description: 'Table identifier' }),
  recordId: Schema.String.annotate({ description: 'Record identifier' }),
  commentId: Schema.String.annotate({ description: 'Comment identifier' }),
})

/**
 * View ID path parameters (includes tableId)
 */
export const viewIdParamSchema = Schema.Struct({
  tableId: Schema.String.annotate({ description: 'Table identifier' }),
  viewId: Schema.String.annotate({ description: 'View identifier' }),
})

// ============================================================================
// Config-Driven (Expanded) Path Parameter Schemas
// ============================================================================
// Used by config-driven OpenAPI routes where the table is baked into the
// concrete path (e.g. /api/tables/contacts/records/{recordId}), so `tableId`
// is NOT a variable path parameter and must be omitted from the params schema.

/**
 * Record ID path parameter (tableId is concrete in the expanded path)
 *
 * Effect Schema (see the migration note at the foot of this file). Consumed by
 * the OpenAPI document via `effectParameters(..., 'path')`.
 */
export const recordOnlyParamSchema = Schema.Struct({
  recordId: Schema.String.annotate({ description: 'Record identifier' }),
})

/**
 * Comment ID path parameters (tableId is concrete in the expanded path)
 */
export const commentOnlyParamSchema = Schema.Struct({
  recordId: Schema.String.annotate({ description: 'Record identifier' }),
  commentId: Schema.String.annotate({ description: 'Comment identifier' }),
})

/**
 * View ID path parameter (tableId is concrete in the expanded path)
 */
export const viewOnlyParamSchema = Schema.Struct({
  viewId: Schema.String.annotate({ description: 'View identifier' }),
})

// ============================================================================
// OpenAPI Query Parameter Schemas
// ============================================================================

/** Optional query string with a description. Annotate BEFORE any check. */
export const queryString = (description: string) =>
  optionalField(Schema.String.annotate({ description }))

/** The `lang` parameter of a records read: the one description the list and the record share. */
const LANG_PARAM_DESCRIPTION =
  'Language of the values of translatable fields: a declared language code such as `fr`, or `*` for every language. With a code, each translatable field is returned as one string in that language, falling back to `languages.fallback` then `languages.default` when it has no value there; without the parameter, the `Accept-Language` header picks the language, then `languages.default`. With `*`, each translatable field is returned as its whole map from language code to text. A code the app does not declare is ignored'

/** The `expand` parameter of a records read: the one description the list and the record share. */
const EXPAND_PARAM_DESCRIPTION =
  "Comma-separated relationship fields to embed under `_expanded`, each read under its related table's own read rules: a record, `null` or a list of at most 100 records per field, one level deep. At most 10 distinct names; more is refused with `400`. One read embeds at most 1,000 records of one related table through links to many: past that, the later lists into that table are cut, in the order of the page, while `fields` still lists every id. A name that is not a relationship the caller may read, or that reaches a table she may not read, is ignored"

/**
 * List records query parameters
 *
 * Every member goes through `optionalField`, NOT a bare `Schema.optionalKey`.
 * `optionalKey` alone rejects a PRESENT key holding `undefined`, which is
 * exactly how these params arrive: the route builds an explicit allow-list
 * object with every key present, because Hono drops an undeclared query param
 * silently. `optionalField` restores Zod's three accepted inputs and keeps the
 * documented contract unwidened — see its own file for how the `undefined`
 * branch is kept out of the emitted document.
 */
export const listRecordsQuerySchema = Schema.Struct({
  page: queryString('Page number (1-indexed)'),
  limit: queryString('Items per page'),
  sort: queryString('Sort expression (e.g. "field:asc,field2:desc")'),
  order: optionalField(Schema.Literals(['asc', 'desc']).annotate({ description: 'Sort order' })),
  q: queryString('Search query'),
  fields: queryString('Comma-separated field names to include'),
  envelope: optionalField(
    Schema.Literals(['full', 'lean']).annotate({
      description:
        "How much of each record's envelope to answer. `full` (the default) answers `id`, `createdAt`, `updatedAt` and the authorship keys whatever `fields` names; `lean` answers `id`, the user fields `fields` names, and of `createdAt`, `updatedAt`, `createdBy` and `updatedBy` only those `fields` names.",
    })
  ),
  format: optionalField(
    Schema.Literals(['raw', 'display']).annotate({ description: 'Field value format' })
  ),
  timezone: queryString('IANA timezone for date formatting'),
  includeDeleted: queryString('Set to "true" to include soft-deleted records'),
  deleted: queryString('Set to "true" to list only soft-deleted records (trash view)'),
  filter: queryString(
    'Filter expression: a JSON condition tree, `{"and":[…]}` or `{"or":[…]}`, whose leaves are `{"field","operator","value"}`. Operators: equals, notEquals, greaterThan, lessThan, greaterThanOrEqual, lessThanOrEqual, contains, startsWith, endsWith, in, notIn, between (value `[low, high]`, both ends included), and isNull, isNotNull, isEmpty, isNotEmpty, isTrue, isFalse, which take no value. `field:value` is short for one equals condition'
  ),
  aggregate: queryString('JSON aggregate parameters'),
  groupBy: queryString(
    'Field name to group records by, or a comma-separated list of fields for nested levels (outermost first). Each named field is permission-checked'
  ),
  lang: queryString(LANG_PARAM_DESCRIPTION),
  listBody: queryString(
    'A field to prepare as a list row draws it, on each record under `_listBody`. Read only when the field is the body of a list over the table in the config and the caller reads it whole; otherwise ignored'
  ),
  expand: queryString(EXPAND_PARAM_DESCRIPTION),
  labels: queryString(
    'Comma-separated `field:relatedField` pairs. Adds, under `_display`, the label of a relationship field read from a field of the related table; the stored key is unchanged. A pair naming no relationship, or a field the related table lacks, is ignored, and a label is returned only if the caller may read that field'
  ),
  offeredFor: queryString(
    "`<table>.<field>`, a link to this table that declares a `selection`: lists only the records that link offers the caller, ordered by the selection's view unless `sort` is sent, `filter` and `q` narrowing within them. Answers 404, the same body whatever the reason, for a table that does not exist or that the caller may not read, a field that is not such a link, a link with no selection, a link the caller may not write, and a `recordId` the caller may not read"
  ),
  recordId: queryString(
    'With `offeredFor`: the record being edited, whose values the selection reads as `$record.<field>` (as the caller reads them) where `values` does not give them'
  ),
  values: queryString(
    "With `offeredFor`: a JSON object of the record's values typed so far, read as `$record.<field>` before the record `recordId` names. Anything but a JSON object answers 400"
  ),
})

/**
 * Get one record query parameters: its value format, wall clock, trash
 * visibility, the language of its translatable fields, and the related records
 * it embeds.
 */
export const getRecordQuerySchema = Schema.Struct({
  format: queryString('Field value format: `display` adds formatted values'),
  timezone: queryString('IANA timezone for date formatting'),
  includeDeleted: queryString('Set to "true" to read a soft-deleted record'),
  lang: queryString(LANG_PARAM_DESCRIPTION),
  expand: queryString(EXPAND_PARAM_DESCRIPTION),
})

/** The list's parameters a view's read takes: all but a link's offered records and `expand`. */
const {
  expand: _expand,
  offeredFor: _offeredFor,
  recordId: _recordId,
  values: _values,
  ...viewListFields
} = listRecordsQuerySchema.fields

/**
 * Query parameters of a view's records read: the list's, and a ratio's two
 * sides counted over every row the view returns.
 */
export const viewRecordsQuerySchema = Schema.Struct({
  // A view's read lists the view: the offered records of a link are the records list's.
  ...viewListFields,
  numerator: queryString(
    'With denominator, asks for a ratio: a filter expression, in the grammar `filter` takes, that a row the view returns must also meet to be counted above the line. Sent without denominator, the read answers 400'
  ),
  denominator: queryString(
    'With numerator, asks for a ratio: a filter expression, in the grammar `filter` takes, that a row the view returns must also meet to be counted below the line. Sent without numerator, the read answers 400'
  ),
})

// ============================================================================
// Request Body Schemas
// ============================================================================

/**
 * Create/update comment request body
 *
 * The length bounds are `Schema.check`, which Effect emits as an `allOf`
 * branch; `effectSchema` folds the single branch back onto the node so the
 * served document keeps the flat `{ type, minLength, maxLength }` shape Zod
 * produced.
 */
export const commentBodySchema = Schema.Struct({
  content: Schema.String.annotate({ description: 'Comment text' }).pipe(
    Schema.check(Schema.isMinLength(1), Schema.isMaxLength(10_000))
  ),
})
