/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The records an access grant names, read within the caller's organisation, and
 * the organisation a grant is filed under: that of the records it opens, so the
 * role it gives never follows its holder into another one.
 */

import { sql, type SQL } from 'drizzle-orm'
import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import { ORGANIZATION_COLUMN } from '@/domain/models/app/auth/organizations-service'
import { holdOrganizationNamed } from '@/infrastructure/database/organizations/organization-hold'
import { executeRawOn, type RawSqlRunner } from '@/infrastructure/database/sql/dialect-execute'
import {
  organizationBesideRecord,
  organizationColumnOf,
  organizationReadIn,
} from '@/infrastructure/database/table-queries/statement/owned-rows'
import {
  andWithinReach,
  belongsToTenantTable,
  type TenantDialect,
} from '@/infrastructure/database/table-queries/statement/tenant-relation'
import type {
  RecordKeySource,
  RecordLabel,
  RecordLabelSource,
} from '@/application/ports/repositories/auth/user-access-repository'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

type Row = Readonly<Record<string, unknown>>

/** The database a record is read from, and whose records the caller reaches. */
interface BoundedDatabase {
  readonly client: PortableDb
  readonly dialect: TenantDialect
}

/** The organisation column of a table holding one, behind its comma; nothing for any other. */
const organizationBeside = (dialect: TenantDialect, tableName: string): SQL =>
  belongsToTenantTable(dialect, tableName) ? organizationColumnOf(dialect) : sql.empty()

/**
 * The rows of the first of `ids` found, and of its organisation: one grant opens
 * records of one organisation, so the others read as no record of it.
 */
const ofOneOrganization = (ids: readonly string[], rows: readonly Row[]): readonly Row[] => {
  const first = ids
    .map((id) => rows.find((row) => String(row['record_id']) === id))
    .find((row) => row !== undefined)
  if (first === undefined) return rows
  const { organizationId } = organizationReadIn(first)
  return rows.filter((row) => organizationReadIn(row).organizationId === organizationId)
}

const boundIds = (ids: readonly string[]) =>
  sql.join(
    [...new Set(ids)].map((id) => sql`${id}`),
    sql`, `
  )

/**
 * The label of each record among `ids`: identifiers through `sql.identifier()`,
 * ids bound as values. The key is compared as TEXT so a numeric primary key
 * answers the string ids a grant stores.
 */
export const readRecordLabels = async (
  { client: db, dialect }: BoundedDatabase,
  source: Readonly<RecordLabelSource>,
  ids: readonly string[]
): Promise<readonly RecordLabel[]> => {
  const key = sql.identifier(source.primaryKey)
  const label = sql.identifier(source.labelField)
  const wanted = boundIds(ids)
  const rows = await executeRawOn(
    dialect.kind,
    db,
    sql`SELECT CAST(${key} AS TEXT) AS record_id, ${label} AS label
        FROM ${sql.identifier(sanitizeTableName(source.tableName))}
        WHERE CAST(${key} AS TEXT) IN (${wanted})${andWithinReach(dialect, source.tableName)}`
  )
  return rows.flatMap((row) =>
    typeof row['label'] === 'string' && row['label'] !== ''
      ? [{ id: String(row['record_id']), label: row['label'] }]
      : []
  )
}

/**
 * The ids among `ids` naming a record of the source table outside the trash,
 * compared as TEXT (see above). A trashed record is no grantable record: a grant
 * naming it would store access nobody can use until a restore nobody tied to it.
 */
export const readRecordIds = async (
  { client: db, dialect }: BoundedDatabase,
  source: Readonly<RecordKeySource>,
  ids: readonly string[]
): Promise<readonly string[]> => {
  const key = sql.identifier(source.primaryKey)
  const wanted = boundIds(ids)
  const rows = await executeRawOn(
    dialect.kind,
    db,
    sql`SELECT CAST(${key} AS TEXT) AS record_id${organizationBeside(dialect, source.tableName)}
        FROM ${sql.identifier(sanitizeTableName(source.tableName))}
        WHERE CAST(${key} AS TEXT) IN (${wanted}) AND deleted_at IS NULL${andWithinReach(dialect, source.tableName)}`
  )
  return ofOneOrganization(ids, rows).map((row) => String(row['record_id']))
}

/** The records a grant names, and the column naming them. */
interface GrantedRecords {
  readonly tableSlug: string
  readonly recordIds: readonly string[]
  readonly primaryKey?: string | undefined
}

const organizationNamedBy = async (
  runner: Readonly<RawSqlRunner>,
  dialect: TenantDialect,
  grant: GrantedRecords
): Promise<string | undefined> => {
  const own = organizationBesideRecord(dialect, grant.tableSlug).organizationId
  const [first] = grant.recordIds
  if (own !== undefined || first === undefined) return own
  if (!belongsToTenantTable(dialect, grant.tableSlug)) return undefined
  const [row] = await executeRawOn(
    dialect.kind,
    runner,
    sql`SELECT ${sql.identifier(ORGANIZATION_COLUMN)}
        FROM ${sql.identifier(sanitizeTableName(grant.tableSlug))}
        WHERE CAST(${sql.identifier(grant.primaryKey ?? 'id')} AS TEXT) = ${first} LIMIT 1`
  )
  return row === undefined ? undefined : organizationReadIn(row).organizationId
}

/**
 * The organisation a grant over these records is filed under: the caller's when
 * she works in one, that of the records for staff and for a job, and none on a
 * table every organisation shares or in an app serving none. It is held until the
 * transaction of `runner` ends: a grant is filed in none whose erasure has begun.
 */
export const organizationOfGrantOn = async (
  runner: Readonly<RawSqlRunner>,
  dialect: TenantDialect,
  grant: GrantedRecords
): Promise<string | undefined> => {
  const organizationId = await organizationNamedBy(runner, dialect, grant)
  await holdOrganizationNamed(runner, dialect, organizationId)
  return organizationId
}
