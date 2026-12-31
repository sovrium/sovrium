/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { consoleTableView } from '@/domain/models/app/auth/console-table-view-service'
import { reachOfStaff } from '@/domain/models/app/auth/organization-reach-service'
import { gateMountedWrites } from './mounted-write-gate'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'

const jobs = { name: 'jobs', fields: [] }
const app = { name: 'console', tables: [jobs] } as unknown as App
const ofCustomers = {
  name: 'console',
  tables: [
    consoleTableView(jobs, {
      session: { userId: 'u-1', role: 'admin' } as SessionInfo,
      tables: [jobs],
      translate: (text) => text,
      reach: reachOfStaff({ auth: { organizations: {} }, tables: [jobs] }),
    }),
  ],
} as unknown as App

const grid = { type: 'table', dataSource: { table: 'jobs' }, selection: { mode: 'multiple' } }
const writer = new Set(['edit-operations'] as const)
const closed = { _canCreate: false, _canUpdate: false, _canDelete: false }

describe('gateMountedWrites', () => {
  test('leaves the grid of a caller who may write, and any page of no mount', () => {
    expect(gateMountedWrites(grid, { granted: writer, app })).toBe(grid)
    expect(gateMountedWrites(grid, { app })).toBe(grid)
  })

  test('closes every write to a caller who may make none', () => {
    expect(gateMountedWrites(grid, { granted: new Set(), app })).toEqual({ ...grid, props: closed })
  })

  test('closes them to anyone over records of customers, whose rows are not picked', () => {
    expect(gateMountedWrites(grid, { granted: writer, app: ofCustomers })).toEqual({
      type: 'table',
      dataSource: { table: 'jobs' },
      props: closed,
    })
  })
})
