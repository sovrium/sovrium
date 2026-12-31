/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { PgDialect } from 'drizzle-orm/pg-core'
import { SQLiteDialect } from 'drizzle-orm/sqlite-core'
import {
  NEUTRAL_REACH,
  reachOfNobody,
  reachOfOrganization,
  type OrganizationReach,
} from '@/domain/models/app/auth/organization-reach-service'
import { dialectOf } from '../drizzle/layer'
import { withinReachOf } from '../table-queries/statement/tenant-relation'
import {
  grantsWithinReach,
  isMissingUserAccessTable,
  toRecordIdList,
  userAccessTableSql,
} from './user-access-rows'
import type { SQL } from 'drizzle-orm'

describe('userAccessTableSql', () => {
  test('names the table as each engine quotes it back in a missing-table error', () => {
    expect(new PgDialect().sqlToQuery(userAccessTableSql(dialectOf('postgres')) as SQL).sql).toBe(
      '"system"."user_access"'
    )
    expect(new SQLiteDialect().sqlToQuery(userAccessTableSql(dialectOf('sqlite')) as SQL).sql).toBe(
      '"system_user_access"'
    )
  })

  test('recognises either engine reporting the table missing', () => {
    expect(
      isMissingUserAccessTable(new Error('relation "system.user_access" does not exist'))
    ).toBe(true)
    expect(isMissingUserAccessTable(new Error('no such table: system_user_access'))).toBe(true)
  })
})

describe('toRecordIdList', () => {
  test('reads a Postgres array as it is and a SQLite JSON array from its text', () => {
    expect(toRecordIdList(['r1', 'r2'])).toEqual(['r1', 'r2'])
    expect(toRecordIdList('["r1","r2"]')).toEqual(['r1', 'r2'])
  })

  test('reads anything else, unreadable text included, as no records', () => {
    for (const value of ['{oops', '{"r1":true}', 'null', '', null, undefined, 42]) {
      expect(toRecordIdList(value)).toEqual([])
    }
  })
})

const textOf = (kind: 'postgres' | 'sqlite', reach: OrganizationReach): string => {
  const statement = grantsWithinReach(withinReachOf(dialectOf(kind), reach)) as SQL
  return kind === 'postgres'
    ? new PgDialect().sqlToQuery(statement).sql
    : new SQLiteDialect().sqlToQuery(statement).sql
}

describe('grantsWithinReach', () => {
  const app = {
    auth: {
      scopeTables: ['cases', 'guides', 'ledger', 'retired'],
      organizations: { sharedTables: ['guides'] },
    },
    tables: [
      { name: 'cases', primaryKey: { type: 'text', field: 'reference' } },
      { name: 'guides' },
      { name: 'ledger', source: { connection: 'warehouse', relation: 'ledger' } },
      { name: 'notes' },
    ],
  }

  test('looks a grant of no organisation up in the table it opens, by the key it names records with', () => {
    const inOne = reachOfOrganization(app, { id: 'a' })
    expect(textOf('postgres', inOne)).toBe(
      ' AND ("organization_id" = $1 OR ("organization_id" IS NULL AND ("table_slug" = $2 OR ("table_slug" = $3 AND EXISTS (SELECT 1 FROM (SELECT * FROM "cases" WHERE "organization_id" = $4) AS "granted_record" WHERE CAST("granted_record"."reference" AS TEXT) = ANY("system"."user_access"."record_ids"))))))'
    )
    expect(textOf('sqlite', inOne)).toBe(
      ' AND ("organization_id" = ? OR ("organization_id" IS NULL AND ("table_slug" = ? OR ("table_slug" = ? AND EXISTS (SELECT 1 FROM (SELECT * FROM "cases" WHERE "organization_id" = ?) AS "granted_record" WHERE CAST("granted_record"."reference" AS TEXT) IN (SELECT CAST(value AS TEXT) FROM json_each("system_user_access"."record_ids")))))))'
    )
  })

  test('counts only a shared table outside every organisation, and adds nothing without the key', () => {
    expect(textOf('postgres', reachOfNobody(app))).toBe(
      ' AND ("organization_id" IS NULL AND ("table_slug" = $1))'
    )
    expect(textOf('postgres', NEUTRAL_REACH)).toBe('')
  })
})
