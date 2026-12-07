/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context } from 'effect'

/**
 * The ledger of uploads in progress: one per process, read by every road that
 * spools an upload while it arrives (the bucket routes, a hosted form's files).
 *
 * Each upload opens a holding before its body is read, and reserves each
 * slice before it writes it. The quota counts what the others reserved
 * (`STORAGE_MAX_TOTAL_SIZE`, `507`), and so does the spool cap
 * (`UPLOAD_SPOOL_MAX_BYTES`, `503`). The holding is given back on every
 * outcome: stored (once the catalogue records the file, so it may count twice
 * for an instant, never zero times), refused, cut, abandoned, or stopped
 * because its request was answered in its handler's place.
 */

/** Why an upload is refused before its body is read. */
export type UploadOpenRefusal =
  /** Its client address already has the most uploads in progress it may have (`429`). */
  | 'too-many'
  /** Others in progress already fill the spool cap, or its declared length would pass it (`503`). */
  | 'spool-full'

/** One upload's place in the ledger. */
export interface UploadHolding {
  /**
   * Reserve `bytes` more, before they are written: `spool-full` when they
   * would take the uploads in progress past the spool cap and this is not the
   * oldest of them (an upload arriving alone is never refused by the cap).
   */
  readonly reserve: (bytes: number) => 'reserved' | 'spool-full'
  /** The bytes every other upload in progress has reserved. */
  readonly othersReserved: () => number
  /** Give the reservation back. Idempotent: the first call counts. */
  readonly release: () => void
}

/** The ledger of the process. */
export interface UploadLedgerShape {
  /**
   * Open the holding of a new upload from `address`, or refuse it: the
   * per-address bound first (`429`), then the spool cap (`503`).
   */
  readonly open: (upload: {
    readonly address: string | undefined
    /** The length its request declares, when the whole body is the file. */
    readonly declared?: number | undefined
  }) => UploadHolding | UploadOpenRefusal
  /** The bytes every upload in progress has reserved. */
  readonly reserved: () => number
}

/**
 * The ledger of the process, as a service: the upload routes and a hosted
 * form's files open their holding through it, so a route never reaches the
 * ledger's implementation.
 */
export class UploadLedger extends Context.Service<UploadLedger, UploadLedgerShape>()(
  'UploadLedger'
) {}
