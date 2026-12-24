/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { QueryFilter } from './query-filter'
import type { LookupReadMask } from './table-repository'
import type { DatabaseError, UncompilableFilterOperatorError } from '@/domain/errors'
import type { App } from '@/domain/models/app'
import type { Effect } from 'effect'

/**
 * How a field places a record on a day: an `instant` (a date-time) by the
 * instants each day starts and ends at in its zone, a `day` (a date) by the
 * day it stores.
 */
export type DayFieldKind = 'instant' | 'day'

/** One day of a window: its label and, for an instant field, the instants it starts and ends at. */
export interface WindowDay {
  readonly day: string
  /** ISO instant the day starts at in the field's zone (an `instant` field), else the label. */
  readonly from: string
  /** ISO instant the next day starts at (an `instant` field), else the label. */
  readonly until: string
}

/**
 * Which records of the window the read answers, never every one: the first
 * `perDay` of each day in day order (`first`), or one day's records from
 * `offset`, at most `limit` of them (`day`).
 */
export type DayWindowKeep =
  | { readonly kind: 'first'; readonly perDay: number }
  | {
      readonly kind: 'day'
      readonly day: string
      readonly offset: number
      readonly limit: number
    }

/** A read of the records covering a run of days, counted per day by the database. */
export interface DayWindowQuery {
  readonly tableName: string
  readonly filter?: QueryFilter
  readonly includeDeleted?: boolean
  /** Lookups evaluated as empty where the reader may not read the linked row. */
  readonly lookupMasks?: readonly LookupReadMask[]
  /** The field a record starts on, and the one it ends on, each with its kind. */
  readonly start: { readonly field: string; readonly kind: DayFieldKind }
  readonly end?: { readonly field: string; readonly kind: DayFieldKind }
  readonly days: readonly WindowDay[]
  readonly keep: DayWindowKeep
  /** Projected select list, as `listRecords` takes it. */
  readonly columns?: readonly string[]
  readonly omitColumns?: readonly string[]
  /** The app's tables: a table with computed columns pairs its stored rows with the days. */
  readonly tables?: App['tables']
}

/** One day of the window, as the database counted it. */
export interface DayFigure {
  readonly day: string
  /** Every record covering the day that the read's filter admits. */
  readonly count: number
  /** The answered records covering the day. */
  readonly ids: readonly (string | number)[]
}

/** The answered records, each day's figure, and how many records cover the window. */
export interface DayWindowAnswer {
  readonly rows: readonly Record<string, unknown>[]
  readonly days: readonly DayFigure[]
  readonly total: number
}

/** The question `TableRepository` answers about the days a calendar draws. */
export interface DayWindowRead {
  /**
   * The records covering each day of `days`, counted per day by the database
   * over every record the filter admits (the reader's rules and the trash
   * included): a record spanning days counts on each day it covers.
   */
  readonly readDayWindow: (
    query: DayWindowQuery
  ) => Effect.Effect<DayWindowAnswer, DatabaseError | UncompilableFilterOperatorError>
}
