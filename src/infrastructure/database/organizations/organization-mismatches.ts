/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Where the organisations of an app and the records describing them
 * (`auth.organizations.table`) do not match, for the operator to see.
 */

import { sql } from 'drizzle-orm'
import { ORGANIZATION_COLUMN } from '@/domain/models/app/auth/organizations-service'
import { SOVRIUM_ORGANIZATION_ID } from '@/infrastructure/auth/better-auth/org-team-seeder'
import { executeRawOn } from '../sql/dialect-execute'
import { getExistingColumnNames } from '../sql/dialect-introspection'
import { physicalRelationOf } from './organization-erasure-records'
import type { DatabaseService } from '../drizzle/layer'
import type { OrganizationMismatches } from '@/application/ports/repositories/auth/organization-records-repository'
import type { App } from '@/domain/models/app'

/** How many of each are named; the totals say how many there are. */
const SHOWN = 50

const COLUMN = sql.identifier(ORGANIZATION_COLUMN)

const totalOf = (row: Readonly<Record<string, unknown>> | undefined): number =>
  Number(row?.['held'] ?? 0)

/**
 * Compare them: `undefined` in an app naming no such table. The record of an
 * organisation already erased is not a mismatch: the law keeps it.
 */
export const findOrganizationMismatches = async (
  { client, dialect }: DatabaseService,
  app: App
): Promise<OrganizationMismatches | undefined> => {
  const table = app.auth?.organizations?.table
  if (table === undefined) return undefined
  const relation = physicalRelationOf(app, table)
  const columns = await getExistingColumnNames(dialect.kind, client, relation, [
    ORGANIZATION_COLUMN,
    'deleted_at',
  ])
  if (!columns.has(ORGANIZATION_COLUMN)) return undefined
  const organizations = dialect.sql.authTableRef('organization')
  const closures = dialect.sql.systemTableRef('organization_closures')
  const records = sql.identifier(relation)
  const live = columns.has('deleted_at') ? sql` AND r.deleted_at IS NULL` : sql``
  const undescribed = sql`FROM ${organizations} AS o WHERE o.id <> ${SOVRIUM_ORGANIZATION_ID}
    AND NOT EXISTS (SELECT 1 FROM ${records} AS r WHERE r.${COLUMN} = o.id${live})`
  const orphans = sql`FROM ${records} AS r WHERE (r.${COLUMN} IS NULL OR (
      NOT EXISTS (SELECT 1 FROM ${organizations} AS o WHERE o.id = r.${COLUMN})
      AND NOT EXISTS (SELECT 1 FROM ${closures} AS c
        WHERE c.organization_id = r.${COLUMN} AND c.erased_at IS NOT NULL)
    ))${live}`
  const read = (statement: Parameters<typeof executeRawOn>[2]) =>
    executeRawOn(dialect.kind, client, statement)

  const named = await read(sql`SELECT o.id AS id, o.name AS name ${undescribed}
    ORDER BY o.name, o.id LIMIT ${SHOWN}`)
  const [namedTotal] = await read(sql`SELECT COUNT(*) AS held ${undescribed}`)
  const lost = await read(sql`SELECT r.id AS id ${orphans} ORDER BY r.id LIMIT ${SHOWN}`)
  const [lostTotal] = await read(sql`SELECT COUNT(*) AS held ${orphans}`)
  return {
    withoutRecord: {
      shown: named.map((row) => ({ id: String(row['id']), name: String(row['name']) })),
      total: totalOf(namedTotal),
    },
    withoutOrganization: {
      shown: lost.map((row) => String(row['id'])),
      total: totalOf(lostTotal),
    },
  }
}
