/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { sql, type SQL } from 'drizzle-orm'
import { PgDialect, pgTable, text } from 'drizzle-orm/pg-core'
import {
  NEUTRAL_REACH,
  reachOfInstanceJob,
  reachOfNobody,
  reachOfOrganization,
  reachOfStaff,
  type OrganizationReach,
} from '@/domain/models/app/auth/organization-reach-service'
import { dialectOf } from '../../drizzle/layer'
import {
  andOwned,
  organizationBesideRecord,
  organizationColumnOf,
  organizationColumnSql,
  organizationOfOwnedRow,
  organizationReadIn,
  ownedAcrossTables,
  ownedAsFiled,
  ownedBesideRecord,
  ownedByLink,
  ownedByLinkToWrite,
  ownedOrNobodys,
  ownedOrNobodysToWrite,
  ownedTowardsLimit,
  ownedWhereFiled,
  ownedWithinReach,
  ownedWritableWithinReach,
} from './owned-rows'
import { withinReachOf } from './tenant-relation'

const app = {
  auth: { organizations: { sharedTables: ['plans'] } },
  tables: [{ name: 'invoices' }, { name: 'plans' }],
}
const files = pgTable('files', { organization: text('org'), table: text('tbl') })

const within = (reach: OrganizationReach) => withinReachOf(dialectOf('postgres'), reach)
const hers = within(reachOfOrganization(app, { id: 'org-a' }))
const staff = within(reachOfStaff(app))
const job = within(reachOfInstanceJob(app))
const nobody = within(reachOfNobody(app))
const plain = within(NEUTRAL_REACH)

const written = (condition: SQL | undefined) =>
  condition === undefined ? undefined : new PgDialect().sqlToQuery(condition)
/** The condition's text, without the grouping the query builder adds. */
const textOf = (condition: SQL | undefined) => written(condition)?.sql.replace(/[()]/g, '')

describe('the limits on the rows the engine keeps for an organisation', () => {
  test('are absent from every statement of an app serving no organisations', () => {
    const { organization, table } = files
    expect([
      ownedWithinReach(plain, organization),
      ownedWritableWithinReach(plain, organization),
      ownedBesideRecord(plain, 'invoices', organization),
      ownedAcrossTables(plain, { organization, table }),
      ownedOrNobodys(plain, organization),
      ownedOrNobodysToWrite(plain, organization),
      ownedWhereFiled(plain, organization),
      ownedAsFiled(plain, organization),
      ownedByLink(plain, organization),
      ownedByLinkToWrite(plain, organization),
      ownedTowardsLimit(plain, 'invoices', organization),
    ]).toEqual(Array.from({ length: 11 }, () => undefined))
    expect(written(sql`a${andOwned(undefined)}`)?.sql).toBe('a')
    const { column, value } = organizationColumnSql(undefined)
    expect(written(sql`(id${column}) VALUES (1${value})`)?.sql).toBe('(id) VALUES (1)')
    expect(organizationOfOwnedRow(plain)).toEqual({})
    expect(organizationBesideRecord(plain, 'invoices')).toEqual({})
  })

  test('file a row under the organisation the caller works in, and one about a shared record under none', () => {
    expect(organizationOfOwnedRow(hers)).toEqual({ organizationId: 'org-a' })
    expect(organizationBesideRecord(hers, 'invoices')).toEqual({ organizationId: 'org-a' })
    expect(organizationBesideRecord(hers, 'plans')).toEqual({})
    for (const dialect of [staff, job, nobody]) expect(organizationOfOwnedRow(dialect)).toEqual({})
  })

  test('show her own rows alone, every row to staff and to a job, none to anybody else', () => {
    const column = files.organization
    expect(textOf(ownedWithinReach(hers, column))).toBe('"files"."org" = $1')
    expect(written(ownedWithinReach(hers, column))?.params).toEqual(['org-a'])
    expect(ownedWithinReach(staff, column)).toBeUndefined()
    expect(ownedWithinReach(job, column)).toBeUndefined()
    expect(textOf(ownedWithinReach(nobody, column))).toBe('1 = 0')
    expect(ownedBesideRecord(nobody, 'plans', column)).toBeUndefined()
  })

  test('find what a person keeps once per organisation where it was filed', () => {
    expect(textOf(ownedWhereFiled(hers, files.organization))).toBe('"files"."org" = $1')
    for (const dialect of [staff, job, nobody]) {
      expect(textOf(ownedWhereFiled(dialect, files.organization))).toBe('"files"."org" is null')
    }
  })

  test('let staff and a job change none of them', () => {
    const column = files.organization
    expect(textOf(ownedWritableWithinReach(hers, column))).toBe('"files"."org" = $1')
    expect(textOf(ownedWritableWithinReach(staff, column))).toBe('1 = 0')
    expect(textOf(ownedWritableWithinReach(job, column))).toBe('1 = 0')
    expect(textOf(ownedOrNobodysToWrite(staff, column))).toBe('"files"."org" is null')
  })

  test('keep a row of no organisation in reach where it is about a person or a shared record', () => {
    const { organization, table } = files
    expect(textOf(ownedOrNobodys(hers, organization))).toBe(
      '"files"."org" = $1 or "files"."org" is null'
    )
    expect(textOf(ownedOrNobodys(nobody, organization))).toBe('"files"."org" is null')
    expect(textOf(ownedAcrossTables(hers, { organization, table }))).toBe(
      '"files"."org" = $1 or "files"."org" is null and "files"."tbl" not in $2, $3'
    )
    expect(textOf(ownedAcrossTables(nobody, { organization, table }))).toBe(
      '"files"."org" is null and "files"."tbl" not in $1, $2'
    )
  })
  test('count towards a limit her own rows, and every row where all fill one shared table', () => {
    const { organization } = files
    expect(textOf(ownedTowardsLimit(hers, 'invoices', organization))).toBe('"files"."org" = $1')
    expect(textOf(ownedTowardsLimit(hers, undefined, organization))).toBe('"files"."org" = $1')
    expect(textOf(ownedTowardsLimit(nobody, 'invoices', organization))).toBe(
      '"files"."org" is null'
    )
    expect(ownedTowardsLimit(hers, 'plans', organization)).toBeUndefined()
  })

  test('open a private link for whoever holds it, except in another organisation', () => {
    expect(textOf(ownedByLink(hers, files.organization))).toBe(
      '"files"."org" = $1 or "files"."org" is null'
    )
    for (const dialect of [staff, job]) {
      expect(ownedByLink(dialect, files.organization)).toBeUndefined()
    }
  })

  test('open a private link for a visitor until the organisation of its row closes', () => {
    expect(textOf(ownedByLink(nobody, files.organization))).toBe(
      'NOT EXISTS SELECT 1 FROM system."organization_closures" AS closing WHERE closing.organization_id = "files"."org"'
    )
  })

  test('let a private link change no row of an organisation for staff, and what it opens for others', () => {
    const { organization } = files
    for (const dialect of [staff, job]) {
      expect(textOf(ownedByLinkToWrite(dialect, organization))).toBe('"files"."org" is null')
    }
    for (const dialect of [hers, nobody]) {
      expect(textOf(ownedByLinkToWrite(dialect, organization))).toBe(
        textOf(ownedByLink(dialect, organization))
      )
    }
  })

  test('summarise her own rows, all of them for staff, and nobody’s for a visitor', () => {
    expect(textOf(ownedAsFiled(hers, files.organization))).toBe('"files"."org" = $1')
    expect(textOf(ownedAsFiled(nobody, files.organization))).toBe('"files"."org" is null')
    expect(ownedAsFiled(staff, files.organization)).toBeUndefined()
  })

  test('add their condition and their column to a hand-written statement', () => {
    const condition = andOwned(ownedWhereFiled(hers, files.organization))
    expect(textOf(sql`a = 1${condition}`)).toBe('a = 1 AND "files"."org" = $1')
    const { column, value } = organizationColumnSql('org-a')
    expect(written(sql`(id${column}) VALUES (1${value})`)?.sql).toBe(
      '(id, organization_id) VALUES (1, $1)'
    )
  })
  test('read the organisation of each row in an app serving several, and only there', () => {
    expect(textOf(sql`SELECT id${organizationColumnOf(plain)}`)).toBe('SELECT id')
    expect(textOf(sql`SELECT id${organizationColumnOf(staff)}`)).toBe(
      'SELECT id, "organization_id"'
    )
    expect(textOf(sql`SELECT r.id${organizationColumnOf(job, 'r')}`)).toBe(
      'SELECT r.id, "r"."organization_id"'
    )
    expect(organizationReadIn({ organization_id: 'org-a' })).toEqual({ organizationId: 'org-a' })
    expect(organizationReadIn({ organization_id: null })).toEqual({})
    expect(organizationReadIn({ id: '1' })).toEqual({})
  })
})
