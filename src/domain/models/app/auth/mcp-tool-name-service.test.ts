/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHash } from 'node:crypto'
import { describe, expect, test } from 'bun:test'
import {
  buildAutomationToolDescription,
  buildAutomationToolName,
  buildTableToolDescription,
  buildTableToolName,
  findToolNameCollision,
  servedToolName,
  toolSafeName,
  toolSafeTableName,
  trailingToolOperation,
} from './mcp-tool-name-service'

const hash8 = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 8)

const VALID = /^[A-Za-z0-9_-]{1,64}$/

describe('toolSafeName', () => {
  test('drops a leading @ and turns every other bad character into _', () => {
    expect(toolSafeName('@acme/sales.v2')).toBe('acme_sales_v2')
  })

  test('leaves a valid name alone', () => {
    expect(toolSafeName('crm_contacts-list')).toBe('crm_contacts-list')
  })
})

describe('trailingToolOperation', () => {
  test('reads a table operation at the end of the name', () => {
    expect(trailingToolOperation('crm_auth_user_list')).toBe('list')
    expect(trailingToolOperation('crm_config_read')).toBe('read')
  })

  test('answers undefined when the last segment is no operation', () => {
    expect(trailingToolOperation('crm_admin_search')).toBeUndefined()
    expect(trailingToolOperation('crm_action_export-list')).toBeUndefined()
  })
})

describe('servedToolName', () => {
  test('serves a name that fits unchanged', () => {
    expect(servedToolName('crm_contacts_list', 'list')).toBe('crm_contacts_list')
  })

  test('makes an npm-scoped app prefix safe', () => {
    expect(servedToolName('@acme/sales.v2_contacts_list', 'list')).toBe(
      'acme_sales_v2_contacts_list'
    )
  })

  test('cuts a long name, keeps its operation and inserts the hash of the full safe name', () => {
    const full = `${'a'.repeat(60)}_contacts_update`
    const served = servedToolName(full, 'update')
    expect(served).toMatch(VALID)
    expect(served.length).toBe(64)
    expect(served.endsWith(`_${hash8(full)}_update`)).toBe(true)
  })

  test('hashes the safe form of the name, not the raw one', () => {
    const raw = `@acme/${'b'.repeat(70)}_notes_list`
    expect(servedToolName(raw, 'list')).toContain(hash8(toolSafeName(raw)))
  })

  test('ends a long name with no operation in the hash', () => {
    const full = `crm_action_${'x'.repeat(100)}`
    const served = servedToolName(full)
    expect(served).toMatch(VALID)
    expect(served.endsWith(`_${hash8(full)}`)).toBe(true)
  })

  test('trims a trailing _ or - of the cut head', () => {
    const full = `${'c'.repeat(49)}_-${'d'.repeat(30)}_list`
    const served = servedToolName(full, 'list')
    expect(served).toBe(`${'c'.repeat(49)}_${hash8(full)}_list`)
  })

  test('two long names sharing their beginning stay distinct', () => {
    const north = servedToolName(`${'r'.repeat(60)}_north_list`, 'list')
    const south = servedToolName(`${'r'.repeat(60)}_south_list`, 'list')
    expect(north).not.toBe(south)
  })

  test('is the same on every call', () => {
    const full = `${'s'.repeat(80)}_read`
    expect(servedToolName(full, 'read')).toBe(servedToolName(full, 'read'))
  })
})

describe('findToolNameCollision', () => {
  test('answers undefined when every served name is unique', () => {
    expect(
      findToolNameCollision([
        { full: 'a_list', served: 'a_list' },
        { full: 'b_list', served: 'b_list' },
      ])
    ).toBeUndefined()
  })

  test('names both full names served under one name', () => {
    expect(
      findToolNameCollision([
        { full: 'x.y_list', served: 'x_y_list' },
        { full: 'x/y_list', served: 'x_y_list' },
      ])
    ).toEqual({ served: 'x_y_list', first: 'x.y_list', second: 'x/y_list' })
  })
})

describe('toolSafeTableName', () => {
  test('leaves a name a tool may already carry unchanged', () => {
    expect(toolSafeTableName('contacts')).toBe('contacts')
    expect(toolSafeTableName('Clients')).toBe('Clients')
    expect(toolSafeTableName('client-notes')).toBe('client-notes')
  })

  test('turns every space and other character into an underscore', () => {
    expect(toolSafeTableName('Open Deals')).toBe('Open_Deals')
    expect(toolSafeTableName('Cl --')).toBe('Cl_--')
  })

  test('an MCP tool name built from it matches the MCP and provider name rules', () => {
    const name = buildTableToolName('crm', 'Open Deals', 'list')
    expect(name).toBe('crm_Open_Deals_list')
    expect(name).toMatch(/^[A-Za-z0-9_-]+$/)
  })
})

describe('buildTableToolDescription', () => {
  test("names the operation and the table in the engine's words", () => {
    expect(buildTableToolDescription('contacts', 'list')).toBe('list records in the contacts table')
  })
})

describe('automation tools', () => {
  test('are named {app}_automation_{name}', () => {
    expect(buildAutomationToolName('crm', 'send-report')).toBe('crm_automation_send-report')
  })

  test("are described by the automation's own description when it has one", () => {
    expect(buildAutomationToolDescription('send-report', 'Email the quarterly report.')).toBe(
      'Email the quarterly report.'
    )
  })

  test("fall back to the engine's sentence when the description is missing or blank", () => {
    expect(buildAutomationToolDescription('send-report', undefined)).toBe(
      "Run the 'send-report' automation"
    )
    expect(buildAutomationToolDescription('send-report', '  ')).toBe(
      "Run the 'send-report' automation"
    )
  })
})
