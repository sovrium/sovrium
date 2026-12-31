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
import { DatabaseError } from '@/domain/errors'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { createCommentProgram } from './comment-create-programs'
import type { UserSession } from '@/application/ports/contracts/user-session'

/** Léa, signed in. */
const LEA: UserSession = {
  id: 'session-lea',
  userId: 'user-lea',
  token: 't',
  expiresAt: new Date('2027-01-01T00:00:00.000Z'),
  createdAt: new Date('2026-12-15T09:00:00.000Z'),
  updatedAt: new Date('2026-12-15T09:00:00.000Z'),
  ipAddress: null,
  userAgent: null,
  impersonatedBy: null,
  activeOrganizationId: null,
  signInMethod: null,
}

/** The row the insert answers for Léa's comment. */
const SAVED = {
  id: 'comment-1',
  tableId: '1',
  recordId: '7',
  userId: 'user-lea',
  content: 'Signed quote attached.',
  parentId: null,
  status: 'approved' as const,
  createdAt: new Date('2026-12-15T10:00:00.000Z'),
  guestName: null,
  guestEmail: null,
  postedByApp: false,
}

/** A comment store whose insert and re-read answer as given; it counts the inserts. */
const storeWith = (steps: {
  readonly create: () => Effect.Effect<typeof SAVED, DatabaseError>
  readonly getWithUser: () => Effect.Effect<undefined, DatabaseError>
}) => {
  const inserts = { count: 0 }
  const repository = {
    checkRecordExists: () => Effect.succeed(true),
    create: () => {
      inserts.count += 1
      return steps.create()
    },
    getWithUser: steps.getWithUser,
  } as unknown as CommentRepository['Service']
  return { repository, inserts }
}

const post = (repository: CommentRepository['Service']) =>
  Effect.runPromise(
    Effect.result(
      createCommentProgram({
        session: LEA,
        tableId: '1',
        recordId: '7',
        tableName: 'suppliers',
        content: 'Signed quote attached.',
      }).pipe(Effect.provideService(CommentRepository, repository))
    ).pipe(withinReach(NEUTRAL_REACH))
  )

describe('createCommentProgram: a saved comment is answered as created', () => {
  test('a re-read that fails after the save answers the saved row, inserted once', async () => {
    const { repository, inserts } = storeWith({
      create: () => Effect.succeed(SAVED),
      getWithUser: () => Effect.fail(new DatabaseError('connection reset')),
    })
    const result = await post(repository)
    expect(result._tag).toBe('Success')
    if (result._tag !== 'Success') return
    expect(result.success.comment.id).toBe('comment-1')
    expect(result.success.comment.content).toBe('Signed quote attached.')
    expect(inserts.count).toBe(1)
  })

  test('an insert that fails is a failure: nothing was written', async () => {
    const { repository } = storeWith({
      create: () => Effect.fail(new DatabaseError('disk full')),
      getWithUser: () => Effect.undefined,
    })
    const result = await post(repository)
    expect(result._tag).toBe('Failure')
  })
})
