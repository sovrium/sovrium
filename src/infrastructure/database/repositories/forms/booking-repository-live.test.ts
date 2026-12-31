/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { sql } from 'drizzle-orm'
import { PgDialect } from 'drizzle-orm/pg-core'
import { reachOfOrganization } from '@/domain/models/app/auth/organization-reach-service'
import { dialectOf } from '@/infrastructure/database/drizzle/layer'
import {
  beyondOrganizations,
  withinReachOf,
} from '@/infrastructure/database/table-queries/statement/tenant-relation'
import { bookingSql, occupiedSql } from './booking-repository-live'

/** An app serving no organisations. */
const postgres = beyondOrganizations(dialectOf('postgres'))

const columns = {
  table: 'bookings',
  start: 'starts_at',
  end: 'ends_at',
  seat: 'seat',
  status: 'status',
  email: 'email',
}

describe('the booking repository queries', () => {
  test('reads a link’s record by its id in the column’s own type, never casting the column', () => {
    const query = new PgDialect().sqlToQuery(bookingSql(postgres, columns, '42', sql``))
    expect(query.params).toContain(42)
    expect(query.sql).not.toMatch(/CAST/i)
  })

  test('counts every live row holding a seat, whatever its status', () => {
    const query = new PgDialect().sqlToQuery(occupiedSql(postgres, columns, { from: 0, to: 1 }))
    expect(query.sql).toContain('"seat" IS NOT NULL')
    expect(query.sql).not.toContain('"status"')
  })

  test('reads the bookings of one organisation alone, on a table that is its customers’', () => {
    const app = { auth: { organizations: {} }, tables: [{ name: 'bookings' }] }
    const hers = withinReachOf(dialectOf('postgres'), reachOfOrganization(app, { id: 'org-a' }))
    const held = new PgDialect().sqlToQuery(occupiedSql(hers, columns, { from: 0, to: 1 }))
    const opened = new PgDialect().sqlToQuery(bookingSql(hers, columns, '42', sql``))
    expect([held.sql, opened.sql].filter((text) => text.includes('organization_id'))).toHaveLength(
      2
    )
    expect(held.params).toContain('org-a')
    expect(opened.params).toContain('org-a')
  })
})
