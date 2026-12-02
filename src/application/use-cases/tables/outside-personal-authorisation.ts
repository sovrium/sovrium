/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The permission compiler's half for a person's own data in an outside table:
 * the rows her export carries and her erasure reaches, judged on whose rows
 * they are (`personalData.userField` holding her address) rather than on a
 * table permission.
 */

import { outsideColumnOf } from '@/domain/models/app/tables/source-service'
import { authorised, tableRef } from './outside-query-brand'
import type { OutsideTable } from './outside-query-authorisation'
import type { AuthorisedQuery } from '@/application/ports/repositories/tables/table-source'

/** The most rows of one person one statement of her export or her erasure reads. */
export const PERSONAL_ROWS_PAGE = 1000

/** Her rows: the address field matched without regard to capitals (`lower(column) = lower($1)`). */
const holdsAddress = (field: string, email: string) => ({
  field,
  operator: 'equalsIgnoringCase',
  value: email,
})

/**
 * One page of a person's rows in an outside table whose source declares how to
 * find them (`personalData.userField`): her own data, read for her export or
 * her erasure, judged on whose they are rather than on a table permission.
 * Nothing when the source declares no such field. `withheld` names the fields
 * her export leaves out; an erasure withholds them all and reads only the key.
 */
export const authorisePersonalRows = (
  table: OutsideTable,
  email: string,
  withheld: readonly string[],
  offset = 0
): AuthorisedQuery<'list'> | undefined => {
  const personal = table.source.personalData
  if (personal === undefined || email === '') return undefined
  const left = new Set(withheld)
  return authorised({
    operation: 'list',
    table: tableRef(table),
    projection: table.fields.map((field) => field.name).filter((name) => !left.has(name)),
    filter: holdsAddress(personal.userField, email),
    sort: [],
    limit: PERSONAL_ROWS_PAGE,
    offset,
  })
}

/**
 * The erasure of one of a person's rows, as her source declares it: deleted,
 * or every mapped column but the primary key set to `NULL`, the one value a
 * unique column, a check and a list of allowed values all accept. Kept inside
 * her rows, so a row that no longer holds her address is left alone.
 */
export const authorisePersonalErasure = (
  table: OutsideTable,
  email: string,
  recordId: string
): AuthorisedQuery<'delete'> | AuthorisedQuery<'update'> | undefined => {
  const personal = table.source.personalData
  if (personal === undefined || email === '') return undefined
  const filter = holdsAddress(personal.userField, email)
  if (personal.erasure === 'delete') {
    return authorised({
      operation: 'delete',
      table: tableRef(table),
      projection: [],
      filter,
      recordId,
    })
  }
  const emptied = table.fields.filter(
    (field) => outsideColumnOf(table.source, field.name) !== table.source.primaryKey
  )
  return authorised({
    operation: 'update',
    table: tableRef(table),
    projection: [],
    filter,
    recordId,
    values: Object.fromEntries(emptied.map((field) => [field.name, null])),
  })
}
