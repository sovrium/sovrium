/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  reachOfNobody,
  reachOfOrganization,
} from '@/domain/models/app/auth/organization-reach-service'
import { organizationHeldIn, seedOrganizationRefusal, tablesOfOrganizations } from './organization'
import type { App } from '@/domain/models/app'

const tables = [{ name: 'customers' }, { name: 'projects' }, { name: 'plans' }]
const agency = {
  name: 'agency',
  auth: { organizations: { table: 'customers', sharedTables: ['plans'] } },
  tables,
} as unknown as App
const plain = { name: 'plain', tables } as unknown as App

const refusalOf = (app: App, names: readonly string[], organization?: string, replace = false) =>
  seedOrganizationRefusal(
    app,
    { tables: names, mode: replace ? 'replace' : 'upsert' },
    organization
  )

describe('seedOrganizationRefusal', () => {
  test('a table of the organisations needs one named; a shared one does not', async () => {
    expect(await refusalOf(agency, ['plans', 'projects'])).toStartWith(
      'projects holds the records of customer organisations. Name the one to seed with --organization <id>'
    )
    expect(await refusalOf(agency, ['plans'])).toBeUndefined()
  })

  test('an app without organisations is seeded as before, and takes no --organization', async () => {
    expect(await refusalOf(plain, ['projects'])).toBeUndefined()
    expect(await refusalOf(plain, ['projects'], 'org-a')).toContain('declares no')
  })

  test('a shared table and the one describing each organisation are never replaced', async () => {
    const refused = await refusalOf(agency, ['customers', 'plans', 'projects'], 'org-a', true)
    expect(refused).toContain('alone, and customers, plans cannot be split')
  })
})

describe('the rows a run reaches', () => {
  test('a table of the organisations is limited to the one it seeds', () => {
    const one = reachOfOrganization(agency, { id: 'org-a' })
    expect(tablesOfOrganizations(agency, ['plans', 'projects'])).toEqual(['projects'])
    expect(organizationHeldIn(one, 'projects')).toBe('org-a')
    expect(organizationHeldIn(one, 'plans')).toBeUndefined()
    expect(organizationHeldIn(reachOfNobody(agency), 'projects')).toBeUndefined()
    expect(organizationHeldIn(reachOfOrganization(plain, { id: 'x' }), 'projects')).toBeUndefined()
  })
})
