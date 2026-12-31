/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The brand of an authorised outside query, and the table reference it
 * carries. Imported only by the outside permission compiler
 * (`outside-query-authorisation.ts`, `outside-personal-authorisation.ts`): every
 * other module reaches a branded query only as the compiler's answer.
 */

import type {
  AuthorisedOperation,
  AuthorisedQuery,
  SourcedTableRef,
} from '@/application/ports/repositories/tables/table-source'
import type { Table } from '@/domain/models/app'
import type { SourcedTable } from '@/domain/models/app/tables/source-service'

/** The brand: applied by the permission compiler, once its verdict admitted the query. */
export const authorised = <Q extends AuthorisedOperation>(query: Q) =>
  // eslint-disable-next-line sovrium/no-double-assertion -- the brand: the permission compiler is the one place it is applied
  query as unknown as AuthorisedQuery<Q['operation']>

/** The table a query addresses: its name, its declared fields and its source. */
export const tableRef = (table: SourcedTable<Table>): SourcedTableRef => ({
  name: table.name,
  source: table.source,
  fields: table.fields.map((field) => ({ name: field.name, type: field.type })),
})
