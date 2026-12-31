/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context, Data, type Effect } from 'effect'
import type { AuditLogEntry } from '@/domain/models/api/admin/audit-log/entry'

/**
 * The files of one store, carried by the operator on the host to the store
 * the server uses (`sovrium storage transfer`): the database's files to the
 * bucket or folder the `STORAGE_*` variables now name. Every read and write
 * is of the install this host would boot (same `DATABASE_URL`, data directory
 * and `STORAGE_*` variables), with no server running. A file's key carries
 * its uploader's file name: it never leaves this port.
 */

/** A read or a write of the transfer that failed, with what was being done. */
export class StoreTransferError extends Data.TaggedError('StoreTransferError')<{
  readonly action: string
  readonly cause: unknown
}> {}

/** The store the server would use, as the `STORAGE_*` variables name it. */
export type TransferTarget =
  | { readonly kind: 'store'; readonly store: string; readonly provider: string }
  /** The variables cannot be read: the name of the one at fault, when one is. */
  | { readonly kind: 'unreadable'; readonly variable: string | undefined }

/** One file the source store holds: its record, never named outside the port. */
export interface TransferFile {
  readonly id: string
  readonly size: number
}

/** How copying one file to the target ended: checked identical, or not. */
export type CopyVerdict = 'verified' | 'mismatch'

export class StoreTransfer extends Context.Service<
  StoreTransfer,
  {
    /** Whether a server holds the install's lock, so its files may change under the transfer. */
    readonly serverRunning: Effect.Effect<boolean, StoreTransferError>
    /** The store the server uses. */
    readonly target: Effect.Effect<TransferTarget>
    /** The files kept in the database: every settled record whose bytes are there. */
    readonly databaseFiles: Effect.Effect<readonly TransferFile[], StoreTransferError>
    /**
     * Write one file to the target store, an object already at its key
     * replaced, then read it back and compare its size and SHA-256 with the
     * database's copy.
     */
    readonly copy: (file: TransferFile) => Effect.Effect<CopyVerdict, StoreTransferError>
    /**
     * Record a copied file on the target store and drop the database's copy,
     * in one transaction.
     */
    readonly settle: (
      file: TransferFile,
      target: Extract<TransferTarget, { kind: 'store' }>
    ) => Effect.Effect<void, StoreTransferError>
    /** Write the transfer's audit entry. */
    readonly record: (entry: Readonly<AuditLogEntry>) => Effect.Effect<void, StoreTransferError>
  }
>()('StoreTransfer') {}
