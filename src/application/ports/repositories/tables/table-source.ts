/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context, type Effect } from 'effect'
import type { QueryFilterNode } from './query-filter'
import type { TableSourceError } from '@/domain/errors/table-source-error'
import type { TableSource as TableSourceDeclaration } from '@/domain/models/app/tables/source'

/**
 * The port a table's rows are read and written through when they live in an
 * outside database.
 *
 * The port never sees a role, a session or a permission. It is handed an
 * {@link AuthorisedQuery}: the filter, sort, page and projection AFTER the
 * table's role permissions, field rules and row rules have been compiled into
 * them by the application layer's permission compiler
 * (`outside-query-authorisation.ts`), the one place the brand is applied. A
 * statement therefore leaves the engine only once the single authorisation
 * verdict has admitted it: a caller the table does not admit is answered
 * before any adapter is asked, and no call site can hand an adapter a query
 * that skipped the compiler, since a plain object does not carry the brand.
 */

/** What the brand is keyed by: a symbol no module outside the compiler names. */
declare const AUTHORISED: unique symbol

/** One sort key, on a field the caller may read. */
export interface AuthorisedSort {
  readonly field: string
  readonly direction: 'asc' | 'desc'
}

/** The table a query addresses: its name, its declared fields and its source. */
export interface SourcedTableRef {
  readonly name: string
  readonly source: TableSourceDeclaration
  readonly fields: readonly { readonly name: string; readonly type: string }[]
}

/** What every authorised operation carries. */
interface AuthorisedBase {
  readonly table: SourcedTableRef
  /**
   * The fields the answer holds, every one a field the caller may read. A field
   * left out is never selected: the outside database never sends its value.
   */
  readonly projection: readonly string[]
  /**
   * The rows the caller may reach: her row rule ANDed with her own filter,
   * every leaf naming a declared field; `undefined` when every row is hers.
   */
  readonly filter: QueryFilterNode | undefined
}

/** The shapes the permission compiler produces, before it brands them. */
export type AuthorisedOperation =
  | (AuthorisedBase & {
      readonly operation: 'list'
      readonly sort: readonly AuthorisedSort[]
      readonly limit: number
      readonly offset: number
    })
  | (AuthorisedBase & { readonly operation: 'get'; readonly recordId: string })
  | (AuthorisedBase & {
      readonly operation: 'create'
      readonly values: Readonly<Record<string, unknown>>
    })
  | (AuthorisedBase & {
      readonly operation: 'update'
      readonly recordId: string
      readonly values: Readonly<Record<string, unknown>>
    })
  | (AuthorisedBase & { readonly operation: 'delete'; readonly recordId: string })

/** An operation the permission compiler admitted. Only the compiler applies the brand. */
export type AuthorisedQuery<
  Op extends AuthorisedOperation['operation'] = AuthorisedOperation['operation'],
> = Extract<AuthorisedOperation, { readonly operation: Op }> & {
  readonly [AUTHORISED]: true
}

/** One row of an outside table: its primary key's value as the id, its fields by name. */
export interface OutsideRow {
  readonly id: string
  readonly fields: Readonly<Record<string, unknown>>
}

/** A page of rows and how many rows the query reaches in all. */
export interface OutsidePage {
  readonly rows: readonly OutsideRow[]
  readonly total: number
}

export class TableSource extends Context.Service<
  TableSource,
  {
    readonly list: (query: AuthorisedQuery<'list'>) => Effect.Effect<OutsidePage, TableSourceError>
    /** The row, or `undefined` when no row the query reaches holds the id. */
    readonly get: (
      query: AuthorisedQuery<'get'>
    ) => Effect.Effect<OutsideRow | undefined, TableSourceError>
    readonly create: (
      query: AuthorisedQuery<'create'>
    ) => Effect.Effect<OutsideRow, TableSourceError>
    /** The row as written, or `undefined` when no row the query reaches holds the id. */
    readonly update: (
      query: AuthorisedQuery<'update'>
    ) => Effect.Effect<OutsideRow | undefined, TableSourceError>
    /** `true` when the delete removed a row the query reaches. */
    readonly delete: (query: AuthorisedQuery<'delete'>) => Effect.Effect<boolean, TableSourceError>
    /**
     * The type of the table's primary key column as the start read it, or
     * `undefined` before it was read. Sends no statement: the permission
     * compiler judges an id against it before any statement leaves the engine.
     */
    readonly keyColumnType: (table: SourcedTableRef) => Effect.Effect<string | undefined>
  }
>()('TableSource') {}
