/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context, type Effect } from 'effect'
import type { DayWindowRead } from './day-window-read'
import type { InTransactionDrafts, InTransactionRuleJudge } from './in-transaction-rule-judge'
import type { QueryFilter, QueryFilterNode } from './query-filter'
import type { DeleteRecord, PermanentlyDeleteRecord } from './record-delete-port'
import type { ManyToManyFieldRead, RecordLinkWrite } from './record-links'
import type { RecordWriteExtras, UpdateRecordFailure } from './record-write-accounts'
import type { StoredWriteOnlyValues } from './stored-write-only-values'
import type { TableFileReferences } from './table-file-references'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type {
  BusinessRuleViolationError,
  ForeignKeyViolationError,
  DatabaseError,
  UncompilableFilterOperatorError,
  UniqueConstraintViolationError,
} from '@/domain/errors'
import type { App } from '@/domain/models/app'
import type {
  PercentileFields,
  PercentileFigures,
} from '@/domain/models/app/tables/aggregate-percentile-service'
import type {
  ValueCountFields,
  ValueCountFigures,
} from '@/domain/models/app/tables/aggregate-value-count-service'
import type { CaseFoldedSortField } from '@/domain/models/app/tables/text-sort-service'
import type { EncryptedColumns } from '@/domain/models/app/tables/write-only-field-service'

export type { QueryFilter, QueryFilterNode } from './query-filter'

/**
 * A lookup a list must evaluate as EMPTY for every row whose linked record the
 * reader may not read — so a filter, a sort or an aggregate naming it never
 * steers on a value the reader may not see.
 *
 * `readable` is the related table's row-level read rule projected for this
 * reader; `undefined` means no related row is readable. `link` says where the
 * row's keys live: a `column` on the row (many-to-one, one-to-one), the
 * junction of a many-to-many link, or — `reverse` — the related rows' `column`
 * pointing back at the row. The last two recompute the lookup from the readable
 * linked rows (and the lookup's own `filters`).
 *
 * A lookup of a lookup takes the `chain` link: every record it reads through,
 * one key column after the next, each with its table's rule projected for this
 * reader (`undefined` where the table carries none). The value is kept on a row
 * whose every hop is readable and evaluated as empty elsewhere; the mask's own
 * `readable` is not read. When the chain ends on a copied LIST, its `list` names
 * that many-to-many or reverse link: the value is recomputed through every hop
 * from the listed rows that pass the list table's rule (and the lookup's own
 * `filters`), so it keeps the names the reader may read and none other.
 */
export interface LookupReadMask {
  readonly lookup: string
  readonly relatedTable: string
  readonly relatedField: string
  readonly readable: QueryFilterNode | undefined
  readonly link:
    | { readonly kind: 'column'; readonly column: string }
    | { readonly kind: 'junction'; readonly linkTable: string; readonly filters?: QueryFilterNode }
    | { readonly kind: 'reverse'; readonly column: string; readonly filters?: QueryFilterNode }
    | {
        readonly kind: 'chain'
        readonly hops: readonly LookupReadHop[]
        readonly list?: LookupReadList
      }
}

/**
 * The list a lookup of a lookup copies at the end of its chain: the
 * many-to-many link (`junction`) of `sourceTable` to `relatedTable`, or the
 * back-link `column` of `relatedTable` (`reverse`), its copied `relatedField`,
 * the related table's rule projected for the reader (`undefined` where it
 * carries none) and the lookup's own `filters`.
 */
export type LookupReadList = {
  readonly sourceTable: string
  readonly relatedTable: string
  readonly relatedField: string
  readonly readable: QueryFilterNode | undefined
  readonly filters?: QueryFilterNode
} & (
  | {
      readonly kind: 'junction'
      /** The many-to-many field's own link table: never one named after the two tables alone. */
      readonly linkTable: string
    }
  | { readonly kind: 'reverse'; readonly column: string }
)

/**
 * One record a lookup of a lookup reads through: the key `column` of the row
 * before it (the listed row for the first hop), the `relatedTable` that key
 * names, and that table's rule projected for the reader.
 */
export interface LookupReadHop {
  readonly column: string
  readonly relatedTable: string
  readonly readable: QueryFilterNode | undefined
}

export type { ManyToManyFieldRead, RecordLinkWrite } from './record-links'

/** Aggregation query configuration */
export interface AggregateQuery extends PercentileFields, ValueCountFields {
  readonly count?: boolean
  readonly sum?: readonly string[]
  readonly avg?: readonly string[]
  readonly min?: readonly string[]
  readonly max?: readonly string[]
}

/** Aggregation result from database */
export interface AggregationResult extends PercentileFigures, ValueCountFigures {
  readonly count?: string
  /** Each a number, or `null` over no values. */
  readonly sum?: Record<string, number | null>
  readonly avg?: Record<string, number | null>
  /** Each a number, a date as its ISO string, or `null` over no values. */
  readonly min?: Record<string, number | string | null>
  readonly max?: Record<string, number | string | null>
}

/** A UTC bucket a date field (day and up) or a datetime field (any) can be grouped by. */
export type GroupInterval = 'minute' | 'hour' | 'day' | 'week' | 'month' | 'quarter' | 'year'

/** One grouping level: a field, optionally bucketed by calendar interval or cut into ranges. */
export interface GroupLevel {
  readonly field: string
  readonly interval?: GroupInterval
  /** Range index `floor(round((value - origin) ÷ divisor, 9))`, clamped to `lastIndex`. */
  readonly bin?: { readonly origin: number; readonly divisor: number; readonly lastIndex?: number }
}

/** One group as the database answered it (see `computeGroupedAggregations`). */
export interface GroupedAggregationRow {
  /** One raw driver value per level, outermost first. */
  readonly values: readonly unknown[]
  readonly count: number
  readonly aggregations: AggregationResult
  /** Per averaged field, how many of the group's records carried a value. */
  readonly valued: Readonly<Record<string, number>>
  readonly levelTotal?: number // with `firstLevelLimit`: how many groups the first level holds
}

/** What a sort reads of the app: each table's name and fields (single-select option order). */
type SortAppView = {
  readonly tables?: readonly { readonly name: string; readonly fields: readonly unknown[] }[]
}

/** A table's declared primary key, as a default sort key reads it. */
type SortPrimaryKey = { readonly type?: string; readonly fields?: readonly string[] }

/** How groups are ordered: as the list's sort first meets them, or by value. */
export type GroupOrder =
  | {
      readonly kind: 'first-seen'
      readonly sort?: string
      readonly app?: SortAppView
      readonly primaryKey?: SortPrimaryKey
      /** The text fields of the table: a sort on one compares them ignoring case. */
      readonly caseFoldedSortFields?: readonly CaseFoldedSortField[]
    }
  | { readonly kind: 'by-value' }

/** A filtered read's failure: a database error, or a filter compiler's refusal, as itself. */
export type TableReadError = DatabaseError | UncompilableFilterOperatorError

/**
 * Table Repository port for CRUD operations
 *
 * Defines the contract between the Application layer and database infrastructure.
 * Live implementation delegates to table-queries infrastructure functions.
 */
export class TableRepository extends Context.Service<
  TableRepository,
  {
    readonly listRecords: (config: {
      readonly session: Readonly<UserSession>
      readonly tableName: string
      readonly filter?: QueryFilter
      /**
       * Lookups to evaluate as empty on the rows whose linked record the reader
       * may not read, wherever the query names them (filter, sort, aggregate).
       */
      readonly lookupMasks?: readonly LookupReadMask[]
      readonly includeDeleted?: boolean
      readonly sort?: string
      /**
       * Page size and start offset, applied as SQL `LIMIT` / `OFFSET`.
       *
       * Both are optional and purely ADDITIVE: a caller passing neither emits
       * byte-identical SQL to what this port has always emitted, which is what
       * lets pagination push down without auditing every existing consumer.
       *
       * A caller that pages MUST also supply a TOTAL ordering — the `record`
       * `list` operator appends an implicit `id ASC` for exactly this reason.
       * An `OFFSET` over a relation with ties may hand the same row back on two
       * consecutive pages and skip another entirely, and no error is raised
       * when it does.
       */
      readonly limit?: number
      readonly offset?: number
      /**
       * Projected select list. Omit for `SELECT *`, which is what every caller
       * without a field selection wants — the CSV export and the MCP tool call
       * both list with no projection and expect every column back.
       *
       * The names are CANDIDATES rather than a promise: the implementation
       * intersects them with the relation's live catalog before emitting
       * anything, so an optional system column a given table does not have is
       * quietly dropped instead of becoming a hard error.
       */
      readonly columns?: readonly string[]
      /**
       * Columns the read never carries, whatever the projection: a list leaves
       * out each sheet's document and reads the summary recorded beside it.
       */
      readonly omitColumns?: readonly string[]
      readonly app?: SortAppView
      /**
       * The declared primary key of `tableName`, used ONLY to pick the default
       * sort key when the caller supplied no `sort`.
       *
       * It is here rather than being read back out of `app` because a table
       * declaring a composite key over fields other than `id` HAS NO `id`
       * COLUMN — the DDL generator suppresses the automatic one — so ordering
       * an unsorted list by `id` names a column that does not exist. On
       * PostgreSQL that is SQLSTATE 42703, surfaced as a 400 blaming the caller
       * for a sort they never sent; on SQLite the quoted identifier degrades to
       * a string literal and the read silently succeeds unordered.
       * Separate from `app` deliberately: `app` also drives single-select
       * option ordering, so passing it purely to reach the primary key would
       * change how an EXPLICIT sort is emitted too.
       */
      readonly primaryKey?: SortPrimaryKey
      /** The text fields of `tableName`: a sort on one compares them ignoring case. */
      readonly caseFoldedSortFields?: readonly CaseFoldedSortField[]
      /** The app's tables: a window of a table with computed columns is chosen on its stored rows. */
      readonly tables?: App['tables']
    }) => Effect.Effect<readonly Record<string, unknown>[], TableReadError>

    readonly listTrash: (config: {
      readonly session: Readonly<UserSession>
      readonly tableName: string
      readonly filter?: QueryFilter
      /** Lookups to evaluate as empty for this reader, as `listRecords` takes them. */
      readonly lookupMasks?: readonly LookupReadMask[]
      readonly sort?: string
      /** Columns the read never carries, as `listRecords` takes them (a sheet's document). */
      readonly omitColumns?: readonly string[]
    }) => Effect.Effect<readonly Record<string, unknown>[], TableReadError>

    readonly getRecord: (
      session: Readonly<UserSession>,
      tableName: string,
      recordId: string,
      includeDeleted?: boolean
    ) => Effect.Effect<Record<string, unknown> | null, DatabaseError>

    /** Insert a record, its many-to-many `links` and its `accounts` in ONE transaction. */
    readonly createRecord: (
      session: Readonly<UserSession>,
      tableName: string,
      fields: Readonly<Record<string, unknown>>,
      written: RecordWriteExtras<RecordLinkWrite>
    ) => Effect.Effect<
      Record<string, unknown>,
      DatabaseError | UniqueConstraintViolationError | ForeignKeyViolationError
    >

    /**
     * Update a record, add its many-to-many `links` and remove its `unlinks`,
     * in ONE transaction: when any part fails, none of it is kept.
     *
     * With no `fields` only the links change, answering the stored row or `{}`.
     * `expectedUpdatedAt` is the optimistic-lock token the caller last read,
     * compared with the stored `updated_at` (to the ms) inside the write, so two
     * edits from one read cannot both apply: the loser fails with
     * {@link StaleWriteError}; no token, no `updated_at` or a bad token skips it.
     * `auditContext` names the surface the change was made through (a form edit).
     * `judge`: the rules, judged in the transaction ({@link InTransactionRuleJudge}).
     */
    readonly updateRecord: (
      session: Readonly<UserSession>,
      tableName: string,
      recordId: string,
      params: {
        readonly fields: Readonly<Record<string, unknown>>
        readonly app?: App
        readonly links?: readonly RecordLinkWrite[]
        readonly unlinks?: readonly RecordLinkWrite[]
        readonly expectedUpdatedAt?: string
        readonly auditContext?: Readonly<Record<string, string>>
        /** The reviewed AI fields whose waiting proposal the write accepts, recorded in its history entry. */
        readonly acceptedProposals?: readonly string[]
        readonly writeOnce?: readonly string[] // written only while empty, else ValidationError
        readonly accounts?: RecordWriteExtras<RecordLinkWrite>['accounts']
        readonly judge?: InTransactionRuleJudge
        readonly draftsOn?: InTransactionDrafts // merged into `fields` on the row the transaction read
        /** The write-only columns stored encrypted, as on `createRecord`. */
        readonly encrypted: EncryptedColumns
      }
    ) => Effect.Effect<Record<string, unknown>, UpdateRecordFailure>

    readonly deleteRecord: DeleteRecord

    readonly permanentlyDeleteRecord: PermanentlyDeleteRecord

    /**
     * Bring a record back from the trash. `judge`: the rules, judged in the
     * transaction on the trashed row as it will stand restored
     * ({@link InTransactionRuleJudge}); a refusal restores nothing.
     */
    readonly restoreRecord: (
      session: Readonly<UserSession>,
      tableName: string,
      recordId: string,
      judge?: InTransactionRuleJudge
    ) => Effect.Effect<Record<string, unknown> | null, DatabaseError | BusinessRuleViolationError>

    readonly computeAggregations: (config: {
      readonly session: Readonly<UserSession>
      readonly tableName: string
      readonly filter?: QueryFilter
      /**
       * Lookups to evaluate as empty on the rows whose linked record the reader
       * may not read, wherever the query names them (filter, sort, aggregate).
       */
      readonly lookupMasks?: readonly LookupReadMask[]
      readonly includeDeleted?: boolean
      readonly aggregate: AggregateQuery
      /** The app's tables: an aggregate of a table with computed columns reads its stored rows. */
      readonly tables?: App['tables']
    }) => Effect.Effect<AggregationResult, TableReadError>

    /**
     * Group the matching records in the database: one `GROUP BY` per prefix of `levels`,
     * one array per depth with one row per group. The rows read are bounded by the number of
     * groups, never by the table. With `maxGroups`, a depth reads at most one group past it,
     * so the caller can refuse a wider grouping unread. `firstLevelLimit`: the first groups.
     */
    readonly computeGroupedAggregations: (config: {
      readonly tableName: string
      readonly filter?: QueryFilter
      readonly lookupMasks?: readonly LookupReadMask[]
      readonly includeDeleted?: boolean
      readonly levels: readonly GroupLevel[]
      readonly aggregate: AggregateQuery
      readonly order: GroupOrder
      readonly maxGroups?: number
      readonly firstLevelLimit?: number
    }) => Effect.Effect<readonly (readonly GroupedAggregationRow[])[], TableReadError>

    /**
     * Resolve `many-to-many` field values from junction tables for a
     * set of source records. Returns `recordId -> fieldName -> relatedIds`.
     * `'every'` reads the links of every record of the table, with no id list
     * in the query.
     */
    readonly readManyToMany: (input: {
      readonly sourceTable: string
      readonly sourceIds: readonly (string | number)[] | 'every'
      readonly fields: readonly ManyToManyFieldRead[]
    }) => Effect.Effect<Record<string, Record<string, readonly (string | number)[]>>, DatabaseError>

    /**
     * Resolve the human label behind a relationship's stored key, for every
     * related table a listed page of records points at.
     *
     * A relationship column holds an identifier; a field declaring
     * `displayField` has named the column that identifies the related row to a
     * person. This reads that column WITHOUT touching the stored key, so the
     * filters, editors and write path keep the identifier they store.
     *
     * Returns `"<relatedTable>.<displayField>" -> id -> label`, each label read
     * through `localize` when given. A missing row or empty label has no entry.
     */
    readonly readRelatedLabels: (
      requests: readonly {
        readonly relatedTable: string
        readonly displayField: string
        readonly ids: readonly (string | number)[]
        readonly localize?: (label: unknown) => string | undefined
      }[]
    ) => Effect.Effect<Record<string, Record<string, string>>, DatabaseError>
  } & TableFileReferences &
    StoredWriteOnlyValues &
    DayWindowRead
>()('TableRepository') {}
