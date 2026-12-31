/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { formulaAskOf, ruledFormulasOf, withFormulas } from './rule-formulas-service'
import type { App } from '@/domain/models/app'

type AppTable = NonNullable<App['tables']>[number]

const tableWith = (rules: readonly unknown[]): AppTable =>
  ({
    id: 1,
    name: 'parcels',
    fields: [
      { id: 1, name: 'status', type: 'single-line-text', default: 'packed' },
      { id: 2, name: 'weight', type: 'integer' },
      { id: 3, name: 'lines', type: 'count', relationshipField: 'items' },
      { id: 4, name: 'size', type: 'formula', formula: "IF(weight > 20, 'heavy', 'light')" },
      { id: 5, name: 'mean', type: 'formula', formula: 'weight / lines' },
    ],
    rules,
  }) as unknown as AppTable

const validation = (field: string) => ({
  name: `needs-${field}`,
  kind: 'validate',
  require: { field, operator: 'eq', value: 'light' },
  message: 'Too heavy.',
})

describe('ruledFormulasOf', () => {
  test('names the formulas a validation reads, and no other', () => {
    expect(ruledFormulasOf(tableWith([validation('size'), validation('status')]))).toEqual(['size'])
  })

  test('leaves out a formula only a lock reads: a lock is judged on the stored record', () => {
    const lock = {
      name: 'l',
      kind: 'lock',
      when: { field: 'size', operator: 'eq', value: 'heavy' },
    }
    expect(ruledFormulasOf(tableWith([lock]))).toEqual([])
    expect(ruledFormulasOf(undefined)).toEqual([])
  })
})

describe('formulaAskOf', () => {
  const table = tableWith([validation('size')])

  test('asks on the row each write leaves: the change over the record, the defaults of a create', () => {
    const ask = formulaAskOf(
      table,
      [
        { op: 'update', existing: { status: 'packed', weight: 5 }, change: { weight: 30 } },
        { op: 'create', change: { weight: 7 } },
      ],
      'u1'
    )
    expect(ask?.formulas).toEqual(['size'])
    expect(ask?.rows).toEqual([
      { status: 'packed', weight: 30 },
      { status: 'packed', weight: 7 },
    ])
  })

  test('asks nothing of a write that stores no value, nor of a table no rule of which reads a formula', () => {
    expect(formulaAskOf(table, [{ op: 'delete', existing: { weight: 5 }, change: {} }], 'u1')).toBe(
      undefined
    )
    expect(formulaAskOf(table, [{ op: 'update', change: { weight: 5 } }], 'u1')).toBeUndefined()
    expect(
      formulaAskOf(tableWith([validation('status')]), [{ op: 'create', change: {} }], 'u1')
    ).toBeUndefined()
  })
})

describe('withFormulas', () => {
  test('gives each write the values worked out for it, a formula over other records left empty on a create', () => {
    const table = tableWith([validation('size'), validation('mean')])
    const update = { op: 'update', existing: { weight: 5 }, change: {} } as const
    const create = { op: 'create', change: {} } as const
    const values = { size: 'light', mean: 2 }
    expect(withFormulas(table, [update, create], [values, values])).toEqual([
      { ...update, formulas: values },
      { ...create, formulas: { size: 'light' } },
    ])
  })

  test('leaves the writes as they are when nothing was worked out', () => {
    const writes = [{ op: 'create', change: {} }] as const
    expect(withFormulas(tableWith([]), writes, undefined)).toBe(writes)
  })
})
