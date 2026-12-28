/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  OrganizationRecordsDatabaseError,
  OrganizationRecordsRepository,
  type OrganizationAssignment,
} from '@/application/ports/repositories/auth/organization-records-repository'
import {
  layerOverDatabase,
  type DatabaseService,
  type MembersOverDatabase,
} from '@/infrastructure/database/drizzle/layer'
import { findOrganizationMismatches } from '@/infrastructure/database/organizations/organization-mismatches'
import {
  assignRecordsTo,
  countUnassignedRecords,
} from '@/infrastructure/database/organizations/organization-unassigned-records'
import { makeDbWrap } from '@/infrastructure/database/sql/db-effect'
import { findOrganizationStanding } from './organization-lifecycle-repository-live'
import type { App } from '@/domain/models/app'

const wrap = makeDbWrap((cause: unknown) => new OrganizationRecordsDatabaseError({ cause }))

const assign = async (
  database: DatabaseService,
  app: App,
  organizationId: string
): Promise<OrganizationAssignment> => {
  const standing = await findOrganizationStanding(database.client, organizationId)
  if (standing === undefined) return { kind: 'absent' }
  if (standing.status !== 'open') return { kind: 'closed' }
  return { kind: 'assigned', tables: await assignRecordsTo(database, app, organizationId) }
}

const members: MembersOverDatabase<typeof OrganizationRecordsRepository> = {
  countUnassigned: (client, dialect) => (app) =>
    wrap(() => countUnassignedRecords({ client, dialect }, app)),
  assign: (client, dialect) => (app, organizationId) =>
    wrap(() => assign({ client, dialect }, app, organizationId)),
  findMismatches: (client, dialect) => (app) =>
    wrap(() => findOrganizationMismatches({ client, dialect }, app)),
}

/** Raw-SQL implementation of {@link OrganizationRecordsRepository}. */
export const OrganizationRecordsRepositoryLive = layerOverDatabase(
  OrganizationRecordsRepository,
  members
)
