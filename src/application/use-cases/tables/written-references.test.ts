/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { namedReferences } from './written-references'
import type { App } from '@/domain/models/app'

const app = {
  name: 'agency',
  tables: [
    {
      id: 1,
      name: 'clients',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' },
        { id: 2, name: 'contract', type: 'single-attachment' },
        { id: 3, name: 'annexes', type: 'multiple-attachments' },
      ],
    },
  ],
} as unknown as App

describe('namedReferences', () => {
  test('lists each field’s files across the rows, each once, whatever names them', () => {
    const rows = [
      { name: 'a.pdf', contract: 'a.pdf', annexes: ['b.pdf', 'c.pdf'] },
      { contract: { key: 'd.pdf' }, annexes: ['b.pdf'] },
    ]
    expect(namedReferences(app, 'clients', rows)).toEqual([
      { names: 'file', field: 'contract', ids: ['a.pdf', 'd.pdf'] },
      { names: 'file', field: 'annexes', ids: ['b.pdf', 'c.pdf'] },
    ])
  })

  test('a write that names no file, or clears one, confirms nothing', () => {
    expect(namedReferences(app, 'clients', [{ name: 'Maison Lorme', contract: null }])).toEqual([])
    expect(namedReferences(undefined, 'clients', [{ contract: 'a.pdf' }])).toEqual([])
  })

  test('a seed confirms its accounts alone', () => {
    expect(namedReferences(app, 'clients', [{ contract: 'a.pdf' }], 'accounts')).toEqual([])
  })
})
