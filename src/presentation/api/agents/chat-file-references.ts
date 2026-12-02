/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The records API's file reference check on a chat write.
 *
 * A value naming a stored file is accepted only where the records API would
 * accept it from the person who asked: catalogued in the column's bucket, and
 * downloadable by her. On an update, a key each written row already holds in
 * that field is no new reference. A refused reference refuses the whole write,
 * with the records API's one message, before anything is written.
 */

import { Effect } from 'effect'
import { buildSyntheticSession } from '@/application/use-cases/automations/build-guest-session'
import { validateAttachmentReferences } from '@/application/use-cases/buckets/validate-attachment-references'
import { readHeldAttachmentRows } from '@/application/use-cases/tables/held-attachment-rows'
import { resolveStoragePublicAccess } from '@/domain/models/process-env/storage/storage-public-access'
import type { App } from '@/domain/models/app'

/**
 * Why a chat write of `data` into `tableName` names a file the asker may not
 * reach, or `undefined` when every file it names is admissible. `recordIds`
 * are the rows an update writes; a create names none.
 */
export const chatFileReferenceRefusal = (input: {
  readonly caller: { readonly app: App; readonly userId: string; readonly userRole: string }
  readonly tableName: string
  readonly data: Readonly<Record<string, unknown>>
  readonly recordIds: readonly string[]
}) => {
  const { caller, tableName, data, recordIds } = input
  const { app } = caller
  const session = buildSyntheticSession(caller.userId)
  const servedTo = { userId: caller.userId }
  return readHeldAttachmentRows({
    session,
    app,
    tableName,
    recordIds,
    fields: data,
    servedTo,
  }).pipe(
    Effect.flatMap((held) =>
      validateAttachmentReferences({
        scope: { app, tableName },
        fields: data,
        writer: { authenticated: true, role: caller.userRole, userId: caller.userId },
        publicAccess: resolveStoragePublicAccess(process.env),
        held,
      })
    ),
    Effect.as<string | undefined>(undefined),
    // A refusal, or a catalog that cannot be read, is the turn's answer: nothing is written.
    Effect.catch((refused) => Effect.succeed<string | undefined>(refused.message)),
    Effect.withSpan('agents.chat-file-reference-refusal')
  )
}
