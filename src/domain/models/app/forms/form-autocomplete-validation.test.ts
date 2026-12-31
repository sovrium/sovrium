/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateFormAutocompleteHints } from './form-autocomplete-validation'

describe('validateFormAutocompleteHints', () => {
  test('accepts standard details, off included, and fields with no hint', () => {
    expect(
      validateFormAutocompleteHints({
        forms: [
          {
            name: 'newsletter',
            fields: [
              { kind: 'standalone', name: 'first', autocomplete: 'given-name' },
              { kind: 'table-field', column: 'email', autocomplete: 'off' },
              { kind: 'table-field', column: 'name' },
            ],
          },
        ],
      })
    ).toBeUndefined()
  })

  test('names the hosted form, the field and the value it refuses', () => {
    const refusal = validateFormAutocompleteHints({
      forms: [
        {
          name: 'newsletter',
          fields: [{ kind: 'standalone', name: 'work_email', autocomplete: 'e-mail' }],
        },
      ],
    })
    expect(refusal).toContain("form 'newsletter' field 'work_email'")
    expect(refusal).toContain('"e-mail"')
  })

  test('names a bound column by its column', () => {
    const refusal = validateFormAutocompleteHints({
      forms: [
        {
          name: 'signup',
          fields: [{ kind: 'table-field', column: 'phone', autocomplete: 'phone' }],
        },
      ],
    })
    expect(refusal).toContain("field 'phone'")
  })

  test('names a page form field, nested under another component', () => {
    const refusal = validateFormAutocompleteHints({
      pages: [
        {
          name: 'security',
          components: [
            {
              type: 'section',
              children: [{ type: 'form', fields: [{ field: 'pw', autocomplete: 'password' }] }],
            },
          ],
        },
      ],
    })
    expect(refusal).toContain("page 'security' form field 'pw'")
  })
})

describe('validateFormAutocompleteHints, beyond children', () => {
  test("checks a page form placed in a breakpoint's children", () => {
    const refusal = validateFormAutocompleteHints({
      pages: [
        {
          name: 'contact',
          components: [
            {
              type: 'section',
              responsive: {
                md: {
                  children: [{ type: 'form', fields: [{ field: 'mail', autocomplete: 'e-mail' }] }],
                },
              },
            },
          ],
        },
      ],
    } as never)
    expect(refusal).toContain("page 'contact' form field 'mail'")
  })

  test('checks a form inside a component template', () => {
    const refusal = validateFormAutocompleteHints({
      components: [
        {
          name: 'signup-card',
          type: 'card',
          children: [{ type: 'form', fields: [{ field: 'pw', autocomplete: 'pass' }] }],
        },
      ],
    })
    expect(refusal).toContain("component 'signup-card' form field 'pw'")
  })
})
