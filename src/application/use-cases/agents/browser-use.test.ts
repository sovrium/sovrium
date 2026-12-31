/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { BrowserSessionRepository } from '@/application/ports/repositories/automations/browser-session-repository'
import { AgentGuard } from '@/application/ports/services/agent-guard'
import { AiService } from '@/application/ports/services/ai-service'
import {
  BrowserDriver,
  BrowserFailure,
  type BrowserSessionOptions,
} from '@/application/ports/services/browser-driver'
import { withinReach } from '@/application/ports/services/organization-boundary'
import {
  NEUTRAL_REACH,
  reachOfNobody,
  reachOfOrganization,
  reachOfStaff,
  type OrganizationReach,
} from '@/domain/models/app/auth/organization-reach-service'
import { runBrowserUse } from './browser-use'
import type { App } from '@/domain/models/app'
import type { Agent } from '@/domain/models/app/agents/agent'

const app = {
  name: 'web-host',
  auth: { organizations: {} },
  tables: [{ name: 'projects' }],
} as unknown as App

const agent = {
  name: 'concierge',
  tools: {
    actions: ['browser.use'],
    browser: { allowedHosts: ['portal.example.com'], sessions: ['portal-desk'] },
  },
} as unknown as Agent

/** What a chat asked in `reach` opens its browser with; the driver then refuses, ending the call. */
const openedIn = async (reach: OrganizationReach) => {
  const opened: BrowserSessionOptions[] = []
  await Effect.runPromise(
    runBrowserUse(
      agent,
      { goal: 'Read it', startUrl: 'https://portal.example.com/', session: 'portal-desk' },
      {}
    ).pipe(
      Effect.provideService(AiService, {
        isConfigured: () => true,
      } as unknown as AiService['Service']),
      Effect.provideService(AgentGuard, {} as unknown as AgentGuard['Service']),
      Effect.provideService(BrowserDriver, {
        limits: { stepTimeoutMs: 1000 },
        open: (options: BrowserSessionOptions) => {
          opened.push(options)
          return Effect.fail(
            new BrowserFailure({ code: 'browser_backend_refused', message: 'not here' })
          )
        },
      } as unknown as BrowserDriver['Service']),
      Effect.provideService(BrowserSessionRepository, {
        load: () => Effect.succeed('jar-before'),
      } as unknown as BrowserSessionRepository['Service']),
      withinReach(reach)
    )
  )
  const { named, cookies } = opened[0] ?? {}
  return { named, cookies }
}

describe('the named session of a browser opened from a chat', () => {
  test('is the one of the organisation it is asked in, or of the operator for staff', async () => {
    expect(await openedIn(reachOfOrganization(app, { id: 'org-feldspar' }))).toEqual({
      named: { name: 'portal-desk', organizationId: 'org-feldspar' },
      cookies: 'jar-before',
    })
    expect(await openedIn(reachOfStaff(app))).toEqual({
      named: { name: 'portal-desk' },
      cookies: 'jar-before',
    })
  })

  test('is none when a person working in no organisation asks', async () => {
    expect(await openedIn(reachOfNobody(app))).toEqual({ named: undefined, cookies: undefined })
  })

  test('is the only one there is in an app serving no organisation', async () => {
    expect(await openedIn(NEUTRAL_REACH)).toEqual({
      named: { name: 'portal-desk' },
      cookies: 'jar-before',
    })
  })
})
