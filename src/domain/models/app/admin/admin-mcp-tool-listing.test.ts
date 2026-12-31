/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { compileMcpTools } from '@/presentation/api/mcp/tool-compiler'
import { listMcpTools } from './admin-mcp-tool-listing'
import type { App } from '@/domain/models/app'

/**
 * Build a minimal `App` carrying only the fields {@link listMcpTools} reads
 * (name + tables/automations). The util ignores everything else, so a
 * focused partial cast keeps each case readable.
 */
const appWith = (parts: Partial<App>): App => ({ name: 'demo', ...parts }) as unknown as App

describe('listMcpTools — config-derived MCP tool catalog', () => {
  test('returns an empty list for a config with no table and no manual automation', () => {
    expect(listMcpTools(appWith({}))).toEqual([])
    expect(
      listMcpTools(
        appWith({
          actions: [{ name: 'sync' }],
          automations: [{ name: 'on-create', triggers: [{ type: 'record.created' }] }],
        } as unknown as Partial<App>)
      )
    ).toEqual([])
  })

  test('every table exposes all five CRUD verbs, namespaced by app + table', () => {
    const tools = listMcpTools(
      appWith({ tables: [{ name: 'contacts' }] } as unknown as Partial<App>)
    )
    expect(tools.map((tool) => tool.name)).toEqual([
      'demo_contacts_read',
      'demo_contacts_list',
      'demo_contacts_create',
      'demo_contacts_update',
      'demo_contacts_delete',
    ])
    expect(tools.every((tool) => tool.category === 'table')).toBe(true)
  })

  test('a table held in an outside database is no tool', () => {
    const tools = listMcpTools(
      appWith({
        tables: [{ name: 'customers', source: { connection: 'erp' } }],
      } as unknown as Partial<App>)
    )
    expect(tools).toEqual([])
  })

  test('manual automations contribute one tool each after the tables; an action template none', () => {
    const tools = listMcpTools(
      appWith({
        tables: [{ name: 'contacts' }],
        actions: [{ name: 'invite' }],
        automations: [
          { name: 'nightly', triggers: [{ type: 'manual' }] },
          // A non-manual trigger is NOT MCP-callable → excluded.
          { name: 'on-create', triggers: [{ type: 'record.created' }] },
        ],
      } as unknown as Partial<App>)
    )
    expect(tools.map((tool) => ({ name: tool.name, category: tool.category }))).toEqual([
      ...['read', 'list', 'create', 'update', 'delete'].map((op) => ({
        name: `demo_contacts_${op}`,
        category: 'table' as const,
      })),
      { name: 'demo_automation_nightly', category: 'automation' as const },
    ])
  })

  test("an automation is described by its own description, else by the engine's sentence", () => {
    const tools = listMcpTools(
      appWith({
        automations: [
          { name: 'nightly', description: 'Roll up yesterday', triggers: [{ type: 'manual' }] },
          { name: 'weekly', triggers: [{ type: 'manual' }] },
        ],
      } as unknown as Partial<App>)
    )
    expect(tools.map((tool) => tool.description)).toEqual([
      'Roll up yesterday',
      "Run the 'weekly' automation",
    ])
  })
})

/**
 * The reason the listing exists is that an operator and an AI must read the SAME
 * description. Pinning that on the listing alone cannot catch a change made on
 * the wire side, so this block compares the two derivations directly.
 */
describe('listMcpTools — parity with the wire-format compiler', () => {
  test('every listed tool carries byte-identical name + description to compileMcpTools', () => {
    const app = appWith({
      tables: [{ name: 'contacts' }, { name: 'orders' }],
      actions: [{ name: 'invite' }],
      automations: [
        { name: 'nightly', description: 'Roll up yesterday', triggers: [{ type: 'manual' }] },
        { name: 'weekly', triggers: [{ type: 'manual' }] },
      ],
    } as unknown as Partial<App>)

    const listed = listMcpTools(app).map((t) => ({ name: t.name, description: t.description }))
    const wire = compileMcpTools(app).map((t) => ({ name: t.name, description: t.description }))

    // Positive control: a parity assertion over two empty arrays proves nothing.
    expect(listed.length).toBe(12)
    expect(listed).toEqual(wire)
  })
})
