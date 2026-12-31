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
import { AutomationRepository } from '@/application/ports/repositories/automations/automation-repository'
import { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { reachOfNobody } from '@/domain/models/app/auth/organization-reach-service'
import {
  testAutomationRun,
  type AutomationTestRequest,
  type AutomationTestResult,
} from './test-automation-run'
import type { App } from '@/domain/models/app'

const app = {
  name: 'web-host',
  auth: { organizations: {} },
  tables: [{ name: 'projects' }],
  automations: [
    {
      name: 'close-project',
      triggers: [{ type: 'manual', requiredRole: 'organization:owner' }],
      actions: [],
    },
  ],
} as unknown as App

/** Lea owns Feldspar and Omar is one of its people; the registry stops every test that is admitted. */
const refusalOf = (as: string, more: Partial<AutomationTestRequest> = {}) =>
  Effect.runPromise(
    testAutomationRun({
      app,
      automation: 'close-project',
      source: { kind: 'run', runId: 'run-1' },
      as,
      ...more,
    }).pipe(
      Effect.flip,
      withinReach(reachOfNobody(app)),
      Effect.provideService(AuthRepository, {
        findUserIdsByEmails: () => Effect.succeed(new Map([[as, as.split('@')[0]]])),
        isActiveUser: () => Effect.succeed(true),
        findUserRole: () => Effect.succeed({ role: 'member' }),
        getUserRole: () => Effect.succeed('member'),
      } as unknown as AuthRepository['Service']),
      Effect.provideService(OrganizationRepository, {
        exists: (id: string) => Effect.succeed(id !== 'org-closed'),
        findMembership: (userId: string, id: string) =>
          Effect.succeed(
            id === 'org-feldspar'
              ? { id, name: 'Feldspar', role: userId === 'lea' ? 'owner' : 'member' }
              : undefined
          ),
      } as unknown as OrganizationRepository['Service']),
      Effect.provideService(AutomationRunRepository, {
        findById: () =>
          Effect.succeed({
            automationName: 'close-project',
            status: 'success',
            organizationId: 'org-feldspar',
            startedByHand: true,
            triggeredByUserId: 'lea',
            triggerName: null,
            valuesErasedAt: null,
            triggerData: {},
          }),
        findStepsByRunId: () => Effect.succeed([]),
      } as unknown as AutomationRunRepository['Service']),
      Effect.provideService(AutomationRepository, {
        findByName: () => Effect.fail('registry down'),
      } as unknown as AutomationRepository['Service'])
    ) as unknown as Effect.Effect<{ readonly message: string }, AutomationTestResult>
  )

describe('testAutomationRun, as somebody, on an earlier run of a customer organisation', () => {
  test('judges her by what she is in the organisation of that run', async () => {
    // Admitted: the test goes on to be recorded, which the registry stops here.
    expect((await refusalOf('lea@feldspar.example')).message).toContain('could not be recorded')
    expect((await refusalOf('omar@feldspar.example')).message).toContain('may not start')
  })
})

describe('testAutomationRun, on an input file, in an app serving organisations', () => {
  const lea = 'lea@feldspar.example'
  const source = { kind: 'input', trigger: {}, steps: {} } as const

  test('works in the organisation it is given, for those who belong to it', async () => {
    const feldspar = { source, organization: 'org-feldspar' }
    expect((await refusalOf(lea, feldspar)).message).toContain('could not be recorded')
    expect((await refusalOf('omar@feldspar.example', feldspar)).message).toContain('may not start')
    const elsewhere = await refusalOf(lea, { source, organization: 'org-moraine' })
    expect(elsewhere.message).toContain('does not belong')
  })

  test('is refused without one it needs, in a closed one, and beside an earlier run', async () => {
    expect((await refusalOf(lea, { source })).message).toContain('--organization <id>')
    const closed = await refusalOf(lea, { source, organization: 'org-closed' })
    expect(closed.message).toContain('No open organisation')
    const beside = await refusalOf(lea, { organization: 'org-feldspar' })
    expect(beside.message).toContain('remove --organization')
    const serving = { ...app, auth: {} } as unknown as App
    const none = await refusalOf(lea, { source, app: serving, organization: 'org-feldspar' })
    expect(none.message).toContain('declares no auth.organizations')
  })
})
