/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { refuseUnassignedRecords, unassignedRecordsRefusal } from './unassigned-records-check'
import type { App } from '@/domain/models/app'

describe('the start over records of no organisation', () => {
  test('the refusal names each table and the commands that settle it', () => {
    const said = unassignedRecordsRefusal([
      { table: 'projects', count: 1 },
      { table: 'invoices', count: 12 },
    ])
    expect(said).toContain('  projects: 1 record\n  invoices: 12 records')
    expect(said).toContain('sovrium organizations assign <organization id>')
  })

  test('an app serving no organisation, and a render that exits, read nothing', () => {
    const plain = { name: 'plain', tables: [{ name: 'projects' }] } as unknown as App
    const agency = { ...plain, auth: { organizations: {} } } as unknown as App
    expect(refuseUnassignedRecords(plain, {})).toBe(Effect.void)
    expect(refuseUnassignedRecords(agency, { ephemeral: true })).toBe(Effect.void)
  })
})
