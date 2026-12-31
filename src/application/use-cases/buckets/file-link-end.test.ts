/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Exit } from 'effect'
import {
  OrganizationLifecycleDatabaseError,
  OrganizationLifecycleRepository,
  type NamedOrganization,
  type StoredFileStanding,
} from '@/application/ports/repositories/auth/organization-lifecycle-repository'
import {
  withinReach,
  type OrganizationBoundary,
} from '@/application/ports/services/organization-boundary'
import {
  reachOfNobody,
  reachOfOrganization,
  reachOfStaff,
  type OrganizationReach,
} from '@/domain/models/app/auth/organization-reach-service'
import { downloadLinkEnded, publicFileServed, uploadLinkEnded } from './file-link-end'
import type { App } from '@/domain/models/app'

/**
 * A signed link ends when the organisation of its file closes, and an app
 * serving no organisations is not asked anything.
 */

const agency = { name: 'agency', auth: { organizations: {} }, tables: [] } as unknown as App
const plain = { name: 'agency', tables: [] } as unknown as App

type Needs = OrganizationLifecycleRepository | OrganizationBoundary
type Fails = OrganizationLifecycleDatabaseError

/** What a store answers of the file, and of the organisation, a link names. */
interface Stored {
  readonly standing?: Effect.Effect<StoredFileStanding, Fails>
  readonly closed?: boolean
}

/** Run `program` for a caller of `reach` over `stored`: its answer, and what the store was asked. */
const judged = async <A, E>(
  program: Effect.Effect<A, E, Needs>,
  reach: OrganizationReach,
  { standing = Effect.succeed('closed'), closed = true }: Stored = {}
) => {
  const asked: (NamedOrganization | string)[] = []
  const answer = await Effect.runPromiseExit(
    program.pipe(
      withinReach(reach),
      Effect.provideService(OrganizationLifecycleRepository, {
        isClosed: (named: NamedOrganization) => {
          asked.push(named)
          return Effect.succeed(closed)
        },
        standingOfFile: (key: string) => {
          asked.push(key)
          return standing
        },
      } as unknown as typeof OrganizationLifecycleRepository.Service)
    )
  )
  return { answer: Exit.isSuccess(answer) ? answer.value : 'failed', asked }
}

const nobody = reachOfNobody(agency)
const FILE = 'brief.txt'

describe('a file served without a sign-in', () => {
  test('stands as the store says, asked once, whoever asks for it', async () => {
    for (const reach of [nobody, reachOfOrganization(agency, { id: 'org-b' })]) {
      for (const [standing, served, ended] of [
        ['closed', false, true],
        ['recorded', true, false],
        ['unrecorded', false, false],
      ] as const) {
        const stored = { standing: Effect.succeed(standing) }
        expect(await judged(publicFileServed(agency, FILE), reach, stored)).toEqual({
          answer: served,
          asked: [FILE],
        })
        expect(await judged(downloadLinkEnded(agency, FILE), reach, stored)).toEqual({
          answer: ended,
          asked: [FILE],
        })
      }
    }
  })

  test('a link never ends for staff, who read a closed organisation', async () => {
    const link = downloadLinkEnded(agency, FILE)
    expect(await judged(link, reachOfStaff(agency))).toEqual({ answer: false, asked: [] })
  })

  test('a public bucket serves staff a closed organisation, and no deleted file', async () => {
    for (const [standing, served] of [
      ['closed', true],
      ['recorded', true],
      ['unrecorded', false],
    ] as const) {
      const stored = { standing: Effect.succeed(standing) }
      const asked = await judged(publicFileServed(agency, FILE), reachOfStaff(agency), stored)
      expect(asked).toEqual({ answer: served, asked: [FILE] })
    }
  })

  test('fails, and serves nothing, when it cannot be read', async () => {
    const standing = Effect.fail(new OrganizationLifecycleDatabaseError({ cause: 'down' }))
    for (const program of [downloadLinkEnded(agency, FILE), publicFileServed(agency, FILE)]) {
      expect((await judged<unknown, Fails>(program, nobody, { standing })).answer).toBe('failed')
    }
  })
})

describe('uploadLinkEnded', () => {
  test('ends with the organisation the link files into, for staff too', async () => {
    for (const reach of [nobody, reachOfStaff(agency)]) {
      expect(await judged(uploadLinkEnded(agency, 'org-a'), reach)).toEqual({
        answer: true,
        asked: [{ organizationId: 'org-a' }],
      })
    }
  })

  test('goes on for a link of no organisation', async () => {
    expect(await judged(uploadLinkEnded(agency, undefined), nobody)).toEqual({
      answer: false,
      asked: [],
    })
  })
})

test('an app serving no organisations asks nothing for any of them', async () => {
  const reach = reachOfNobody(plain)
  for (const link of [downloadLinkEnded(plain, FILE), uploadLinkEnded(plain, 'org-a')]) {
    expect(await judged(link, reach)).toEqual({ answer: false, asked: [] })
  }
  expect(await judged(publicFileServed(plain, FILE), reach)).toEqual({
    answer: true,
    asked: [],
  })
})
