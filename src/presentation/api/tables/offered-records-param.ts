/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { resolveOfferedScope } from '@/application/use-cases/tables/offered-records-scope'
import { parseJsonRecord } from '@/domain/kernel/format/json-text'
import {
  filterShapeRefusal,
  parameterLengthRefusal,
} from '@/domain/models/api/tables/list-parameter-bounds'
import { getTableContext } from '@/presentation/api/runtime/context-helpers'
import { answerFailures } from '@/presentation/api/runtime/run-effect'
import {
  EMPTY_LIST_RESPONSE,
  NOT_FOUND_RESPONSE,
  type FilterStructure,
} from './row-level-read-helpers'
import type { App } from '@/domain/models/app'
import type { Context } from 'hono'

/** Why `values` is refused: it is not a JSON object. */
export const VALUES_NOT_AN_OBJECT = "values must be a JSON object of the record's fields"

/**
 * What `offeredFor` asks of a records list read: an answer already (a refusal,
 * or no record at all), or the conditions and order the list reads by (none
 * when the read names no link).
 */
export type OfferedParam =
  | { readonly kind: 'response'; readonly response: Response }
  | { readonly kind: 'list'; readonly filter: FilterStructure; readonly sort?: string | undefined }

/** `values` as sent: absent, an object, or something else. */
const parsedValues = (
  raw: string | undefined
): Readonly<Record<string, unknown>> | undefined | 'malformed' => {
  if (raw === undefined) return undefined
  return parseJsonRecord(raw) ?? 'malformed'
}

/**
 * Why one of the typed `values` is over the bounds of a compared value, or
 * `undefined`: a text of at most 1,000 characters, a list of at most 500.
 */
export const offeredValuesRefusal = (
  values: Readonly<Record<string, unknown>> | undefined
): string | undefined =>
  Object.values(values ?? {})
    .map((value) => filterShapeRefusal('values', [{ field: 'value', operator: 'in', value }]))
    .find((refusal) => refusal !== undefined)

/**
 * The `offeredFor`, `recordId` and `values` parameters of a records list read
 * (`resolveOfferedScope`). Every refusal of the link or the record is the
 * records API's not-found answer, the same body whatever the reason; `values`
 * that are not a JSON object are refused after it.
 */
const readOfferedParam = (c: Context, app: App) => {
  const offeredFor = c.req.query('offeredFor')
  if (offeredFor === undefined)
    return Effect.succeed<OfferedParam>({ kind: 'list', filter: undefined })
  const { session, tableName, userRole, userGroups } = getTableContext(c)
  const rawValues = c.req.query('values')
  // Never parsed past the parameter's length; refused once the link is known.
  const tooLong = parameterLengthRefusal('values', rawValues)
  const values = tooLong === undefined ? parsedValues(rawValues) : undefined
  const recordId = c.req.query('recordId')
  return resolveOfferedScope({
    app,
    relatedTable: tableName,
    offeredFor,
    recordId: recordId === '' ? undefined : recordId,
    values: values === 'malformed' ? undefined : values,
    reader: { session, role: userRole, groups: userGroups },
  }).pipe(
    Effect.map((scope): OfferedParam => {
      if (scope.kind === 'not-found') return { kind: 'response', response: NOT_FOUND_RESPONSE(c) }
      const refusal =
        tooLong ?? (values === 'malformed' ? VALUES_NOT_AN_OBJECT : offeredValuesRefusal(values))
      if (refusal !== undefined) {
        const body = { success: false, message: refusal, code: 'VALIDATION_ERROR' }
        return { kind: 'response', response: c.json(body, 400) }
      }
      // A selection that offers her nothing at all lists no record.
      if (scope.conditions === undefined)
        return { kind: 'response', response: EMPTY_LIST_RESPONSE(c) }
      return {
        kind: 'list',
        filter: { and: scope.conditions } as FilterStructure,
        sort: scope.sort,
      }
    })
  )
}

/**
 * A records list read, run with its `offeredFor` read first: a refusal (or a
 * selection offering nothing) answers at once, else `list` reads by its
 * conditions. A failure of the offered read is answered as any route error is.
 */
export const withOfferedParam = <E, R>(
  c: Context,
  app: App,
  list: (offered: Extract<OfferedParam, { readonly kind: 'list' }>) => Effect.Effect<Response, E, R>
) =>
  answerFailures(
    c,
    Effect.flatMap(readOfferedParam(c, app), (offered) =>
      offered.kind === 'response' ? Effect.succeed(offered.response) : list(offered)
    )
  )
