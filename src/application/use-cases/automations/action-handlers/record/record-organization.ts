/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import {
  OrganizationBoundary,
  withinReach,
} from '@/application/ports/services/organization-boundary'
import { reachOfOrganization } from '@/domain/models/app/auth/organization-reach-service'
import {
  belongsToOrganizations,
  ORGANIZATION_COLUMN,
} from '@/domain/models/app/auth/organizations-service'
import { buildSystemSession } from '../../build-guest-session'
import { inOrganization } from './step-organization'
import type { ActionRunContext } from '../shared'
import type { App } from '@/domain/models/app'

/** The record a step names: its table, when it names one, and its id. */
interface NamedRecord {
  readonly tableName: string | undefined
  readonly recordId: string
}

/**
 * The organisation `record` belongs to, or nothing: a shared table, whose
 * records are nobody's and are not read here, a record nobody owns, and one
 * that is not found.
 */
export const organizationOfRecord = Effect.fn('automations.organization-of-record')(function* (
  app: App,
  { tableName, recordId }: NamedRecord
) {
  if (tableName === undefined || !belongsToOrganizations(app, tableName)) return undefined
  const tables = yield* TableRepository
  const row = yield* tables.getRecord(buildSystemSession(), tableName, recordId)
  const id = row?.[ORGANIZATION_COLUMN]
  return typeof id === 'string' ? id : undefined
})

/**
 * `step`, run in the organisation of the record it acts on, for a step that
 * names a record and no organisation (a signing request sent by a job serving
 * every one). Every other run is already in its own: nothing is read then.
 */
export const inRecordOrganization = Effect.fn('automations.in-record-organization')(function* <
  A,
  E,
  R,
>(
  app: App,
  record: NamedRecord,
  runContext: ActionRunContext | undefined,
  step: (runContext: ActionRunContext | undefined) => Effect.Effect<A, E, R>
) {
  const reach = yield* OrganizationBoundary
  const id = reach.kind === 'job' ? yield* organizationOfRecord(app, record) : undefined
  // A record nobody owns is read by the job and by no organisation: the step finds none.
  if (id === undefined) return yield* step(runContext)
  const inside = reachOfOrganization(app, { id })
  return yield* step(inOrganization(runContext, inside)).pipe(withinReach(inside))
})
