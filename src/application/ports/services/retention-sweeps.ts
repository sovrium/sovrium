/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The destructive sweeps the engine runs on a schedule, as the application
 * reaches them.
 *
 * Each sweep is database work with its own transactions, batching and
 * dialect handling, so it lives in infrastructure; the daily crons call it
 * there. Their on-demand twins — the internal-scheduler trigger routes a test
 * fires deterministically — reach the SAME sweep through this port and a
 * use-case, so an HTTP handler never imports database behaviour.
 */

import { Context, Data, type Effect } from 'effect'
import type { AccountRemovalRefusal } from '@/application/ports/contracts/account-removal-refusal'
import type { AuthDatabaseError } from '@/application/ports/repositories/auth/auth-repository'
import type { OrganizationMemberDatabaseError } from '@/application/ports/repositories/auth/organization-member-repository'
import type { App } from '@/domain/models/app'

/** A sweep that could not finish. `sweep` names it; `cause` is its own error. */
export class RetentionSweepError extends Data.TaggedError('RetentionSweepError')<{
  readonly sweep: string
  readonly cause: unknown
}> {}

/**
 * What erasing one account's rows held in outside databases came to: every row
 * erased, and whether there was any (`rows`); the erasure deferred on the first
 * connection that failed, with the kind of failure (never a value); or no row
 * read nor touched because her account never verified the address that would
 * find them, naming the tables left (her account is erased all the same).
 */
export type ElsewhereErasureOutcome =
  | { readonly status: 'erased'; readonly rows: boolean }
  | { readonly status: 'deferred'; readonly connection: string; readonly kind: string }
  | {
      readonly status: 'skipped'
      readonly reason: 'address-not-verified'
      readonly tables: readonly string[]
    }

/**
 * What the outside step of an erasure came to, at once or on its date: what
 * erasing her rows there came to, or why her account may not go, asked before
 * any outside row was read.
 */
export type ElsewhereStepOutcome =
  ElsewhereErasureOutcome | { readonly status: 'refused'; readonly refusal: AccountRemovalRefusal }

/**
 * Erase one account's rows held in outside databases; a deferral keeps her
 * account for a later sweep. It fails when the app's own database could not be
 * read, which it is before the first of those rows: none was touched then.
 */
export type HeldElsewhereErasure = (
  userId: string
) => Effect.Effect<ElsewhereErasureOutcome, AuthDatabaseError>

/** {@link HeldElsewhereErasure}, once the account was found free to go; it fails for the same cause alone. */
export type ElsewhereStep = (
  userId: string
) => Effect.Effect<ElsewhereStepOutcome, AuthDatabaseError | OrganizationMemberDatabaseError>

export class RetentionSweeps extends Context.Service<
  RetentionSweeps,
  {
    /**
     * Delete the automation runs that ended before the run-history window, then
     * empty those that still name a person whose account was erased; answers how
     * many it deleted.
     */
    readonly pruneAutomationRuns: Effect.Effect<number, RetentionSweepError>
    /** Delete every table's rows past its declared retention window; answers the count per table. */
    readonly purgeExpiredTableRows: (
      app: App
    ) => Effect.Effect<Readonly<Record<string, number>>, RetentionSweepError>
    /** Delete the notifications past `notifications.retention.days`; answers how many. */
    readonly purgeReadNotifications: (
      app: Pick<App, 'notifications'>
    ) => Effect.Effect<number, RetentionSweepError>
    /**
     * Delete the analytics events of `appName` (and of the default name rows
     * written without one carry) older than `retentionDays`, 365 when unset;
     * answers how many.
     */
    readonly purgeExpiredAnalyticsEvents: (
      appName: string,
      retentionDays: number | undefined
    ) => Effect.Effect<number, RetentionSweepError>
    /** Delete the activity-log rows past the retention window; answers how many. */
    readonly purgeExpiredActivityLogs: Effect.Effect<number, RetentionSweepError>
    /**
     * Erase every account whose scheduled erasure is due, with its rows in the
     * app's tables; answers how many were erased (a deferred one is not).
     * `eraseElsewhere`, when given, runs first for each due account: her rows in
     * the tables whose rows live in an outside database, unless her account may
     * not go. A deferral keeps her account for a later sweep, so her address is
     * still known to find them.
     */
    readonly purgeDueAccounts: (
      app: App,
      eraseElsewhere?: ElsewhereStep
    ) => Effect.Effect<number, RetentionSweepError>
    /**
     * Delete the device codes and verification rows (passkey challenges,
     * emailed codes, link tokens) whose expiry has passed, and the OAuth
     * clients a metadata document named that nobody connected within an hour,
     * and those registered without a session nobody connected within a day;
     * answers how many went from each.
     */
    readonly purgeExpiredAuthRows: Effect.Effect<
      {
        readonly deviceCodes: number
        readonly verifications: number
        readonly metadataDocumentClients: number
        readonly registeredClients: number
      },
      RetentionSweepError
    >
  }
>()('RetentionSweeps') {}
