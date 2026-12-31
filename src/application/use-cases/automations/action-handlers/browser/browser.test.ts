/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { OrganizationRepository } from '@/application/ports/repositories/auth/organization-repository'
import { BrowserSessionRepository } from '@/application/ports/repositories/automations/browser-session-repository'
import {
  type OrganizationBoundary,
  withinReach,
} from '@/application/ports/services/organization-boundary'
import {
  NEUTRAL_REACH,
  reachOfInstanceJob,
  reachOfNobody,
  reachOfOrganization,
  reachOfStaff,
  type OrganizationReach,
} from '@/domain/models/app/auth/organization-reach-service'
import { begunByOperator } from '@/domain/models/app/auth/organization-start-service'
import { reachOfRun } from '../../run/run-organization-reach'
import { reachRunStartedIn } from '../../run/stored-run-reach'
import { saveJar, storedSession } from './browser'
import type { BrowserSession } from '@/application/ports/services/browser-driver'
import type { App } from '@/domain/models/app'

const app = {
  name: 'web-host',
  auth: { organizations: {} },
  tables: [{ name: 'projects' }],
} as unknown as App

const browser = { exportCookies: Effect.succeed('jar-after') } as unknown as BrowserSession

/** A run on the session `portal-desk`: what it opened with, what it saved, and what it asked the store. */
const visit = async (reach: OrganizationReach) => {
  const asked: string[] = []
  const store = {
    load: (name: string) =>
      Effect.sync(() => {
        asked.push(`load ${name}`)
        return 'jar-before'
      }),
    save: (name: string, jar: string) =>
      Effect.sync(() => {
        asked.push(`save ${name} ${jar}`)
      }),
  } as unknown as BrowserSessionRepository['Service']
  const program: Effect.Effect<object, never, BrowserSessionRepository | OrganizationBoundary> =
    Effect.tap(storedSession('portal-desk'), () => saveJar('portal-desk', browser))
  const opened = await Effect.runPromise(
    program.pipe(Effect.provideService(BrowserSessionRepository, store), withinReach(reach))
  )
  return { opened, asked }
}

/**
 * What a stored run reaches once taken up again (resumed or retried): Nadia is
 * staff, Lea is a member of the app who belongs to no organisation (any more).
 */
const takenUpAgain = (stored: Parameters<typeof reachRunStartedIn>[1]) =>
  Effect.runPromise(
    reachRunStartedIn(app, stored).pipe(
      Effect.provideService(AuthRepository, {
        getUserRole: (id: string) => Effect.succeed(id === 'nadia' ? 'admin' : 'member'),
      } as unknown as AuthRepository['Service']),
      Effect.provideService(OrganizationRepository, {
        exists: () => Effect.succeed(true),
        findMembership: () => Effect.undefined,
      } as unknown as OrganizationRepository['Service'])
    )
  )

const BY_NOBODY = { startedByHand: false, triggeredByUserId: null }

/** A retry by Nadia of a run `first` started. */
const retryOf = (first: string) =>
  takenUpAgain({
    startedByHand: false,
    triggeredByUserId: 'nadia',
    triggerData: { firstStartedBy: first },
  })

const KEPT = ['load portal-desk', 'save portal-desk jar-after']
const SIGNED_OUT = { opened: {}, asked: [] }

describe('the named session of a run', () => {
  test('is the one of its organisation', async () => {
    expect(await visit(reachOfOrganization(app, { id: 'org-feldspar' }))).toEqual({
      opened: {
        named: { name: 'portal-desk', organizationId: 'org-feldspar' },
        cookies: 'jar-before',
      },
      asked: KEPT,
    })
  })

  test('is one of the operator for staff and for an automation serving every organisation', async () => {
    for (const reach of [reachOfStaff(app), reachOfInstanceJob(app)]) {
      expect(await visit(reach)).toEqual({
        opened: { named: { name: 'portal-desk' }, cookies: 'jar-before' },
        asked: KEPT,
      })
    }
  })

  test('is none for anybody else working in no organisation: signed out, the store never asked', async () => {
    expect(await visit(reachOfNobody(app))).toEqual(SIGNED_OUT)
  })

  test('is the one of the operator for a schedule or a webhook secret, retried or resumed too', async () => {
    const scheduled = begunByOperator(reachOfNobody(app), true)
    const takenUp = await takenUpAgain({ ...BY_NOBODY, triggerData: { startedByOperator: true } })
    for (const reach of [scheduled, reachOfRun(app, {}, scheduled), reachOfRun(app, {}, takenUp)]) {
      expect(await visit(reach)).toEqual({
        opened: { named: { name: 'portal-desk' }, cookies: 'jar-before' },
        asked: KEPT,
      })
    }
  })

  test('is none for what a record, a form or a failure set off, even caused by staff', async () => {
    const caused = begunByOperator(reachOfStaff(app), false)
    expect(await visit(reachOfRun(app, {}, caused))).toEqual(SIGNED_OUT)
    expect(await visit(await takenUpAgain(BY_NOBODY))).toEqual(SIGNED_OUT)
  })

  test('is none for a scheduled automation called from her run', async () => {
    const hers = reachOfRun(app, {}, reachOfNobody(app))
    expect(await visit(reachOfRun(app, {}, hers))).toEqual(SIGNED_OUT)
  })

  test('is none for a run paused in an organisation its starter has left', async () => {
    const paused = { startedByHand: true, triggeredByUserId: 'lea', organizationId: 'org-feldspar' }
    expect(await visit(await takenUpAgain(paused))).toEqual(SIGNED_OUT)
  })

  test('is none when staff retry her run, and kept when they retry one of staff', async () => {
    expect(await visit(await retryOf('lea'))).toEqual(SIGNED_OUT)
    expect((await visit(await retryOf('nadia'))).asked).toEqual(KEPT)
  })

  test('is the only one there is in an app serving no organisation, whoever runs it', async () => {
    const plain = { name: 'web-host', tables: [{ name: 'projects' }] } as unknown as App
    for (const reach of [NEUTRAL_REACH, reachOfNobody(plain), reachOfStaff(plain)]) {
      expect(await visit(reach)).toEqual({
        opened: { named: { name: 'portal-desk' }, cookies: 'jar-before' },
        asked: KEPT,
      })
    }
  })
})
