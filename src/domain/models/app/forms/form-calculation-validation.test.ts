/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateCalculationFormulas } from './form-calculation-validation'

const form = (extra: ReadonlyArray<{ kind: string; name: string; formula: string }>) => ({
  name: 'quote',
  fields: [
    { kind: 'table-field', column: 'customer' },
    { kind: 'standalone', name: 'covers' },
    { kind: 'calculation', name: 'subtotal', formula: '{{multiply covers 2}}' },
    ...extra,
  ],
})

/** The order form whose delivery fee takes `cases`, beside `extra` fields. */
const fee = (cases: ReadonlyArray<Record<string, unknown>>, extra: ReadonlyArray<object> = []) =>
  [
    {
      name: 'order',
      fields: [
        { kind: 'standalone', name: 'delivery' },
        { kind: 'calculation', name: 'delivery_fee', formula: '{{0}}', cases },
        ...extra,
      ],
    },
  ] as never

describe('validateCalculationFormulas', () => {
  test('accepts calculations over the form fields and other calculations', () => {
    expect(
      validateCalculationFormulas([
        form([{ kind: 'calculation', name: 'total', formula: '{{round (add subtotal 1) 2}}' }]),
      ])
    ).toBeUndefined()
  })

  test('names the form, the calculation and an unknown field', () => {
    const error = validateCalculationFormulas([
      form([{ kind: 'calculation', name: 'discount', formula: '{{multiply subtotal rate}}' }]),
    ])
    expect(error).toContain("'quote'")
    expect(error).toContain("'discount'")
    expect(error).toContain("'rate'")
  })

  test('refuses a helper outside the number family', () => {
    expect(
      validateCalculationFormulas([
        form([{ kind: 'calculation', name: 'loud', formula: '{{uppercase customer}}' }]),
      ])
    ).toContain("helper 'uppercase'")
  })

  test('refuses a cycle', () => {
    expect(
      validateCalculationFormulas([
        form([
          { kind: 'calculation', name: 'a_side', formula: '{{add subtotal b_side}}' },
          { kind: 'calculation', name: 'b_side', formula: '{{add subtotal a_side}}' },
        ]),
      ])
    ).toContain('cycle')
  })

  describe('cases', () => {
    test('accepts cases reading the form fields', () => {
      expect(
        validateCalculationFormulas(
          fee([
            { when: { field: 'delivery', operator: 'eq', value: 'express' }, formula: '{{12}}' },
          ])
        )
      ).toBeUndefined()
    })

    test('names the form, the calculation and a condition reading an unknown field', () => {
      const refused = validateCalculationFormulas(
        fee([{ when: { field: 'delivary', operator: 'eq', value: 'express' }, formula: '{{12}}' }])
      )
      expect(refused).toContain("'order' calculation 'delivery_fee' case 1")
      expect(refused).toContain("'delivary'")
    })

    test('refuses a condition reading the calculation itself, inside an and', () => {
      expect(
        validateCalculationFormulas(
          fee([
            {
              when: { and: [{ field: 'delivery_fee', operator: 'gt', value: 0 }] },
              formula: '{{12}}',
            },
          ])
        )
      ).toContain('the calculation itself')
    })

    test('refuses a helper outside the number family in a case formula', () => {
      expect(
        validateCalculationFormulas(
          fee([
            {
              when: { field: 'delivery', operator: 'eq', value: 'x' },
              formula: '{{uppercase delivery}}',
            },
          ])
        )
      ).toContain("'uppercase'")
    })

    test('refuses a cycle through a case condition', () => {
      const refused = validateCalculationFormulas(
        fee(
          [{ when: { field: 'discount', operator: 'gt', value: 0 }, formula: '{{12}}' }],
          [{ kind: 'calculation', name: 'discount', formula: '{{multiply delivery_fee 0.1}}' }]
        )
      )
      expect(refused).toContain('cycle')
      expect(refused).toContain('discount')
    })
  })
})
