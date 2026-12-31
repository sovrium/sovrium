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
  NEUTRAL_REACH,
  reachOfInstanceJob,
  reachOfOrganization,
  type OrganizationReach,
} from '@/domain/models/app/auth/organization-reach-service'
import { inRecordOrganization } from './record-organization'
import type { ActionRunContext } from '../shared'
import type { App } from '@/domain/models/app'

const APP = {
  name: 'hr',
  auth: { organizations: { sharedTables: ['plans'] } },
  tables: [
    { id: 1, name: 'contracts', fields: [] },
    { id: 2, name: 'plans', fields: [] },
  ],
} as unknown as App

/** A run context whose signature moves name the reach they start their automations in. */
const contextNoting = (noted: OrganizationReach[]) =>
  ({
    triggerData: {},
    recordEvents: {
      signatures: {
        dispatch: () => undefined,
        dispatchWithin: (reach: OrganizationReach) => () => {
          noted[noted.length] = reach
        },
      },
    },
  }) as unknown as ActionRunContext

const stepIn = (
  reach: OrganizationReach,
  tableName: string,
  row: unknown,
  context?: ActionRunContext
) =>
  Effect.runPromise(
    inRecordOrganization(APP, { tableName, recordId: '7' }, context, (within) =>
      Effect.map(OrganizationBoundary, (inside) => {
        within?.recordEvents?.signatures?.dispatch({} as never)
        return inside
      })
    ).pipe(
      withinReach(reach),
      Effect.provideService(TableRepository, {
        getRecord: () => (row === undefined ? Effect.die('read') : Effect.succeed(row)),
      } as unknown as typeof TableRepository.Service)
    )
  )

describe('inRecordOrganization', () => {
  test("a job works in the record's organisation, and so does what its move starts", async () => {
    const noted: OrganizationReach[] = []
    const inside = await stepIn(
      reachOfInstanceJob(APP),
      'contracts',
      { id: '7', organization_id: 'org-a' },
      contextNoting(noted)
    )
    expect(inside).toMatchObject({ kind: 'one', organizationId: 'org-a' })
    expect(noted).toEqual([inside])
  })

  test('a job keeps its reach on a shared table and on a record nobody owns', async () => {
    const job = reachOfInstanceJob(APP)
    expect(await stepIn(job, 'plans', undefined)).toEqual(job)
    expect(await stepIn(job, 'contracts', { id: '7', organization_id: null })).toEqual(job)
  })

  test('any other run reads nothing and stays where it is', async () => {
    const one = reachOfOrganization(APP, { id: 'org-b' })
    expect(await stepIn(one, 'contracts', undefined)).toEqual(one)
    expect(await stepIn(NEUTRAL_REACH, 'contracts', undefined)).toEqual(NEUTRAL_REACH)
  })
})
