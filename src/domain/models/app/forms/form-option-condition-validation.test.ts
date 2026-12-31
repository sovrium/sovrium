/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateFormOptionConditions } from './form-option-condition-validation'

const onSaturday = { field: 'day', operator: 'eq' as const, value: 'saturday' }

/** The open weekend asking the day, then `question`. */
const weekend = (question: Record<string, unknown>) => [
  {
    name: 'open-weekend',
    fields: [{ kind: 'standalone', name: 'day', inputType: 'radio' }, question] as never,
  },
]

describe('validateFormOptionConditions', () => {
  test('accepts options following another answer', () => {
    expect(
      validateFormOptionConditions(
        weekend({
          kind: 'standalone',
          name: 'workshop',
          inputType: 'select',
          options: [{ value: 'bread', visibleWhen: onSaturday }, { value: 'tasting' }],
        })
      )
    ).toBeUndefined()
  })

  test('refuses a condition reading a field the form lacks, naming form, field and name', () => {
    const refused = validateFormOptionConditions(
      weekend({
        kind: 'standalone',
        name: 'workshop',
        inputType: 'select',
        options: [{ value: 'bread', visibleWhen: { ...onSaturday, field: 'weekday' } }],
      })
    )
    expect(refused).toContain("forms 'open-weekend' field 'workshop' option 'bread'")
    expect(refused).toContain("'weekday'")
  })

  test('refuses a condition reading the question itself', () => {
    expect(
      validateFormOptionConditions(
        weekend({
          kind: 'table-field',
          column: 'pass',
          options: [{ value: 'family', visibleWhen: { ...onSaturday, field: 'pass' } }],
        })
      )
    ).toContain('the question itself')
  })

  test("refuses a condition on a ranking's option", () => {
    expect(
      validateFormOptionConditions(
        weekend({
          kind: 'standalone',
          name: 'preference',
          inputType: 'ranking',
          options: [{ value: 'bread', visibleWhen: onSaturday }],
        })
      )
    ).toContain("field 'preference': a ranking")
  })
})
