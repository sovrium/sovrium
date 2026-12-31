/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import {
  OrganizationBoundary,
  withinReach,
} from '@/application/ports/services/organization-boundary'
import {
  reachOfInstanceJob,
  reachOfOrganization,
  type OrganizationReach,
} from '@/domain/models/app/auth/organization-reach-service'
import { inThreadOrganization } from './comment-organization'
import type { ActionHandler, ActionRunContext } from './shared'
import type { App } from '@/domain/models/app'

const APP = {
  name: 'hr',
  auth: { organizations: {} },
  tables: [{ id: 1, name: 'contracts', fields: [] }],
} as unknown as App

/** What a comment step saw: the reach it wrote in, and the one its comment starts runs in. */
const written = async (
  started: OrganizationReach,
  getRecord: () => Effect.Effect<unknown, unknown>
) => {
  const startedIn: OrganizationReach[] = []
  const context = {
    triggerData: {},
    recordEvents: {
      comments: {
        dispatch: () => {
          startedIn[startedIn.length] = started
        },
        dispatchWithin: (reach: OrganizationReach) => () => {
          startedIn[startedIn.length] = reach
        },
      },
    },
  } as unknown as ActionRunContext
  const handler: ActionHandler = (_action, _app, _automation, runContext) =>
    Effect.map(OrganizationBoundary, (reach) => {
      runContext?.recordEvents?.comments?.dispatch({} as never)
      return { status: 'success', output: { in: reach } } as const
    })
  const step = { name: 'note', props: { table: 'contracts', recordId: '7' } }
  const outcome = await Effect.runPromise(
    inThreadOrganization('create', handler)(step, APP, {} as never, context).pipe(
      withinReach(started),
      Effect.provideService(TableRepository, {
        getRecord,
      } as unknown as typeof TableRepository.Service)
    ) as unknown as Effect.Effect<Readonly<Record<string, unknown>>>
  )
  return { outcome, startedIn }
}

describe('inThreadOrganization', () => {
  const HERS = { kind: 'one', organizationId: 'org-a' }

  test('a job comments in the organisation of the record, and so does what it starts', async () => {
    const { outcome, startedIn } = await written(reachOfInstanceJob(APP), () =>
      Effect.succeed({ id: '7', organization_id: 'org-a' })
    )
    expect(outcome).toMatchObject({ status: 'success', output: { in: HERS } })
    expect(startedIn).toMatchObject([HERS])
  })

  test('any other run comments where it is, and reads nothing more', async () => {
    const { outcome, startedIn } = await written(reachOfOrganization(APP, { id: 'org-a' }), () =>
      Effect.die('read')
    )
    expect(outcome).toMatchObject({ status: 'success', output: { in: HERS } })
    expect(startedIn).toMatchObject([HERS])
  })

  test('a record that cannot be read fails the step, saying so', async () => {
    const { outcome } = await written(reachOfInstanceJob(APP), () => Effect.fail('down'))
    expect(outcome).toMatchObject({ status: 'failure' })
    expect(String(outcome['error'])).toContain('could not be read')
  })
})
