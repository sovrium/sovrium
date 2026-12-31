/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { readsAnotherRecord } from './bound-node-record'
import type { Component } from '@/domain/models/app/pages/components'

const node = (shape: Record<string, unknown>): Component => shape as unknown as Component

const single = (table: string) => node({ type: 'card', dataSource: { mode: 'single', table } })

describe('readsAnotherRecord', () => {
  test('a sheet bound to a system detail reads the row it opens, not the page record', () => {
    const sheet = node({
      type: 'sheet',
      props: { title: '$record.label' },
      dataSource: { system: { endpoint: '/api/admin/forms/quote/submissions/:id' } },
    })
    expect(readsAnotherRecord(sheet, undefined)).toBe(true)
  })

  test('a sheet bound to a table reads the row it opens, even the page table', () => {
    expect(
      readsAnotherRecord(node({ type: 'sheet', dataSource: { table: 'quotes' } }), 'quotes')
    ).toBe(true)
  })

  test('a sheet with no binding of its own keeps the page record', () => {
    expect(
      readsAnotherRecord(node({ type: 'sheet', props: { title: '$record.label' } }), undefined)
    ).toBe(false)
  })

  test('a single binding to another table reads its own record; to the page table it does not', () => {
    expect(readsAnotherRecord(single('suppliers'), 'quotes')).toBe(true)
    expect(readsAnotherRecord(single('quotes'), 'quotes')).toBe(false)
  })

  test('a list binding keeps the page record', () => {
    expect(
      readsAnotherRecord(node({ type: 'table', dataSource: { table: 'quotes' } }), undefined)
    ).toBe(false)
  })
})
