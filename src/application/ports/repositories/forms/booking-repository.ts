/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context, Data, type Effect } from 'effect'
import type { WithinOrganization } from '@/application/ports/services/organization-boundary'

/** Database error for the bookings of appointment questions. */
export class BookingDatabaseError extends Data.TaggedError('BookingDatabaseError')<{
  readonly cause: unknown
}> {}

/** The fields of an app table a booking is written into (`bind`), and the table. */
export interface BookingColumns {
  readonly table: string
  readonly start: string
  readonly end: string
  readonly seat: string
  readonly status: string
  readonly timezone?: string | undefined
}

/** A live row holding a place: its record id, when it starts and ends (epoch ms). */
export interface BookedRow {
  readonly id: string
  readonly start: number
  readonly end: number
}

/** A booking as its private link reads it. */
export interface BookingRecord {
  readonly id: string
  readonly start: number
  readonly end: number
  readonly status: string | undefined
  readonly seat: number | undefined
  readonly timezone: string | undefined
  /** The answer of the form's email question, where the mails go. */
  readonly email: string | undefined
}

/** One private link, as `system.booking_links` keeps it: never the token, only its digest. */
export interface BookingLink {
  readonly digest: string
  readonly formName: string
  readonly question: string
  readonly tableName: string
  readonly recordId: string
  readonly language: string | undefined
  readonly moves: number
  readonly startsAt: Date
}

/**
 * The bookings of appointment questions: the rows of the form's app table
 * that hold a place, and `system.booking_links`, the digests of the private
 * links that cancel or move them.
 */
export class BookingRepository extends Context.Service<
  BookingRepository,
  WithinOrganization<{
    /**
     * The live rows holding a place that overlap `[from, to)`: a seat set,
     * whatever the status, not in the trash. One read of the table.
     */
    readonly occupiedBetween: (
      columns: BookingColumns,
      window: { readonly from: number; readonly to: number }
    ) => Effect.Effect<ReadonlyArray<BookedRow>, BookingDatabaseError>

    /**
     * A live booking row (not in the trash), with its email answer; none when
     * there is none. With `lock`, inside a transaction, the row is held until
     * the commit, so the change it guards sees it as it is written.
     */
    readonly readBooking: (
      columns: BookingColumns & { readonly email: string },
      recordId: string,
      options?: { readonly lock?: boolean }
    ) => Effect.Effect<BookingRecord | undefined, BookingDatabaseError>

    /** Keep a new link's digest. */
    readonly saveLink: (link: BookingLink) => Effect.Effect<void, BookingDatabaseError>

    /** The link a digest is, if it is kept. */
    readonly findLink: (
      digest: string
    ) => Effect.Effect<BookingLink | undefined, BookingDatabaseError>

    /**
     * Spend a link: delete its row, answering the row this call deleted, or
     * none. Of two calls spending one link at once, one gets the row: inside a
     * transaction the delete holds the row until the commit.
     */
    readonly spendLink: (
      digest: string
    ) => Effect.Effect<BookingLink | undefined, BookingDatabaseError>

    /** Delete every link of one record of a table: a booking deleted for good takes them with it. */
    readonly deleteLinksOfRecord: (
      tableName: string,
      recordId: string
    ) => Effect.Effect<void, BookingDatabaseError>

    /** Delete every link whose booking started before `before`; the count deleted. */
    readonly sweepStartedLinks: (before: Date) => Effect.Effect<number, BookingDatabaseError>
  }>
>()('BookingRepository') {}
