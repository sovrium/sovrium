/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import {
  OrganizationLifecycleDatabaseError,
  OrganizationLifecycleRepository,
} from '@/application/ports/repositories/auth/organization-lifecycle-repository'
import { withinReach } from '@/application/ports/services/organization-boundary'
import {
  NEUTRAL_REACH,
  reachOfInstanceJob,
  reachOfOrganization,
  type OrganizationReach,
} from '@/domain/models/app/auth/organization-reach-service'
import { asCancelled, inClosedOrganization, ORGANIZATION_CLOSED } from './closed-organization'
import { EMPTY_RUN_ACCUMULATOR } from './types'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { App } from '@/domain/models/app'

const app = {
  name: 'web-host',
  auth: { organizations: {} },
  tables: [{ name: 'projects' }],
} as unknown as App

const BASALT = reachOfOrganization(app, { id: 'org-basalt' })
const FELDSPAR = reachOfOrganization(app, { id: 'org-feldspar' })

/** Basalt has closed. Answers what the program came to, and how many lookups it made. */
const within = async <A>(
  reach: OrganizationReach,
  program: Effect.Effect<A, never, OrganizationBoundary | OrganizationLifecycleRepository>,
  failing = false
) => {
  const asked: string[] = []
  const repository = {
    isClosed: ({ organizationId }: { readonly organizationId: string }) => {
      asked.push(organizationId)
      return failing
        ? Effect.fail(new OrganizationLifecycleDatabaseError({ cause: 'down' }))
        : Effect.succeed(organizationId === 'org-basalt')
    },
  } as unknown as OrganizationLifecycleRepository['Service']
  const answer = await Effect.runPromise(
    program.pipe(
      withinReach(reach),
      Effect.provideService(OrganizationLifecycleRepository, repository)
    )
  )
  return { answer, asked }
}

describe('inClosedOrganization', () => {
  test('says so of a run of a closed organisation, in one lookup', async () => {
    expect(await within(BASALT, inClosedOrganization)).toEqual({
      answer: true,
      asked: ['org-basalt'],
    })
    expect((await within(FELDSPAR, inClosedOrganization)).answer).toBe(false)
  })

  test('asks nothing in an app without organisations, nor for a run serving them all', async () => {
    for (const reach of [NEUTRAL_REACH, reachOfInstanceJob(app)]) {
      expect(await within(reach, inClosedOrganization)).toEqual({
        answer: false,
        asked: [],
      })
    }
  })

  test('drops no run because the lookup failed', async () => {
    expect((await within(BASALT, inClosedOrganization, true)).answer).toBe(false)
  })
})

describe('asCancelled', () => {
  const stopped = {
    ...EMPTY_RUN_ACCUMULATOR,
    runStatus: 'failure' as const,
    runError: 'the step stopped',
  }

  test('gives the closure as the reason, else the error the run had', async () => {
    const closed = await within(BASALT, asCancelled(stopped))
    expect(closed.answer).toMatchObject({ runStatus: 'cancelled', runError: ORGANIZATION_CLOSED })
    const open = await within(FELDSPAR, asCancelled(stopped))
    expect(open.answer).toMatchObject({ runStatus: 'cancelled', runError: 'the step stopped' })
    const plain = await within(NEUTRAL_REACH, asCancelled(EMPTY_RUN_ACCUMULATOR))
    expect(plain).toMatchObject({ answer: { runError: 'Run cancelled' }, asked: [] })
  })
})
