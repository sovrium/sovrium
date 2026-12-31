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

/** The `organization` parameter of a records read: whose records it lists. */
const ORGANIZATION_PARAM_DESCRIPTION =
  'On a table whose records belong to customer organisations, for a caller who reads those of every organisation: the id of the one whose records are listed, or `erased` for the records kept by law of every erased one. An id of none lists no record. For any other caller, and on any other table, it changes nothing'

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
  sort: queryString(
    'Sort expression (e.g. "field:asc,field2:desc"). At most 10 fields, each once.'
  ),
  order: optionalField(Schema.Literals(['asc', 'desc']).annotate({ description: 'Sort order' })),
  q: queryString('Search query. At most 500 characters.'),
  fields: queryString('Comma-separated field names to include. At most 200 names, each once.'),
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
    'Filter expression: a JSON condition tree, `{"and":[…]}` or `{"or":[…]}`, whose leaves are `{"field","operator","value"}`. Operators: equals, notEquals, greaterThan, lessThan, greaterThanOrEqual, lessThanOrEqual, contains, startsWith, endsWith, in, notIn, between (value `[low, high]`, both ends included), and isNull, isNotNull, isEmpty, isNotEmpty, isTrue, isFalse, which take no value. `field:value` is short for one equals condition. At most 100 conditions, groups 3 levels deep, lists of 500 values, values of 1,000 characters.'
  ),
  aggregate: queryString('JSON aggregate parameters. At most 20 figures.'),
  groupBy: queryString(
    'Field name to group records by, or a comma-separated list of fields for nested levels (outermost first). Each named field is permission-checked. At most 3 levels, each a different field.'
  ),
  groupLimit: queryString(
    'With groupBy: answers only the first this many groups of the first level, in the order a list sorts the field (a text field with its capitals ignored, then by its characters, the same on every database; any other field by its value), and `groupTotal`, how many there are; deeper levels keep only the groups inside them. A whole number from 1 to 500'
  ),
  dayField: queryString(
    "With days: a date or date-time field the records are placed on days by, or `start,end` for records spanning days. A record covers each day from its start to its end; an end exactly at midnight covers no day that starts then. Days are cut in the zone the start field reads in. The table's records must carry an id; a date field is placed on the day it stores. Each named field is permission-checked"
  ),
  days: queryString(
    'With dayField: the days to answer, `YYYY-MM-DD/YYYY-MM-DD`, the second excluded, at most 42. Adds `days`, for each day holding a record, its count over every record the caller may read and the ids of the answered records covering it. The answer is one page: `pagination.limit` is the most records it answers for a day, `pagination.total` counts the records covering any of the days, and `offset` is not read'
  ),
  dayLimit: queryString(
    "With days: answers the first this many records of each day, in day order (start, the longer first, then the order the records were created in); without it, the engine's most per day. A whole number of at least 1 and at most the engine's most per day; a larger one is refused with `400`, its message naming that most"
  ),
  day: queryString(
    "With days: answers the records covering this one day, in day order, from `offset`, `limit` of them (at most the engine's most per day, which is also what an absent `limit` answers). `days` then counts this day alone, and `pagination` is a page of the day's list: `total` is the day's count and `hasNextPage` stays true until the day's last record"
  ),
  lang: queryString(LANG_PARAM_DESCRIPTION),
  listBody: queryString(
    'A field to prepare as a list row draws it, on each record under `_listBody`. Read only when the field is the body of a list over the table in the config and the caller reads it whole; otherwise ignored'
  ),
  organization: queryString(ORGANIZATION_PARAM_DESCRIPTION),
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
  named: queryString(
    '`<field>:<text>`, split at the first colon: lists only the records whose field contains the text, as a `contains` condition in `filter` does, and adds `named` to the first page: the record that goes by exactly that name, letter case and accents aside, or `null`. It is looked up over every record the caller may read that the other parameters admit, not only those listed; a deleted record never counts. Of several, the first created is answered. Where the caller does not read the field whole on a record, that record is not answered. At most 1,000 characters of text; without a field or a text, answers 400'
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

/**
 * The list's parameters a view's read takes: all but a link's offered records,
 * the record of a given name (`named`), `expand`, `organization`, and `groupLimit` (a view groups by its own declaration).
 */
const {
  expand: _expand,
  offeredFor: _offeredFor,
  recordId: _recordId,
  values: _values,
  named: _named,
  groupLimit: _groupLimit,
  organization: _organization,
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
