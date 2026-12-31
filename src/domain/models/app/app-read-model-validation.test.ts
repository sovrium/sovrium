/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateReadModels } from './app-read-model-validation'
import type { App } from '@/domain/models/app'

const appWith = (readModels: readonly unknown[], extra: Record<string, unknown> = {}): App =>
  ({
    name: 'ledger',
    tables: [
      {
        id: 1,
        name: 'invoices',
        fields: [
          { id: 1, name: 'number', type: 'single-line-text' },
          { id: 2, name: 'amount', type: 'integer' },
          { id: 3, name: 'issued_on', type: 'date' },
          {
            id: 4,
            name: 'client',
            type: 'relationship',
            relatedTable: 'clients',
            relationType: 'many-to-one',
          },
        ],
      },
      { id: 2, name: 'clients', fields: [{ id: 1, name: 'name', type: 'single-line-text' }] },
    ],
    readModels,
    ...extra,
  }) as unknown as App

const refusalsOf = (model: Record<string, unknown>, extra?: Record<string, unknown>) =>
  validateReadModels(appWith([{ name: 'm', kind: 'query', ...model }], extra))

describe('validateReadModels', () => {
  test('accepts a grouped read, a row read with an include and a computed column', () => {
    expect(
      refusalsOf({
        table: 'invoices',
        groupBy: [{ field: 'issued_on', bucket: 'month' }],
        metrics: [{ name: 'total', op: 'sum', field: 'amount' }],
      })
    ).toEqual([])
    expect(
      refusalsOf({
        table: 'invoices',
        fields: ['number'],
        include: [{ field: 'client', fields: ['name'] }],
        computed: [{ name: 'doubled', formula: 'amount * 2' }],
        sort: [{ field: 'number' }],
      })
    ).toEqual([])
  })

  test('refuses an order by an include, whose column holds linked records', () => {
    const refusals = refusalsOf({
      table: 'invoices',
      fields: ['number'],
      include: [{ field: 'client', as: 'buyer', fields: ['name'] }],
      sort: [{ field: 'buyer' }],
    })
    expect(refusals).toHaveLength(1)
    expect(refusals[0]).toContain("'buyer', an include")
  })

  test('refuses unknown references, each naming the read model and what it named', () => {
    const cases: readonly [Record<string, unknown>, string][] = [
      [{ table: 'quotes' }, 'quotes'],
      [{ table: 'invoices', fields: ['vat'] }, 'vat'],
      [{ table: 'invoices', include: [{ field: 'number', fields: ['name'] }] }, 'number'],
      [
        { table: 'invoices', where: [{ field: 'number', operator: 'eq', value: '$params.x' }] },
        "'x'",
      ],
      [
        {
          table: 'invoices',
          where: [{ field: 'number', operator: 'eq', value: '$currentUser.email' }],
        },
        'email',
      ],
      [
        {
          table: 'invoices',
          groupBy: [{ field: 'number', bucket: 'month' }],
          metrics: [{ name: 'n', op: 'count' }],
        },
        'no date',
      ],
    ]
    for (const [model, mention] of cases) {
      const refusals = refusalsOf(model)
      expect(refusals.length).toBeGreaterThan(0)
      expect(refusals.join('\n')).toContain("Read model 'm'")
      expect(refusals.join('\n')).toContain(mention)
    }
  })

  test('refuses the shapes the vocabulary forbids', () => {
    expect(
      refusalsOf({ table: 'invoices', metrics: [{ name: 't', op: 'sum', field: 'number' }] }).join()
    ).toContain('no number')
    expect(refusalsOf({ table: 'invoices', metrics: [{ name: 't', op: 'sum' }] }).join()).toContain(
      "'t'"
    )
    expect(
      refusalsOf({
        table: 'invoices',
        fields: ['number'],
        metrics: [{ name: 'n', op: 'count' }],
      }).join()
    ).toContain('groupBy')
    expect(
      refusalsOf({
        table: 'invoices',
        params: [{ name: 'sort', type: 'text' }],
        fields: ['number'],
      }).join()
    ).toContain('sort')
    expect(
      refusalsOf({
        table: 'invoices',
        fields: ['amount'],
        computed: [{ name: 'amount', formula: 'amount' }],
      }).join()
    ).toContain("'amount'")
    expect(
      refusalsOf({ table: 'invoices', computed: [{ name: 'pay', formula: '"salary" * 2' }] }).join()
    ).toContain('pay')
  })

  test('refuses a param or the reader on between and in, naming the operator and the value', () => {
    const between = refusalsOf({
      table: 'invoices',
      params: [{ name: 'period', type: 'date' }],
      fields: ['number'],
      where: [{ field: 'number', operator: 'between', value: '$params.period' }],
    }).join()
    expect(between).toContain(
      "'between' on 'number' takes a list written in the config, not $params.period"
    )
    expect(between).toContain('write two conditions, gte and lte')
    expect(
      refusalsOf({
        table: 'invoices',
        fields: ['number'],
        where: [{ field: 'number', operator: 'in', value: '$currentUser.id' }],
      }).join()
    ).toContain("'in' on 'number' takes a list written in the config, not $currentUser.id")
    expect(
      refusalsOf({
        table: 'invoices',
        fields: ['number'],
        where: [{ field: 'number', operator: 'in', value: ['F-1', 'F-2'] }],
      })
    ).toEqual([])
  })

  test('refuses a name an automation has', () => {
    expect(
      refusalsOf({ table: 'invoices', fields: ['number'] }, { automations: [{ name: 'm' }] }).join()
    ).toContain('automation')
  })

  test('accepts a code read model reading declared tables, and refuses one naming another', () => {
    expect(
      validateReadModels(appWith([{ name: 'c', kind: 'code', reads: ['invoices'], code: 'x' }]))
    ).toEqual([])
    expect(
      validateReadModels(
        appWith([{ name: 'c', kind: 'code', reads: ['invoices', 'quotes'], code: 'x' }])
      ).join()
    ).toContain("Read model 'c': its reads name table 'quotes', which the app does not declare")
  })
})
