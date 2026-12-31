/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { adviseIndexOverflow, advisePerformance } from './advise-performance-service'

const orders = (extra: Record<string, unknown> = {}) => ({
  name: 'orders',
  fields: [
    { name: 'reference', type: 'single-line-text', unique: true },
    { name: 'status', type: 'single-line-text' },
    { name: 'total', type: 'decimal' },
  ],
  views: [
    {
      id: 'open_orders',
      filters: { and: [{ field: 'status', operator: 'equals', value: 'open' }] },
      sorts: [{ field: 'total', direction: 'desc' }],
    },
  ],
  ...extra,
})

describe('advisePerformance', () => {
  test('reports an older index the derived one covers, naming both, with the fix to drop it', () => {
    const findings = advisePerformance({ tables: [orders()] }, [
      {
        table: 'orders',
        rows: 3,
        indexes: [
          { name: 'idx_orders_status', columns: ['status'] },
          { name: 'sovrium_orders_status_total', columns: ['status', 'total'] },
        ],
      },
    ])
    expect(findings).toHaveLength(1)
    expect(findings[0]).toMatchObject({
      rule: 'superseded-index',
      category: 'performance',
      severity: 'low',
      path: 'tables.orders',
    })
    expect(findings[0]?.message).toContain('idx_orders_status')
    expect(findings[0]?.message).toContain('sovrium_orders_status_total')
    expect(findings[0]?.fix).toContain('DROP INDEX idx_orders_status')
  })

  test('quotes a name its drop statement could not carry bare', () => {
    const findings = advisePerformance({ tables: [orders()] }, [
      {
        table: 'orders',
        rows: 3,
        indexes: [
          { name: 'Orders By Status', columns: ['status'] },
          { name: 'sovrium_orders_status_total', columns: ['status', 'total'] },
        ],
      },
    ])
    expect(findings[0]?.fix).toContain('DROP INDEX "Orders By Status";')
  })

  test('says nothing of an index over exactly the columns a derived index wants: it is adopted', () => {
    expect(
      advisePerformance({ tables: [orders()] }, [
        {
          table: 'orders',
          rows: 3,
          indexes: [{ name: 'by_status', columns: ['status', 'total'] }],
        },
      ])
    ).toEqual([])
  })

  test('reports an older index an engine-made unique index covers', () => {
    const findings = advisePerformance({ tables: [orders({ views: [] })] }, [
      {
        table: 'orders',
        rows: 3,
        indexes: [
          { name: 'idx_orders_reference', columns: ['reference'] },
          { name: 'orders_reference_key', columns: ['reference'] },
        ],
      },
    ])
    expect(findings.map((finding) => finding.message)).toEqual([
      expect.stringContaining('"orders_reference_key"'),
    ])
  })

  test('leaves alone the indexes the engine names and the ones a unique rule names', () => {
    const findings = advisePerformance(
      { tables: [orders({ unique: [{ name: 'idx_orders_status', fields: ['status'] }] })] },
      [
        {
          table: 'orders',
          rows: 3,
          indexes: [
            { name: 'idx_orders_status', columns: ['status'] },
            { name: 'idx_orders_deleted_at', columns: ['deleted_at'] },
          ],
        },
      ]
    )
    expect(findings).toEqual([])
  })

  test('never advises dropping a unique or a partial index, which holds a rule or other rows', () => {
    expect(
      advisePerformance({ tables: [orders()] }, [
        {
          table: 'orders',
          rows: 3,
          indexes: [
            { name: 'one_open_status', columns: ['status'], uniqueOrPartial: true },
            { name: 'sovrium_orders_status_total', columns: ['status', 'total'] },
          ],
        },
      ])
    ).toEqual([])
  })

  test('says nothing for a table the database does not hold', () => {
    expect(advisePerformance({ tables: [orders()] }, [])).toEqual([])
  })
})

describe('adviseIndexOverflow', () => {
  const fieldNames = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'] as const
  const tickets = {
    name: 'tickets',
    fields: fieldNames.map((name) => ({ name, type: 'single-line-text' })),
    views: fieldNames.map((field) => ({
      id: `by_${field}`,
      filters: { field, operator: 'equals', value: 'x' },
    })),
  }

  test('names each read left without an index past the cap', () => {
    const findings = adviseIndexOverflow({ tables: [tickets] })
    expect(findings).toHaveLength(1)
    expect(findings[0]).toMatchObject({
      rule: 'derived-index-overflow',
      severity: 'low',
      path: 'tables.tickets',
    })
    expect(findings[0]?.message).toContain('view "by_i"')
    expect(findings[0]?.message).toContain('view "by_j"')
    expect(findings[0]?.message).not.toContain('view "by_a"')
  })

  test('says nothing for a table within the cap', () => {
    expect(adviseIndexOverflow({ tables: [orders()] })).toEqual([])
  })
})
