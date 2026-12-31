/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { adminReadToolName, findAdminReadToolCollision } from './admin-mcp-read-tools'

const RESERVED = new Set([
  'crm_admin_automation_runs_list',
  'crm_admin_automation_run_read',
  'crm_admin_automations_overview',
  'crm_admin_automations_catalog',
])

describe('adminReadToolName', () => {
  test('prefixes the suffix with `{app}_admin_`', () => {
    expect(adminReadToolName('crm', 'automation_runs_list')).toBe('crm_admin_automation_runs_list')
  })
})

describe('findAdminReadToolCollision', () => {
  test('answers nothing when no user tool takes an admin read tool name', () => {
    expect(
      findAdminReadToolCollision(
        'crm',
        RESERVED,
        ['crm_admin_notes_list', 'crm_invoices_list'],
        ['admin_notes', 'invoices']
      )
    ).toBeUndefined()
  })

  test('names the table whose tool takes an admin read tool name', () => {
    expect(
      findAdminReadToolCollision(
        'crm',
        RESERVED,
        ['crm_admin_automation_runs_list'],
        ['admin_automation_runs']
      )
    ).toEqual({ toolName: 'crm_admin_automation_runs_list', tableName: 'admin_automation_runs' })
  })

  test('picks the longest table prefix when two tables prefix the colliding name', () => {
    expect(
      findAdminReadToolCollision(
        'crm',
        RESERVED,
        ['crm_admin_automation_runs_list'],
        ['admin_automation', 'admin_automation_runs']
      )?.tableName
    ).toBe('admin_automation_runs')
  })

  test('still reports a collision no table can be named for', () => {
    expect(
      findAdminReadToolCollision('crm', RESERVED, ['crm_admin_automations_catalog'], [])
    ).toEqual({
      toolName: 'crm_admin_automations_catalog',
      tableName: undefined,
    })
  })
})
