/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context, Data } from 'effect'
import type { WorkedFormulas } from './in-transaction-rule-judge'
import type { ManyToManyFieldRead } from './record-links'
import type { LookupReadMask } from './table-repository'
import type { WithinOrganization } from '@/application/ports/services/organization-boundary'
import type { App } from '@/domain/models/app'
import type { DataFilter, DataSort } from '@/domain/models/app/pages/components/data-source'
import type { RowLevelFilterNode } from '@/domain/models/app/tables/row-level-evaluator-service'
import type { FormulaAsk } from '@/domain/models/app/tables/rule-formulas-service'
import type { Effect } from 'effect'

// ============================================================================
// Port-level types
// ============================================================================

export interface DataSourceQueryOptions {
  readonly fields?: readonly string[]
  readonly filter?: readonly DataFilter[]
  readonly sort?: readonly DataSort[]
  readonly pageSize?: number
  readonly page?: number
  /**
   * Keep only live rows (`deleted_at IS NULL`). Every app table carries the
   * intrinsic `deleted_at` column, so this is safe on any of them.
   */
  readonly liveOnly?: boolean
  /**
   * The lookups and counts the reader may not read as stored, each evaluated
   * as the records list evaluates it for her (`lookupReadMasks`) wherever the
   * filter or the sort names it. Absent, every column reads as stored.
   */
  readonly lookupMasks?: readonly LookupReadMask[]
  /**
   * The table's row-level read rule, projected for the reader as the records
   * list projects it (`projectRowRule`), ANDed onto the WHERE clause and
   * compiled as the records list compiles it, so the page, the sort and the
   * count are taken over the rows the rule admits her. Absent, no rule applies.
   */
  readonly rowRule?: RowLevelFilterNode
  /**
   * The read decides who may see something (the rows a row rule admits
   * through another table): it is read on the primary, never on a read
   * replica, whatever the request allowed.
   */
  readonly decidesAccess?: boolean
  /**
   * Read at most `size` rows for each value of `field`, in the sort, in one
   * statement (the rows of a list nested in each row of another), each row
   * carrying how many rows of its value the reader may read
   * (`PER_VALUE_TOTAL_COLUMN`). Absent, the rows are windowed as a whole.
   */
  readonly perValue?: { readonly field: string; readonly size: number }
}

/** How `fetchSingleRecord` reads its one row. */
export interface SingleRecordReadOptions {
  readonly fields?: readonly string[]
  readonly liveOnly?: boolean
  readonly paramLanguage?: string
}

// ============================================================================
// Error type
// ============================================================================

export class DataSourceDatabaseError extends Data.TaggedError('DataSourceDatabaseError')<{
  readonly cause: unknown
}> {}

// ============================================================================
// Repository port
// ============================================================================

/**
 * Data Source Repository Port
 *
 * Provides read-only access to user-defined tables for SSR data binding.
 * Used by the page rendering system to resolve dataSource bindings
 * (list mode, single mode, search mode).
 *
 * Uses dynamic SQL because table/column names come from user app configuration
 * and cannot be expressed as static Drizzle schema references.
 */
export class DataSourceRepository extends Context.Service<
  DataSourceRepository,
  WithinOrganization<{
    readonly fetchRecords: (
      tableName: string,
      options?: DataSourceQueryOptions
    ) => Effect.Effect<readonly Record<string, unknown>[], DataSourceDatabaseError>

    readonly countRecords: (
      tableName: string,
      filter?: readonly DataFilter[],
      /**
       * `liveOnly`: a soft-deleted row is not counted (`deleted_at IS NULL`);
       * `lookupMasks`, `rowRule`: as on {@link DataSourceQueryOptions}.
       */
      options?: Pick<DataSourceQueryOptions, 'liveOnly' | 'lookupMasks' | 'rowRule'>
    ) => Effect.Effect<number, DataSourceDatabaseError>

    readonly fetchSingleRecord: (
      tableName: string,
      paramField: string,
      paramValue: string,
      /**
       * `fields`: the columns to read (every column when absent or empty).
       * `liveOnly`: a soft-deleted row reads as absent (`deleted_at IS NULL`).
       * `paramLanguage`: `paramField` is translatable, and `paramValue` is
       * compared with its STORED value in that language code — never a fallback.
       */
      options?: SingleRecordReadOptions
    ) => Effect.Effect<Record<string, unknown> | undefined, DataSourceDatabaseError>

    /**
     * The ids one record links through each of the given many-to-many fields,
     * read from their junction tables: `fieldName -> relatedIds`. A field the
     * record links nothing through is absent (callers default to `[]`).
     *
     * Used by a single-record form, whose many-to-many fields have no base
     * column for `fetchSingleRecord` to read.
     */
    readonly fetchManyToManyLinks: (
      tableName: string,
      recordId: string,
      fields: readonly ManyToManyFieldRead[]
    ) => Effect.Effect<
      Readonly<Record<string, readonly (string | number)[]>>,
      DataSourceDatabaseError
    >

    /**
     * Fetch the flattened set of record-id strings the given user has access
     * to for `tableSlug` from the multi-tenant `user_access` junction.
     *
     * Returns an empty array when the user has no rows or when the
     * `user_access` table does not exist (graceful degradation).
     *
     * Used by the `$currentUser.assignments.<tableSlug>` resolver. With
     * `role`, only the rows granted under that role count.
     */
    readonly fetchUserAssignments: (
      userId: string,
      tableSlug: string,
      role?: string
    ) => Effect.Effect<readonly string[], DataSourceDatabaseError>

    /**
     * Fetch all distinct user_access role names the given user holds across
     * any scope-table. Returns an empty array when no rows exist or the
     * junction table is missing (graceful degradation).
     *
     * Used by the row-level enforcement layer to overlay user_access
     * roles onto the Better Auth role for table-level permission gating.
     */
    readonly fetchUserAccessRoles: (
      userId: string
    ) => Effect.Effect<readonly string[], DataSourceDatabaseError>

    /**
     * {@link fetchUserAssignments} for MANY users in ONE query: each user's
     * flattened record ids for `tableSlug`. A user with no row is absent from
     * the map. An empty `userIds` answers an empty map without a query, and a
     * missing `user_access` table answers it too.
     *
     * Used by a door that judges a page of people at once (the comment mention
     * picker), so it reads one query per scope table per page, never per person.
     */
    readonly fetchUsersAssignments: (
      userIds: readonly string[],
      tableSlug: string,
      role?: string
    ) => Effect.Effect<ReadonlyMap<string, readonly string[]>, DataSourceDatabaseError>

    /**
     * {@link fetchUserAccessRoles} for MANY users in ONE query: each user's
     * distinct `user_access` role names. A user with no row is absent from the
     * map; an empty `userIds` and a missing `user_access` table both answer an
     * empty map.
     */
    readonly fetchUsersAccessRoles: (
      userIds: readonly string[]
    ) => Effect.Effect<ReadonlyMap<string, readonly string[]>, DataSourceDatabaseError>

    /**
     * The ids of the rows of `table` whose many-to-many relationship to
     * `relatedTable` links at least one of `relatedIds` — a `contains` row
     * rule's membership test, read from the link table with every value bound.
     * An empty `relatedIds` answers an empty list without a query.
     */
    readonly fetchManyToManyHolders: (input: {
      readonly table: string
      readonly relatedTable: string
      readonly linkTable: string
      readonly relatedIds: readonly string[]
    }) => Effect.Effect<readonly unknown[], DataSourceDatabaseError>

    /**
     * For each of `sourceIds`, the ids of the live rows of each field's
     * `relatedTable` whose `reciprocalField` points at it — a `one-to-many`
     * field's values, every source record present (empty when none points).
     */
    readonly fetchOneToManyLinks: (input: {
      readonly sourceIds: readonly (string | number)[]
      readonly fields: readonly {
        readonly fieldName: string
        readonly relatedTable: string
        readonly reciprocalField: string
      }[]
    }) => Effect.Effect<Record<string, Record<string, readonly string[]>>, DataSourceDatabaseError>

    /**
     * The ids of the rows of `table` whose list of people `column` (a `user`
     * field with `allowMultiple`) holds at least one of `userIds` — a
     * `contains` row rule's membership test, with every id bound. An empty
     * `userIds` answers an empty list without a query.
     */
    readonly fetchUserListHolders: (input: {
      readonly table: string
      readonly column: string
      readonly userIds: readonly string[]
    }) => Effect.Effect<readonly unknown[], DataSourceDatabaseError>

    /**
     * Keep records of `tableName` as they stand until the enclosing transaction
     * ends: a write to one of them waits for it, and this waits for a write
     * already on its way, so what is read of them next is what that write left.
     * Several transactions may hold one record at once. Holds nothing outside a
     * transaction (`RecordWriteUnit`).
     */
    readonly holdRecords: (input: {
      readonly tables: App['tables']
      readonly tableName: string
      readonly ids: readonly string[]
    }) => Effect.Effect<void, DataSourceDatabaseError>

    /**
     * Each formula asked for, worked out by the database on each row asked for,
     * as it would compute it were that row stored: one row of values per row,
     * in their order. Reads no record.
     */
    readonly workOutFormulas: (
      ask: FormulaAsk
    ) => Effect.Effect<WorkedFormulas, DataSourceDatabaseError>
  }>
>()('DataSourceRepository') {}
