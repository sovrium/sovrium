/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import {
  IdentityStamp,
  type CallerFact,
  type StampedSession,
} from '@/application/ports/services/identity-stamp'
import { withinReach } from '@/application/ports/services/organization-boundary'
import {
  NEUTRAL_REACH,
  reachOfOrganization,
  type OrganizationReach,
} from '@/domain/models/app/auth/organization-reach-service'
import { Database, dialectOf } from '@/infrastructure/database/drizzle/layer'
import { makeIdentityStampLive } from './identity-stamp-live'

const APP = { auth: { organizations: {} }, tables: [{ name: 'projects' }] }
const inA = reachOfOrganization(APP, { id: 'org-a' })
const inB = reachOfOrganization(APP, { id: 'org-b' })

const SESSION = {
  session: { id: 's1', userId: 'ada', expiresAt: new Date(Date.now() + 60_000) },
  role: 'member',
  stamp: 1,
} as unknown as StampedSession

/** How many reads one session's memory lets through, asked for `fact` in each of `reaches`. */
const readsOf = (fact: CallerFact, reaches: readonly OrganizationReach[]) =>
  Effect.gen(function* () {
    const facts = yield* (yield* IdentityStamp).remember('cookie', SESSION)
    const reads: string[] = []
    const answers = yield* Effect.forEach(reaches, (reach, index) =>
      facts
        .remember(
          fact,
          'ada',
          Effect.sync(() => {
            reads.push(`read ${index}`)
            return index
          })
        )
        .pipe(withinReach(reach))
    )
    return { answers, reads: reads.length }
  }).pipe(
    Effect.provide(makeIdentityStampLive(undefined)),
    Effect.provideService(Database, { client: {} as never, dialect: dialectOf('sqlite') }),
    Effect.runPromise
  )

describe('what one session is remembered by', () => {
  test('keeps the roles and records her grants give for the organisation she works in', async () => {
    for (const fact of [
      { kind: 'accessRoles' },
      { kind: 'assignments', scope: 'projects' },
    ] as const) {
      const { answers, reads } = await readsOf(fact, [inA, inB, inA, inB])
      expect(answers).toEqual([0, 1, 0, 1])
      expect(reads).toBe(2)
    }
  })

  test('keeps her account facts across organisations, and every fact in an app serving none', async () => {
    expect((await readsOf({ kind: 'email' }, [inA, inB])).reads).toBe(1)
    expect((await readsOf({ kind: 'accessRoles' }, [NEUTRAL_REACH, NEUTRAL_REACH])).reads).toBe(1)
  })
})
