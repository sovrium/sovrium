/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  fieldsParameterRefusal,
  filterShapeRefusal,
  listParameterRefusal,
  parameterLengthRefusal,
} from '@/domain/models/api/tables/list-parameter-bounds'
import { listRecordsQuerySchema, viewRecordsQuerySchema } from '@/domain/models/api/tables/params'
import {
  EXACT_MATCH_MAX_LENGTH,
  textParameterRefusal,
} from '@/domain/models/api/text-parameter-bounds'
import { parseSubscriptionFilter } from './subscription-filter'
import type { Context } from 'hono'

/**
 * The bounds of a records list request, answered on the routes that read its
 * parameters: the list and the trash, the aggregate read, a view's records and
 * its figures, and the export.
 *
 * Each route asks here right after the table's read gate (a caller who may not
 * read the table keeps her `404`, whatever she sends) and before it parses a
 * filter, walks the fields a parameter names or builds a statement, so nothing
 * larger than the bounds is ever walked. A bound reads only the request's own
 * text: an over-bound request is answered the same `400`, word for word,
 * whichever fields it names.
 */

/** The `400` a request over a bound answers, naming the parameter and the limit. */
export const boundRefusal = (c: Context, message: string): Response =>
  c.json({ success: false, message, code: 'VALIDATION_ERROR' }, 400)

/** The most `labels` pairs one request may ask; two pairs may label one link. */
export const LIST_LABELS_MAX_PAIRS = 200

/**
 * Every parameter the list routes read, each held to the parameter length: the
 * list's and a view's documented parameters, and those the formula filter, a
 * saved view and the aggregate read's buckets take.
 */
const READ_PARAMETERS: readonly string[] = [
  ...new Set([
    ...Object.keys(listRecordsQuerySchema.fields),
    ...Object.keys(viewRecordsQuerySchema.fields),
    ...['filterByFormula', 'view', 'interval', 'binWidth', 'binCount'],
  ]),
]

/** Why `labels` asks more pairs than a request may, or `undefined`. */
const labelsRefusal = (text: string | undefined): string | undefined =>
  text !== undefined &&
  text.split(',').filter((pair) => pair.trim() !== '').length > LIST_LABELS_MAX_PAIRS
    ? `Invalid labels: at most ${String(LIST_LABELS_MAX_PAIRS)} pairs.`
    : undefined

/**
 * The first bound a list request breaks, or `undefined`: the documented bounds
 * of its parameters, then the length of every other parameter it reads, then
 * the number of `labels` pairs.
 */
export const listRequestRefusal = (
  read: (parameter: string) => string | undefined
): string | undefined =>
  listParameterRefusal(read) ??
  READ_PARAMETERS.map((parameter) => parameterLengthRefusal(parameter, read(parameter))).find(
    (refusal) => refusal !== undefined
  ) ??
  labelsRefusal(read('labels'))

/** The first bound the request's list parameters break, as its `400`, or `undefined`. */
export const listBoundsRefusal = (c: Context): Response | undefined => {
  const refusal = listRequestRefusal((parameter) => c.req.query(parameter))
  return refusal === undefined ? undefined : boundRefusal(c, refusal)
}

/** The ids of `?recordIds=`, trimmed, blanks dropped; a text over its length is never split. */
export const recordIdsOf = (text: string | undefined): readonly string[] | undefined =>
  text && parameterLengthRefusal('recordIds', text) === undefined
    ? text
        .split(',')
        .map((id) => id.trim())
        .filter((id) => id !== '')
    : undefined

/**
 * Why an export's own parameters are over their bounds, or `undefined`:
 * `recordIds` is a list like `in` (500 ids at most, 8,192 characters of text),
 * `filterField` a field name (256 characters at most), `filterValue` a
 * compared value (1,000 characters at most), and `fields` a selection as on
 * the list.
 */
export const exportParameterRefusal = (
  read: (parameter: string) => string | undefined
): string | undefined =>
  parameterLengthRefusal('recordIds', read('recordIds')) ??
  textParameterRefusal('filterField', read('filterField'), EXACT_MATCH_MAX_LENGTH) ??
  filterShapeRefusal('recordIds', {
    and: [{ field: 'id', operator: 'in', value: recordIdsOf(read('recordIds')) ?? [] }],
  }) ??
  filterShapeRefusal('filterValue', {
    and: [{ field: 'value', operator: 'equals', value: read('filterValue') }],
  }) ??
  fieldsParameterRefusal(read('fields'))

/**
 * Why a live subscription's own parameters are over their bounds, or
 * `undefined`: `fields` as on the list, and its one `filter` condition held to
 * the parameter's length and the compared value's.
 */
export const subscriptionParameterRefusal = (
  read: (parameter: string) => string | undefined
): string | undefined => {
  const text = read('filter')
  const condition = parameterLengthRefusal('filter', text) ?? parseSubscriptionFilter(text)
  return (
    fieldsParameterRefusal(read('fields')) ??
    (typeof condition === 'string'
      ? condition
      : filterShapeRefusal('filter', { and: condition === undefined ? [] : [condition] }))
  )
}

/** A live subscription over its bounds, as its `400`, or `undefined`: one check for both transports. */
export const subscriptionBoundsRefusal = (c: Context): Response | undefined => {
  const refusal = subscriptionParameterRefusal((parameter) => c.req.query(parameter))
  return refusal === undefined ? undefined : boundRefusal(c, refusal)
}
