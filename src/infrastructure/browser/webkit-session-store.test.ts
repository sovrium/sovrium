/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { BrowserSessionRepository } from '@/application/ports/repositories/automations/browser-session-repository'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { storedSession } from '@/application/use-cases/automations/action-handlers/browser/browser'
import {
  reachOfInstanceJob,
  reachOfNobody,
  type OrganizationReach,
} from '@/domain/models/app/auth/organization-reach-service'
import { begunByOperator } from '@/domain/models/app/auth/organization-start-service'
import { removeWebkitSessionsOf, webkitStoreDir, type NamedSession } from './webkit-session-store'

const dataDir = mkdtempSync(join(tmpdir(), 'sovrium-webkit-sessions-'))
afterAll(() => rmSync(dataDir, { recursive: true, force: true }))

const NAME = 'supplier-portal'
const inA = webkitStoreDir(dataDir, { name: NAME, organizationId: 'org-a' })
const inB = webkitStoreDir(dataDir, { name: NAME, organizationId: 'org-b' })
const ofNone = webkitStoreDir(dataDir, { name: NAME })

const app = { auth: { organizations: {} } }

/** The directory a run of `reach` opens `NAME` in, or none. */
const dirOf = (reach: OrganizationReach): string | undefined => {
  const { named }: { readonly named?: NamedSession } = Effect.runSync(
    storedSession(NAME).pipe(
      Effect.provideService(BrowserSessionRepository, {
        load: () => Effect.undefined,
      } as unknown as BrowserSessionRepository['Service']),
      withinReach(reach)
    )
  )
  return named === undefined ? undefined : webkitStoreDir(dataDir, named)
}

describe('where WebKit keeps a named session', () => {
  test('is one place for a schedule and a job, and nowhere for a run nobody of the operator began', () => {
    expect(dirOf(reachOfInstanceJob(app))).toBe(ofNone)
    expect(dirOf(begunByOperator(reachOfNobody(app), true))).toBe(ofNone)
    expect(dirOf(reachOfNobody(app))).toBeUndefined()
  })

  test('is another directory in each organisation, and for a run serving them all', () => {
    expect(new Set([inA, inB, ofNone]).size).toBe(3)
    expect(webkitStoreDir(dataDir, { name: NAME, organizationId: 'org-a' })).toBe(inA)
    expect(webkitStoreDir(dataDir, { name: 'bank', organizationId: 'org-a' })).not.toBe(inA)
  })

  test('is the directory it has always been in an app serving no organisation', () => {
    const digest = new Bun.CryptoHasher('sha256').update(NAME).digest('hex').slice(0, 32)
    expect(ofNone).toBe(join(dataDir, 'browser-sessions', digest))
  })

  test('goes with the organisation, and leaves every other session', () => {
    for (const dir of [inA, inB, ofNone]) mkdirSync(dir, { recursive: true })
    removeWebkitSessionsOf(dataDir, 'org-a')
    expect([inA, inB, ofNone].map((dir) => existsSync(dir))).toEqual([false, true, true])
    expect(() => removeWebkitSessionsOf(dataDir, 'org-never-seen')).not.toThrow()
  })
})
