/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { sql, type SQL } from 'drizzle-orm'
import { PgDialect } from 'drizzle-orm/pg-core'
import {
  NEUTRAL_REACH,
  reachOfInstanceJob,
  reachOfNobody,
  reachOfOrganization,
  reachOfStaff,
  type OrganizationReach,
} from '@/domain/models/app/auth/organization-reach-service'
import { dialectOf, type Dialect } from '../../drizzle/layer'
import {
  andWithinReach,
  andWritableWithinReach,
  beyondOrganizations,
  keepingOrganization,
  linkedWithinReach,
  organizationOfNewRow,
  tenantRelation,
  tenantRows,
  tenantTarget,
  UnownedRecordError,
  withinReachOf,
} from './tenant-relation'

/** A web host's app: projects belong to its customers, the price book is shared. */
const app = {
  name: 'web-host',
  auth: { organizations: { sharedTables: ['prices'] } },
  tables: [{ name: 'projects' }, { name: 'prices' }],
}

const FELDSPAR = 'org-feldspar'

const REACHES = {
  one: reachOfOrganization(app, { id: FELDSPAR }),
  staff: reachOfStaff(app),
  job: reachOfInstanceJob(app),
  none: reachOfNobody(app),
} as const

const on = (reach: OrganizationReach) => withinReachOf(dialectOf('postgres'), reach)

const textOf = (statement: Readonly<SQL>) => {
  const { sql: text, params } = new PgDialect().sqlToQuery(statement as SQL)
  return { text, params }
}

const readOf = (reach: OrganizationReach, table: string) =>
  textOf(sql`SELECT * FROM ${tenantRelation(on(reach), table)}`)

describe('reading a table', () => {
  test('one organisation reads its own records, bound as a value', () => {
    expect(readOf(REACHES.one, 'projects')).toEqual({
      text: 'SELECT * FROM (SELECT * FROM "projects" WHERE "organization_id" = $1) AS "projects"',
      params: [FELDSPAR],
    })
  })

  test('nobody reads none', () => {
    expect(readOf(REACHES.none, 'projects').text).toBe(
      'SELECT * FROM (SELECT * FROM "projects" WHERE 1 = 0) AS "projects"'
    )
  })

  test('staff and an instance job read every record, and everyone reads a shared table whole', () => {
    expect(readOf(REACHES.staff, 'projects').text).toBe('SELECT * FROM "projects"')
    expect(readOf(REACHES.job, 'projects').text).toBe('SELECT * FROM "projects"')
    for (const reach of Object.values(REACHES)) {
      expect(readOf(reach, 'prices')).toEqual({ text: 'SELECT * FROM "prices"', params: [] })
    }
  })

  test('the stored rows of a table with computed fields are limited as the table is', () => {
    expect(readOf(REACHES.one, 'projects_base').params).toEqual([FELDSPAR])
  })

  test('an alias, rows read by another relation, and a condition carry the same limit', () => {
    const dialect = on(REACHES.one)
    expect(textOf(tenantRelation(dialect, 'projects', sql.identifier('p'))).text).toBe(
      '(SELECT * FROM "projects" WHERE "organization_id" = $1) AS "p"'
    )
    expect(textOf(tenantRows(dialect, 'projects', sql`(SELECT 1)`)).text).toBe(
      '(SELECT * FROM (SELECT 1) AS "projects" WHERE "organization_id" = $1) AS "projects"'
    )
    expect(textOf(andWithinReach(dialect, 'projects', sql`"p"`)).text).toBe(
      ' AND "p"."organization_id" = $1'
    )
  })

  test('the ids a link table holds are those of records the caller reaches', () => {
    const linked = linkedWithinReach(on(REACHES.one), 'projects', sql`"project_id"`)
    expect(textOf(linked ?? sql``).text).toBe(
      '"project_id" IN (SELECT id FROM (SELECT * FROM "projects" WHERE "organization_id" = $1) AS "projects")'
    )
    expect(linkedWithinReach(on(REACHES.staff), 'projects', sql`"project_id"`)).toBeUndefined()
  })
})

describe('writing a table', () => {
  test('one organisation changes its own records; everyone else changes none', () => {
    expect(textOf(andWritableWithinReach(on(REACHES.one), 'projects'))).toEqual({
      text: ' AND "organization_id" = $1',
      params: [FELDSPAR],
    })
    for (const reach of [REACHES.staff, REACHES.job, REACHES.none]) {
      expect(textOf(andWritableWithinReach(on(reach), 'projects')).text).toBe(' AND 1 = 0')
      expect(textOf(andWritableWithinReach(on(reach), 'prices')).text).toBe('')
    }
  })

  test('a new record is filed in the organisation, and refused where there is none', () => {
    expect(organizationOfNewRow(on(REACHES.one), 'projects')).toEqual({ organization_id: FELDSPAR })
    expect(organizationOfNewRow(on(REACHES.one), 'prices')).toEqual({})
    for (const reach of [REACHES.staff, REACHES.job, REACHES.none]) {
      expect(() => organizationOfNewRow(on(reach), 'projects')).toThrow(UnownedRecordError)
      expect(organizationOfNewRow(on(reach), 'prices')).toEqual({})
    }
  })

  test('a record never changes organisation', () => {
    const dialect = on(REACHES.one)
    expect(() => keepingOrganization(dialect, 'projects', ['name', 'organization_id'])).toThrow(
      UnownedRecordError
    )
    expect(() => keepingOrganization(dialect, 'projects', ['name'])).not.toThrow()
    expect(() => keepingOrganization(dialect, 'prices', ['organization_id'])).not.toThrow()
  })
})

describe('an app declaring no organisation', () => {
  test('gets the bare table and no condition, value or column', () => {
    const dialect = on(NEUTRAL_REACH)
    expect(readOf(NEUTRAL_REACH, 'projects')).toEqual({
      text: 'SELECT * FROM "projects"',
      params: [],
    })
    expect(textOf(tenantRelation(dialect, 'projects', sql.identifier('p'))).text).toBe(
      '"projects" AS "p"'
    )
    expect(textOf(andWithinReach(dialect, 'projects')).text).toBe('')
    expect(textOf(andWritableWithinReach(dialect, 'projects')).text).toBe('')
    expect(organizationOfNewRow(dialect, 'projects')).toEqual({})
    expect(readOf(beyondOrganizations(dialectOf('postgres')).reach, 'projects').params).toEqual([])
  })
})

describe('a statement without the boundary', () => {
  test('does not typecheck: a plain dialect is not one that knows its caller', () => {
    const dialect: Dialect = dialectOf('postgres')
    const refusedByTheTypes = () => [
      // @ts-expect-error -- a dialect that was given no reach names no table to read
      tenantRelation(dialect, 'projects'),
      // @ts-expect-error -- nor to write
      tenantTarget(dialect, 'projects'),
      // @ts-expect-error -- and a reach added by hand does not make it one
      tenantRelation({ ...dialect, reach: NEUTRAL_REACH }, 'projects'),
    ]
    expect(refusedByTheTypes).toBeFunction()
  })
})
