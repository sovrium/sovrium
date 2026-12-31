/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The customer organisation a seed run writes in (`--organization <id>`), in an
 * app declaring `auth.organizations`. A table holding the records of its
 * organisations takes a row only in one of them, and everything the run counts,
 * matches or empties there is that organisation's: another's rows are never
 * read nor touched. A shared table is seeded as in any app.
 */

import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import { heldLinksNamed } from '@/domain/models/app/auth/organization-erasure-service'
import {
  reachOfNobody,
  reachOfOrganization,
  reachOfStaff,
  type OrganizationReach,
} from '@/domain/models/app/auth/organization-reach-service'
import {
  belongsToOrganizations,
  servesOrganizations,
} from '@/domain/models/app/auth/organizations-service'
import {
  deleteTableRecordsOf,
  linksIntoTables,
} from '@/infrastructure/database/organizations/organization-erasure-records'
import { findOrganizationStanding } from '@/infrastructure/database/repositories/auth/organization-lifecycle-repository-live'
import { withinReachOf } from '@/infrastructure/database/table-queries/statement/tenant-relation'
import { seedDatabase } from './database'
import type { App } from '@/domain/models/app'
import type { SeedMode } from '@/domain/models/seed'
import type { TenantDatabase } from '@/infrastructure/database/table-queries/statement/tenant-relation'

/** What a run reads the database through, and the reach its rows are written in. */
export interface SeedScope {
  readonly database: TenantDatabase
  readonly reach: OrganizationReach
}

/** The scope of a run seeding `organizationId`, or no organisation. */
export const seedScopeOf = (app: App, organizationId: string | undefined): SeedScope => {
  const { client, dialect } = seedDatabase()
  const one =
    organizationId === undefined ? undefined : reachOfOrganization(app, { id: organizationId })
  return {
    database: { client, dialect: withinReachOf(dialect, one ?? reachOfStaff(app)) },
    reach: one ?? reachOfNobody(app),
  }
}

/** Those of `tables` whose records each belong to one organisation. */
export const tablesOfOrganizations = (app: App, tables: readonly string[]): readonly string[] =>
  tables.filter((table) => belongsToOrganizations(app, table))

/** Those a run may not replace for one organisation: the shared ones, and the one describing each. */
const tablesNotReplaced = (app: App, tables: readonly string[]): readonly string[] =>
  tables.filter(
    (table) => !belongsToOrganizations(app, table) || table === app.auth?.organizations?.table
  )

/** Why a run naming no organisation may not go ahead: it would write records of nobody. */
const unnamedRefusal = (app: App, tables: readonly string[]): string | undefined => {
  const held = tablesOfOrganizations(app, tables)
  return held.length === 0
    ? undefined
    : `${held.join(', ')} hold${held.length === 1 ? 's' : ''} the records of customer organisations. ` +
        'Name the one to seed with --organization <id> (`sovrium organizations list` prints them), ' +
        'or restrict the run to shared tables with --table.'
}

/**
 * Why a run may not go ahead as asked, or `undefined`: a table of the
 * organisations seeded without naming one, or one named that takes no record.
 */
export const seedOrganizationRefusal = async (
  app: App,
  { tables, mode }: { readonly tables: readonly string[]; readonly mode: SeedMode },
  organizationId: string | undefined
): Promise<string | undefined> => {
  if (organizationId === undefined) return unnamedRefusal(app, tables)
  if (!servesOrganizations(app)) {
    return '--organization names a customer organisation, and this app declares no `auth.organizations`.'
  }
  const unreplaced = mode === 'replace' ? tablesNotReplaced(app, tables) : []
  if (unreplaced.length > 0) {
    return (
      `--mode replace with --organization deletes the rows of that organisation alone, and ${unreplaced.join(', ')} ` +
      'cannot be split that way: a shared table is every organisation’s, and the record describing one is created with it. ' +
      'Name the other tables with --table, or use --mode upsert.'
    )
  }
  const standing = await findOrganizationStanding(seedDatabase().client, organizationId)
  if (standing === undefined) {
    return `No organisation has the id ${organizationId}. \`sovrium organizations list\` prints them.`
  }
  if (standing.status !== 'open') {
    return `The organisation ${organizationId} is closed: it takes no record.`
  }
  return mode === 'replace' ? linkedRefusal(app, tables, organizationId) : undefined
}

/**
 * Why the rows of one organisation may not be replaced: a record of another,
 * stored before the app told them apart, links to one of them, and deleting
 * its target would take that link, or the record itself, along.
 */
const linkedRefusal = async (
  app: App,
  tables: readonly string[],
  organizationId: string
): Promise<string | undefined> => {
  const held = await linksIntoTables(seedDatabase(), app, { organizationId, tables })
  if (held.length === 0) return undefined
  return (
    '--mode replace would delete records that records of other organisations link to: ' +
    `${heldLinksNamed(held)}. Nothing was written. Link those to a record of their own organisation, ` +
    'or to none, then run it again.'
  )
}

/** The organisation whose rows of `tableName` are the only ones the run reaches, if any. */
export const organizationHeldIn = (
  reach: OrganizationReach,
  tableName: string
): string | undefined =>
  reach.kind === 'one' && reach.tables.has(sanitizeTableName(tableName))
    ? reach.organizationId
    : undefined

/** Empty `tableName` of the rows of one organisation, with what was filed under them and the files of their comments. */
export const deleteOrganizationRows = (
  { database }: SeedScope,
  app: App,
  target: { readonly organizationId: string; readonly tableName: string }
): Promise<void> => deleteTableRecordsOf(database, app, target)
