/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { CommentRepository } from '@/application/ports/repositories/comment-repository'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { updateCommentStatusProgram } from './comment-programs'
import type { UserSession } from '@/application/ports/contracts/user-session'

const ODILE = { userId: 'user-odile' } as unknown as UserSession

/** A comment waiting on record 7 of the suppliers, whose record is there or not. */
const queueWith = (recordExists: boolean) => {
  const changed: string[] = []
  const waiting = { id: 'comment-1', tableId: 'suppliers', recordId: '7', userId: null }
  const at = new Date('2026-12-15T10:00:00.000Z')
  const repository = {
    getForAuth: () => Effect.succeed(waiting),
    checkRecordExists: () => Effect.succeed(recordExists),
    updateStatus: ({ status }: { readonly status: string }) => {
      changed.push(status)
      return Effect.succeed({ ...waiting, content: 'Late.', status, createdAt: at, updatedAt: at })
    },
  } as unknown as CommentRepository['Service']
  return { repository, changed }
}

const approve = (repository: CommentRepository['Service'], recordId: string) =>
  Effect.runPromise(
    updateCommentStatusProgram({
      session: ODILE,
      commentId: 'comment-1',
      tableName: 'suppliers',
      address: { recordId, tableKeys: ['1', 'suppliers'] },
      status: 'approved',
    }).pipe(Effect.provideService(CommentRepository, repository), withinReach(NEUTRAL_REACH))
  )

describe('updateCommentStatusProgram', () => {
  test('moderates a comment of the record it is addressed through', async () => {
    const { repository, changed } = queueWith(true)
    expect((await approve(repository, '7'))?.status).toBe('approved')
    expect(changed).toEqual(['approved'])
  })

  test('changes nothing through another record', async () => {
    const { repository, changed } = queueWith(true)
    expect(await approve(repository, '8')).toBeUndefined()
    expect(changed).toEqual([])
  })

  test('changes nothing while the record is in the trash', async () => {
    const { repository, changed } = queueWith(false)
    expect(await approve(repository, '7')).toBeUndefined()
    expect(changed).toEqual([])
  })
})
