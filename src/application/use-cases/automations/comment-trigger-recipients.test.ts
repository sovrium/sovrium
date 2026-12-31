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
import { resolveMentionedEmails } from './comment-trigger-recipients'
import type { UserSession } from '@/application/ports/contracts/user-session'

const session = { userId: 'u-author' } as unknown as UserSession

/** An account lookup that fails for `u-broken` and answers everyone else. */
const repository = {
  getUserEmailById: ({ userId }: { readonly userId: string }) =>
    userId === 'u-broken'
      ? Effect.fail(new DatabaseError('connection reset'))
      : Effect.succeed(`${userId}@desk.test`),
} as unknown as CommentRepository['Service']

/** Run `body` with stdout and stderr captured, restoring both afterwards. */
const captureStreams = <A>(body: () => A): { readonly value: A; readonly output: string } => {
  const chunks: string[] = []
  const realOut = process.stdout.write
  const realErr = process.stderr.write
  const capture = ((chunk: string | Uint8Array) =>
    chunks.push(String(chunk)) > 0) as typeof process.stdout.write
  process.stdout.write = capture
  process.stderr.write = capture
  try {
    return { value: body(), output: chunks.join('') }
  } finally {
    process.stdout.write = realOut
    process.stderr.write = realErr
  }
}

describe('resolveMentionedEmails', () => {
  test('a mention whose lookup fails is skipped, the others still resolve, and the failure is logged', () => {
    const { value, output } = captureStreams(() =>
      Effect.runSync(
        resolveMentionedEmails({
          session,
          mentions: ['u-camille', 'u-broken', 'u-dana'],
          newAuthorId: 'u-author',
        }).pipe(Effect.provideService(CommentRepository, repository), withinReach(NEUTRAL_REACH))
      )
    )

    expect(value).toEqual(['u-camille@desk.test', 'u-dana@desk.test'])
    expect(output).toContain('comment trigger mentioned user lookup failed')
  })
})
