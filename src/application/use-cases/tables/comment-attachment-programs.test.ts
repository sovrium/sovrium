/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { CommentAttachmentRepository } from '@/application/ports/repositories/comment-attachment-repository'
import { CommentRepository } from '@/application/ports/repositories/comment-repository'
import { ImageTransformService } from '@/application/ports/services/image-transform-service'
import { ImageVariantCache } from '@/application/ports/services/image-variant-cache'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { StorageService } from '@/application/ports/services/storage-service'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { readThreadCommentFile } from './comment-attachment-programs'
import type { UserSession } from '@/application/ports/contracts/user-session'

const LEA = { userId: 'user-lea' } as unknown as UserSession

/** Léa's comment on record 7 of the suppliers, whose record is there or not; counts file lookups. */
const readQuote = async (recordExists: boolean) => {
  const lookups = { count: 0 }
  const comments = {
    getWithUser: () =>
      Effect.succeed({
        ...{ id: 'comment-1', tableId: 'suppliers', recordId: '7' },
        ...{ userId: 'user-lea', status: 'approved' },
      }),
    checkRecordExists: () => Effect.succeed(recordExists),
  } as unknown as CommentRepository['Service']
  const lookedUp = () => {
    lookups.count += 1
    return Effect.undefined
  }
  const attachments = new Proxy({}, { get: () => lookedUp })
  const read = readThreadCommentFile({
    session: LEA,
    tableName: 'suppliers',
    address: { recordId: '7', tableKeys: ['1', 'suppliers'] },
    commentId: 'comment-1',
    attachmentId: 'file-1',
    viewerIsAdmin: true,
  }).pipe(
    Effect.provideService(CommentRepository, comments),
    Effect.provideService(
      CommentAttachmentRepository,
      attachments as CommentAttachmentRepository['Service']
    ),
    // The attachment row is looked up first, and none is found: neither of these is reached.
    Effect.provideService(StorageService, {} as StorageService['Service']),
    Effect.provideService(ImageTransformService, {} as ImageTransformService['Service']),
    Effect.provideService(ImageVariantCache, {} as ImageVariantCache['Service']),
    withinReach(NEUTRAL_REACH)
  )
  return { file: await Effect.runPromise(read), lookups: lookups.count }
}

describe('readThreadCommentFile', () => {
  test('looks the file up while the record is there', async () => {
    expect((await readQuote(true)).lookups).toBe(1)
  })

  test('answers no file, an admin included, while the record is in the trash', async () => {
    expect(await readQuote(false)).toEqual({ file: undefined, lookups: 0 })
  })
})
