/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { stampOrganizationColumn } from '../sql/sql-organization-column'
import { ofSameOrganization } from './lookup-organization'
import type { Table } from '@/domain/models/app/tables'

const tables = [
  { name: 'projects' },
  { name: 'invoices' },
  { name: 'prices' },
] as unknown as Table[]
const app = { auth: { organizations: { sharedTables: ['prices'] } } } as never

const stamped = stampOrganizationColumn(tables, app)
const invoice = { table: 'invoices', alias: 'l' }
const project = { table: 'projects', alias: 'base' }

describe('ofSameOrganization', () => {
  test('joins two customer tables on the organisation of their records', () => {
    expect(ofSameOrganization(stamped, invoice, project)).toEqual([
      'l.organization_id IS NOT DISTINCT FROM base.organization_id',
    ])
  })

  test('adds nothing when either table is shared, or the app serves no organisation', () => {
    expect(ofSameOrganization(stamped, invoice, { table: 'prices', alias: 'base' })).toEqual([])
    expect(ofSameOrganization(tables, invoice, project)).toEqual([])
    expect(ofSameOrganization(undefined, invoice, project)).toEqual([])
  })
})
