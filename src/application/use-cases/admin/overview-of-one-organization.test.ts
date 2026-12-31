/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { OrganizationInvitationRepository } from '@/application/ports/repositories/auth/organization-invitation-repository'
import { OrganizationMemberRepository } from '@/application/ports/repositories/auth/organization-member-repository'
import { AdminBucketFilesRepository } from '@/application/ports/repositories/buckets/admin-bucket-files-repository'
import { withinReach } from '@/application/ports/services/organization-boundary'
import {
  NEUTRAL_REACH,
  reachOfNobody,
  reachOfOrganization,
  reachOfStaff,
  type OrganizationReach,
} from '@/domain/models/app/auth/organization-reach-service'
import {
  aboutPeopleOfOneOrganization,
  bannedOfOneOrganization,
  bytesOfOneOrganization,
  invitationsOfOneOrganization,
  peopleOfOneOrganization,
  type OneOrganizationCounts,
} from './overview-of-one-organization'

const app = { auth: { organizations: {} } }
const ofOne = reachOfOrganization(app, { id: 'org-b' })
const now = new Date('2026-06-01T09:00:00.000Z')
const waiting = { count: 2, oldest: now }
const tokens = [{ userId: 'ana' }, { userId: 'ben' }]

/** Runs `program` within `reach`, and says what it asked the database for. */
const run = async <A>(
  program: Effect.Effect<A, unknown, OneOrganizationCounts>,
  reach: OrganizationReach
) => {
  const asked: string[] = []
  const answering = <T>(question: string, answer: T) =>
    Effect.sync(() => {
      asked.push(question)
      return answer
    })
  const members = {
    count: (id: string) => answering(`people of ${id}`, 3),
    countBanned: (id: string) => answering(`banned of ${id}`, 1),
    among: (id: string, userIds: readonly string[]) =>
      answering(`${userIds.join(', ')} among ${id}`, ['ben']),
  } as unknown as typeof OrganizationMemberRepository.Service
  const invitations = {
    summariseWaiting: (id: string) => answering(`waiting for ${id}`, waiting),
  } as unknown as typeof OrganizationInvitationRepository.Service
  const files = {
    summariseCatalog: answering('stored files', { files: 2, bytes: 47 }),
  } as unknown as typeof AdminBucketFilesRepository.Service
  const answer = await Effect.runPromise(
    program.pipe(
      Effect.provideService(OrganizationMemberRepository, members),
      Effect.provideService(OrganizationInvitationRepository, invitations),
      Effect.provideService(AdminBucketFilesRepository, files),
      withinReach(reach)
    )
  )
  return { answer, asked }
}

describe('what the console counts for a caller held to one organisation', () => {
  test('is of that one, each in one statement', async () => {
    expect(await run(peopleOfOneOrganization, ofOne)).toEqual({
      answer: 3,
      asked: ['people of org-b'],
    })
    expect(await run(bannedOfOneOrganization, ofOne)).toEqual({
      answer: 1,
      asked: ['banned of org-b'],
    })
    expect(await run(invitationsOfOneOrganization(now), ofOne)).toEqual({
      answer: waiting,
      asked: ['waiting for org-b'],
    })
    expect(await run(bytesOfOneOrganization, ofOne)).toEqual({
      answer: 47,
      asked: ['stored files'],
    })
    expect(await run(aboutPeopleOfOneOrganization(tokens), ofOne)).toEqual({
      answer: [{ userId: 'ben' }],
      asked: ['ana, ben among org-b'],
    })
  })

  test('is nothing once she reaches none, with no statement', async () => {
    const none = reachOfNobody(app)
    expect(await run(peopleOfOneOrganization, none)).toEqual({ answer: 0, asked: [] })
    expect(await run(bannedOfOneOrganization, none)).toEqual({ answer: 0, asked: [] })
    expect(await run(invitationsOfOneOrganization(now), none)).toEqual({
      answer: { count: 0, oldest: undefined },
      asked: [],
    })
    expect(await run(bytesOfOneOrganization, none)).toEqual({ answer: 0, asked: [] })
    expect(await run(aboutPeopleOfOneOrganization(tokens), none)).toEqual({ answer: [], asked: [] })
  })

  test('is left to the usual reads for staff and without organisations, with no statement', async () => {
    for (const reach of [reachOfStaff(app), NEUTRAL_REACH]) {
      const usual = { answer: undefined, asked: [] }
      expect(await run(peopleOfOneOrganization, reach)).toEqual(usual)
      expect(await run(bannedOfOneOrganization, reach)).toEqual(usual)
      expect(await run(invitationsOfOneOrganization(now), reach)).toEqual(usual)
      expect(await run(bytesOfOneOrganization, reach)).toEqual(usual)
      expect(await run(aboutPeopleOfOneOrganization(tokens), reach)).toEqual({
        answer: tokens,
        asked: [],
      })
    }
  })
})
