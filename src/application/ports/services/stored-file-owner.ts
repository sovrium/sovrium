/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { OrganizationBoundary } from './organization-boundary'
import type { StorageError } from './storage-service'
import type { Effect } from 'effect'

/**
 * What the catalog says of whose a file is, in an app serving several customer
 * organisations: `ofNobody` marks one filed under none (a file of staff, of a
 * visitor, of a job that attached it to nothing), told only to a caller whose
 * reads are limited. Her own work inside an organisation may read such a file;
 * whoever hands it to a PERSON asks `readsFileOfNobody` first.
 */
export interface StoredFileOwner {
  readonly ofNobody?: true
}

/** What the catalog records about one stored file: what a bucket's file condition reads, and its size. */
export type StoredFileFacts = {
  readonly contentType: string
  readonly size: number
  readonly uploadedBy?: string
} & StoredFileOwner

/** The one change of whose a file is. */
export interface FiledStorage {
  /**
   * File those of `keys` that belong to nobody under the organisation the
   * caller works in, once a record of hers names them. A file of an
   * organisation keeps it, and a caller who works in none files nothing.
   *
   * `from` names the one organisation whose files move too: the one a person
   * worked in when she sent the file she gives to the organisation she opens.
   * Whoever asks has judged that they may. For a caller who works in none, the
   * files of `from` become nobody's again: the undo of an opening.
   */
  readonly fileUnderOrganization: (
    keys: readonly string[],
    from?: string
  ) => Effect.Effect<void, StorageError, OrganizationBoundary>
}
