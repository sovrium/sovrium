/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a unique rule becomes in an app serving several organisations: an index
 * closed by the organisation of each record, so the rule holds inside every one
 * of them, unless it says `across`. And how a database written before the app
 * served any is brought to it.
 */

import { describe, expect, test } from 'bun:test'
import { generateIndexStatements } from '../generators/index-generators'
import { applySchemaDefaults } from '../schema/apply-schema-defaults'
import { uniqueShapeDrift } from '../table-operations/live-unique-shape'
import type { App } from '@/domain/models/app'

const hosting = (auth: object): App =>
  ({
    name: 'web-host',
    auth,
    tables: [
      {
        id: 1,
        name: 'projects',
        fields: [
          { id: 1, name: 'name', type: 'single-line-text', unique: true },
          { id: 2, name: 'year', type: 'integer' },
          { id: 3, name: 'number', type: 'integer' },
        ],
        unique: [{ fields: ['year', 'number'] }],
      },
      {
        id: 2,
        name: 'domains',
        fields: [
          { id: 1, name: 'hostname', type: 'single-line-text' },
          { id: 2, name: 'zone', type: 'single-line-text' },
        ],
        unique: [
          { fields: ['hostname'], across: 'all-organizations' },
          { fields: ['zone'], across: 'all-organizations', where: "zone <> 'none'" },
        ],
      },
      {
        id: 3,
        name: 'prices',
        fields: [{ id: 1, name: 'sku', type: 'single-line-text', unique: true }],
      },
    ],
  }) as unknown as App

const tenant = hosting({ organizations: { sharedTables: ['prices'] } })
const plain = hosting({})

const tablesOf = (app: App) => applySchemaDefaults(app.tables ?? [], app)

const uniqueIndexesOn = (app: App) =>
  tablesOf(app)
    .flatMap((table) => generateIndexStatements(table, 'sqlite'))
    .filter((statement) => statement.startsWith('CREATE UNIQUE INDEX'))
    .map((statement) => statement.replace('CREATE UNIQUE INDEX IF NOT EXISTS ', ''))

describe('the unique indexes of an app serving organisations', () => {
  test('close with the organisation, but across all of them and on a shared table', () => {
    expect(uniqueIndexesOn(tenant)).toEqual([
      'projects_name_key ON projects (name, organization_id) WHERE deleted_at IS NULL',
      'uq_projects_year_number__0 ON projects (year, number, organization_id) WHERE deleted_at IS NULL',
      'domains_hostname_key ON domains (hostname) WHERE deleted_at IS NULL',
      `uq_domains_zone__0 ON domains (zone) WHERE deleted_at IS NULL AND (zone <> 'none')`,
      'prices_sku_key ON prices (sku) WHERE deleted_at IS NULL',
    ])
  })

  test('are what they were in an app serving none', () => {
    expect(uniqueIndexesOn(plain).join('\n')).not.toContain('organization_id')
  })
})

describe('the unique indexes a database holds', () => {
  const [name, pair] = [
    { name: 'projects_name_key', col: 'name', origin: 'c', partial: 1, uniq: 1 },
    { name: 'uq_projects_year_number__0', col: 'year', origin: 'c', partial: 1, uniq: 1 },
  ]
  const heldWith = (organization: 0 | 1) => [
    { ...name, ncols: 1 + organization },
    { ...pair, ncols: 2 + organization },
  ]
  const driftOf = (app: App, organization: 0 | 1) =>
    uniqueShapeDrift(tablesOf(app)[0]!, heldWith(organization) as never)
  const quiet = { legacy: [], stray: [], missing: [], missingKeyed: [], missingLanguages: [] }

  test('are left alone when they hold the rules as declared', () => {
    expect(driftOf(plain, 0)).toEqual(quiet)
    expect(driftOf(tenant, 1)).toEqual(quiet)
  })

  test('are built again once the app starts, or stops, serving organisations', () => {
    const rebuilt = {
      ...quiet,
      stray: ['projects_name_key', 'uq_projects_year_number__0'],
      missing: ['name'],
    }
    expect(driftOf(tenant, 0)).toEqual(rebuilt)
    expect(driftOf(plain, 1)).toEqual(rebuilt)
  })
})
