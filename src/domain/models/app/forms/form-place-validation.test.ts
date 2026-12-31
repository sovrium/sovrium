/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateFormPlaces } from './form-place-validation'

const TABLES = [
  {
    name: 'deliveries',
    fields: [
      { name: 'shipping_address', type: 'json' },
      { name: 'notes', type: 'single-line-text' },
    ],
  },
]

const form = (
  fields: ReadonlyArray<Record<string, unknown>>,
  mapping?: Record<string, string>
) => ({
  name: 'delivery-request',
  submitTo: { table: 'deliveries', ...(mapping === undefined ? {} : { mapping }) },
  fields: fields as never,
})

describe('validateFormPlaces', () => {
  test('refuses address settings on a question that is not an address', () => {
    expect(
      validateFormPlaces(
        [form([{ kind: 'standalone', name: 'landmark', inputType: 'short-text', address: {} }])],
        TABLES
      )
    ).toBe(
      "Form 'delivery-request': question 'landmark' sets address, which only an address question takes"
    )
  })

  test('refuses countries without suggestions', () => {
    expect(
      validateFormPlaces(
        [
          form([
            { kind: 'standalone', name: 'a', inputType: 'address', address: { countries: ['fr'] } },
          ]),
        ],
        TABLES
      )
    ).toBe(
      "Form 'delivery-request': question 'a' sets address.countries without address.autocomplete"
    )
  })

  test('refuses an address or a location mapped into a column of another type', () => {
    expect(
      validateFormPlaces(
        [form([{ kind: 'standalone', name: 'a', inputType: 'address' }], { a: 'notes' })],
        TABLES
      )
    ).toBe(
      "Form 'delivery-request': question 'a' is an address, which submitTo.mapping can write only into a json column; 'notes' is single-line-text"
    )
    expect(
      validateFormPlaces(
        [form([{ kind: 'standalone', name: 'b', inputType: 'location' }], { b: 'notes' })],
        TABLES
      )
    ).toContain('is a location, which submitTo.mapping can write only into a geolocation column')
  })

  test('accepts an address mapped into a json column', () => {
    expect(
      validateFormPlaces(
        [
          form(
            [
              {
                kind: 'standalone',
                name: 'a',
                inputType: 'address',
                address: { autocomplete: true },
              },
            ],
            {
              a: 'shipping_address',
            }
          ),
        ],
        TABLES
      )
    ).toBeUndefined()
  })
})
