/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isGuestSession } from '@/domain/models/app/auth/guest-session'
import type { AttachmentWriter } from './validate-attachment-references'
import type { FileStoredForWrite } from '@/application/ports/services/files-stored-for-write'

/**
 * Who names the files a record write stores, which every write has to say. The
 * write asks it once, on the values it is about to store.
 *
 * - `writer`: somebody, who may name a file her column's bucket holds and she
 *   may download, one the write itself stored, or one the field already held.
 * - `nobody`: no person is asked, and the reason says what may be named then.
 *   `seeded`: the operator puts the files in place himself. `configured`: the
 *   app's own configuration wrote the value. `stored-by-the-engine`: exactly
 *   the `files` the engine stored for this field. `names-none`: a road that
 *   writes no file at all, on which any new one is refused.
 */
export type FilesNamedBy =
  | { readonly asks: 'writer'; readonly writer: AttachmentWriter }
  | { readonly asks: 'nobody'; readonly because: 'seeded' | 'configured' | 'names-none' }
  | {
      readonly asks: 'nobody'
      readonly because: 'stored-by-the-engine'
      readonly files: readonly FileStoredForWrite[]
    }

/** What a write that stores no file says: any file it came to name is refused. */
export const NAMES_NO_FILE: FilesNamedBy = { asks: 'nobody', because: 'names-none' }

/** What the operator's own seed says: he puts the files in place himself. */
export const NAMED_BY_THE_SEED: FilesNamedBy = { asks: 'nobody', because: 'seeded' }

/** Whoever sends a request: the person its session names, else somebody signed out. */
export const signedInWriter = (
  session: { readonly userId: string; readonly role: string } | undefined
): AttachmentWriter =>
  session === undefined
    ? { authenticated: false }
    : { authenticated: true, role: session.role, userId: session.userId }

/**
 * The person `userId` with the role she writes under, or whoever is signed
 * out: her session says which, whatever her role is called.
 */
export const namedByPerson = (userId: string, role: string): FilesNamedBy => ({
  asks: 'writer',
  writer: isGuestSession(userId) ? { authenticated: false } : { authenticated: true, role, userId },
})
