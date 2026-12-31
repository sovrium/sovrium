/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { recordOfName, type NameAsked } from '@/application/use-cases/tables/record-of-name'
import { fieldAndTextOf } from '@/domain/models/api/tables/list-parameter-bounds'
import { boundRefusal } from './list-bounds-validation'
import type { FilterStructure } from './row-level-read-helpers'
import type { ListRecordsConfig } from '@/application/use-cases/tables/list-records-query'
import type { ListRecordsResponse } from '@/domain/models/api/tables/tables'
import type { Context } from 'hono'

/** `?named=<field>:<text>`, or `undefined` when it is not sent or says no field or no text. */
const readNamedParam = (c: Context): NameAsked | undefined => {
  const asked = fieldAndTextOf(c.req.query('named') ?? '')
  const text = asked?.text.trim() ?? ''
  return asked === undefined || text === '' ? undefined : { field: asked.field, text }
}

/** The `400` of a `named` that says no field or no text, or `undefined`. */
export const namedRefusal = (c: Context): Response | undefined =>
  c.req.query('named') === undefined || readNamedParam(c) !== undefined
    ? undefined
    : boundRefusal(c, 'Invalid named: expected <field>:<text>.')

/** The condition `named` narrows its list by, unless the list is read without it: the field contains the text. */
export const namedCondition = (c: Context, unnamed = false): FilterStructure => {
  const asked = unnamed ? undefined : readNamedParam(c)
  return asked && { and: [{ field: asked.field, operator: 'contains', value: asked.text }] }
}

/**
 * The first page of a list read with `named`, and which record of the table
 * has that name. `list` is the request as it reads without the narrowing by
 * the text (`undefined` when it reads nothing); any other read is answered as
 * it was.
 */
export const withRecordOfName =
  (c: Context, list: () => ListRecordsConfig | undefined) =>
  <E, R>(answer: Effect.Effect<ListRecordsResponse, E, R>) => {
    const asked = readNamedParam(c)
    return Effect.flatMap(answer, (response) => {
      const whole = asked && !response.pagination?.offset ? list() : undefined
      return asked === undefined || whole === undefined
        ? Effect.succeed(response)
        : Effect.map(recordOfName(whole, asked, response.records), (named) => ({
            ...response,
            named,
          }))
    })
  }
