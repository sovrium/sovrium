/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The ledger of received email (`system.inbound_emails`), as the email
 * trigger's use-cases see it.
 *
 * One row per accepted message, started or skipped: what deduplication, the
 * per-sender and daily ceilings, the retention sweep and the export and
 * erasure by address read. It never holds a body, a header beyond the ids and
 * the subject, a recipient list or a token.
 */

import { Context, Data } from 'effect'
import type { Effect } from 'effect'

/** A ledger read or write that failed. */
export class InboundEmailDatabaseError extends Data.TaggedError('InboundEmailDatabaseError')<{
  readonly cause: unknown
}> {}

/** One stored attachment of a row, as the storage catalog records it. */
export interface InboundEmailStoredFile {
  readonly key: string
  readonly bucket: string | undefined
  readonly contentType: string
  readonly size: number
}

/** One ledger row as it is written. */
export interface InboundEmailRowInput {
  readonly automationName: string
  readonly source: 'relay'
  readonly messageId: string
  readonly threadId: string
  /** Lower-cased by the repository. */
  readonly fromAddress: string
  /** Cut by the caller to the ledger's length. */
  readonly subject: string
  readonly sizeBytes: number
  readonly status: 'started' | 'skipped'
  readonly reason: string | undefined
  readonly runId: string | undefined
  readonly fileIds: readonly string[]
  /** Whether the operator's mail server verified the sender; a row claiming the address without it may be forged. */
  readonly senderVerified: boolean
}

/** One ledger row as it is read back, with the files it stored. */
export interface InboundEmailRow extends InboundEmailRowInput {
  readonly id: string
  readonly receivedAt: Date
  readonly files: readonly InboundEmailStoredFile[]
}

/** Whose rows a sweep reads: one automation's, or those of every automation not listed. */
export type InboundEmailRowScope =
  { readonly automationName: string } | { readonly notAmong: readonly string[] }

/** The ceilings a started message is counted against, inside the lock. */
export interface InboundEmailCeilings {
  readonly perSenderPerHour: number
  readonly perDay: number
  readonly hourSince: Date
  readonly daySince: Date
}

/** What claiming a message wrote. */
export type InboundEmailClaim =
  | { readonly kind: 'duplicate' }
  /** A message too complex to read, past the day's ceiling: no row is written. */
  | { readonly kind: 'unrecorded' }
  | {
      readonly kind: 'recorded'
      readonly id: string
      readonly status: 'started' | 'skipped'
      readonly reason: string | undefined
    }

type Io<A> = Effect.Effect<A, InboundEmailDatabaseError>

export class InboundEmailRepository extends Context.Service<
  InboundEmailRepository,
  {
    /**
     * Record one accepted message, once, under the automation's lock: a message
     * id the automation already holds answers `duplicate` and writes nothing;
     * a `started` row past the sender's hourly or the automation's daily
     * ceiling (`ceilings`, counted inside the lock) is written skipped instead.
     * A `too-complex` row counts against the daily ceiling; with `ceilings`,
     * one past it writes nothing (`unrecorded`). Answers the row as written.
     */
    readonly claim: (input: {
      readonly row: InboundEmailRowInput
      readonly ceilings?: InboundEmailCeilings
    }) => Io<InboundEmailClaim>
    /** Name the run a claimed row started, and the files it stored. */
    readonly attachRun: (input: {
      readonly id: string
      readonly runId: string
      readonly fileIds: readonly string[]
    }) => Io<void>
    /** Delete a claimed row whose run could not start: the mail server delivers it again. */
    readonly forget: (id: string) => Io<void>
    /** Every row from `address` (compared lower-cased), oldest first. */
    readonly listFrom: (address: string) => Io<readonly InboundEmailRow[]>
    /**
     * The rows received before `cutoff`, at most `limit` of them: of one
     * automation, or of every automation not among `notAmong` (those that no
     * longer declare an email trigger).
     */
    readonly listReceivedBefore: (input: {
      readonly of: InboundEmailRowScope
      readonly cutoff: Date
      readonly limit: number
    }) => Io<readonly InboundEmailRow[]>
    /**
     * Hard-delete every run the messages `rows` led to: the runs they started,
     * these started again, and every run one of them started, at any depth. The
     * rows stay, so a deletion that stops half-way is taken up from them.
     * Answers how many runs went.
     */
    readonly deleteRunsOf: (rows: readonly InboundEmailRow[]) => Io<number>
    /**
     * {@link deleteRunsOf} for everything received from `address` (compared
     * lower-cased), a run whose message is no longer kept included.
     */
    readonly deleteRunsFrom: (address: string) => Io<number>
    /**
     * Hard-delete the runs a message no longer kept led to: at once when the run
     * they go back to left with it, past the retention of `past` when it stayed.
     * Answers how many runs went.
     */
    readonly deleteRunsLeft: (past: {
      readonly byAutomation: ReadonlyMap<string, Date>
      readonly otherwise: Date
    }) => Io<number>
    /** Hard-delete rows, once their runs went. Answers how many rows went. */
    readonly deleteRows: (rows: readonly InboundEmailRow[]) => Io<number>
  }
>()('InboundEmailRepository') {}
