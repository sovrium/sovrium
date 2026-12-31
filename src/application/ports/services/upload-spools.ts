/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context } from 'effect'

/**
 * An upload being spooled: where its bytes wait, slice by slice, while they
 * arrive, so memory holds one slice at a time whatever the file's size.
 */
export interface UploadSpool {
  /** Append one slice; it is on disk once the promise resolves. */
  readonly write: (slice: Uint8Array) => Promise<void>
  /** Close the spool once every slice is written: the upload, as a `Blob` read from disk. */
  readonly finish: () => Promise<Blob>
  /** Remove the spool. Never fails: a file left behind is in the temporary directory. */
  readonly discard: () => Promise<void>
}

/** What opens a spool. */
export interface UploadSpoolsShape {
  /**
   * Open a fresh spool, readable and writable by this process alone: in the
   * process's own private directory, or in `directory` when the operator named
   * one (`UPLOAD_SPOOL_DIR`). Rejects when the directory is not private.
   */
  readonly open: (directory: string | undefined) => Promise<UploadSpool>
}

/**
 * The spools uploads arrive in, on every road that receives an upload as it
 * arrives (the bucket routes, a hosted form's files). Nothing in a spool is
 * ever visible as a stored file: only a complete upload that passed its caps
 * is handed to the store, and the spool is removed whatever the outcome.
 */
export class UploadSpools extends Context.Service<UploadSpools, UploadSpoolsShape>()(
  'UploadSpools'
) {}
