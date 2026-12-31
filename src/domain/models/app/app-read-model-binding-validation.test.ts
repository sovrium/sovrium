/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { readModelKeyHint, validateReadModelBindings } from './app-read-model-binding-validation'
import type { App } from '@/domain/models/app'

const appWith = (component: Record<string, unknown>): App =>
  ({
    name: 'desk',
    readModels: [
      {
        name: 'totals',
        kind: 'query',
        table: 'invoices',
        groupBy: ['region'],
        metrics: [{ name: 'total', op: 'sum', field: 'amount' }],
      },
      {
        name: 'of-client',
        kind: 'query',
        params: [{ name: 'client', type: 'id', required: true }],
        table: 'invoices',
        fields: ['number'],
      },
    ],
    pages: [{ name: 'home', path: '/', components: [component] }],
  }) as unknown as App

describe('validateReadModelBindings', () => {
  test('accepts a binding naming its read model, params and columns', () => {
    expect(
      validateReadModelBindings(
        appWith({
          type: 'table',
          dataSource: { readModel: 'of-client', params: { client: '$param.client' } },
          columns: [{ field: 'number' }, { field: 'id' }],
        })
      )
    ).toEqual([])
  })

  test('refuses an unknown name, a wrong param, a missing column and a write control', () => {
    const cases: readonly [Record<string, unknown>, string][] = [
      [{ type: 'table', dataSource: { readModel: 'aged' } }, "'aged'"],
      [{ type: 'table', dataSource: { readModel: 'totals', params: { x: 1 } } }, "'x'"],
      [{ type: 'table', dataSource: { readModel: 'of-client' } }, "'client'"],
      [
        { type: 'table', dataSource: { readModel: 'totals' }, columns: [{ field: 'vat' }] },
        "'vat'",
      ],
      [{ type: 'kpi', dataSource: { readModel: 'totals', value: 'vat' } }, "'vat'"],
      [{ type: 'table', readOnly: false, dataSource: { readModel: 'totals' } }, 'readOnly'],
    ]
    for (const [component, mention] of cases) {
      const refusals = validateReadModelBindings(appWith(component)).join('\n')
      expect(refusals).toContain("Page 'home'")
      expect(refusals).toContain(mention)
    }
  })
})

describe('readModelKeyHint', () => {
  test('names the read model a form was given', () => {
    const document = { pages: [{ components: [{ dataSource: { readModel: 'totals' } }] }] }
    expect(
      readModelKeyHint('pages[0].components[0].dataSource', 'form', 'readModel', { document })
    ).toContain("'totals'")
    expect(readModelKeyHint('pages[0]', 'form', 'other', { document })).toBeUndefined()
  })
})
