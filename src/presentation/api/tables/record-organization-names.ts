/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { organizationNamesOf } from '@/application/use-cases/tables/record-organizations'
import { ERASED_ORGANIZATIONS } from '@/domain/models/app/auth/erased-organizations-service'
import { isStaffAmongCustomers } from '@/domain/models/app/auth/organization-reach-service'
import { publishedReach } from '@/infrastructure/logging/request-effect'
import { getTableContext } from '@/presentation/api/runtime/context-helpers'
import { answerFailures, runHandlerEffect } from '@/presentation/api/runtime/run-effect'
import type { Context } from 'hono'

/**
 * A records answer with the names of its organisations beside it, for staff
 * reading a table of customers; the very answer `answered` gives for anyone
 * else and on any other table.
 *
 * The names are added OUTSIDE what a read keeps in memory. An organisation is
 * renamed and erased on the road of the sign-in library, which no write
 * generation follows, so an answer holding its name could not be kept; the
 * records are, and the names are read again in one statement each time.
 */

/** Whether the request is staff's, on a table whose records belong to customers. */
const isStaffRead = (c: Context): boolean =>
  isStaffAmongCustomers(publishedReach(c), getTableContext(c).tableName)

/**
 * Whether the list is kept to the records of the erased organisations. Which
 * those are changes when one is marked erased, a write no generation follows,
 * so such a list is read on every request.
 */
export const isKeptToErased = (c: Context): boolean =>
  c.req.query('organization') === ERASED_ORGANIZATIONS && isStaffRead(c)

/** What both answers hold of their records: a page of them, or one at the root. */
interface RecordsBody extends Readonly<Record<string, unknown>> {
  readonly records?: readonly { readonly fields: Readonly<Record<string, unknown>> }[]
  readonly fields?: Readonly<Record<string, unknown>>
}

const recordsOf = ({ records, fields }: RecordsBody) =>
  records ?? (fields === undefined ? [] : [{ fields }])

/** `response`'s status and headers over another body, whose length is its own. */
const withBody = (response: Response, body: unknown): Response => {
  const headers = new Headers(response.headers)
  headers.delete('content-length')
  return new Response(JSON.stringify(body), { status: response.status, headers })
}

export const withOrganizationNames = async (
  c: Context,
  answered: Promise<Response>
): Promise<Response> => {
  const response = await answered
  if (response.status !== 200 || !isStaffRead(c)) return response
  const { tableName } = getTableContext(c)
  const body = (await response.json()) as RecordsBody
  return runHandlerEffect(
    c,
    answerFailures(
      c,
      Effect.map(organizationNamesOf(tableName, recordsOf(body)), (organizations) =>
        withBody(response, { ...body, organizations })
      )
    )
  )
}
