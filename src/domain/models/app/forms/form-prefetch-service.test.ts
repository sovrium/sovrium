/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { offeredPrefetchValues } from './form-prefetch-service'

const app = {
  tables: [
    {
      name: 'signups',
      fields: [
        { name: 'phone', type: 'single-line-text' },
        { name: 'company', type: 'single-select', options: ['Kiln Works', { value: 'Glaze' }] },
      ],
    },
  ],
}
const form = {
  submitTo: { table: 'signups' },
  fields: [
    { kind: 'table-field', column: 'phone' },
    { kind: 'table-field', column: 'company' },
    { kind: 'standalone', name: 'size', options: [{ value: 'S' }, { value: 'M' }] },
  ],
}

describe('offeredPrefetchValues', () => {
  test('fills each question from its column, as text', () => {
    expect(
      offeredPrefetchValues(
        app,
        form,
        { phone: 'mobile', company: 'firm' },
        {
          mobile: 612_345_678,
          firm: 'Glaze',
        }
      )
    ).toEqual({ phone: '612345678', company: 'Glaze' })
  })

  test('joins a table range filled through its column and its rangeEnd', () => {
    const stays = {
      tables: [
        {
          name: 'stays',
          fields: [
            { name: 'check_in', type: 'date' },
            { name: 'check_out', type: 'date' },
          ],
        },
      ],
    }
    const stayForm = {
      submitTo: { table: 'stays' },
      fields: [{ kind: 'table-field', column: 'check_in', rangeEnd: 'check_out' }],
    }
    expect(
      offeredPrefetchValues(
        stays,
        stayForm,
        { check_in: 'check_in', check_out: 'check_out' },
        { check_in: '2027-03-12', check_out: '2027-03-15' }
      )
    ).toEqual({
      check_in: { start: '2027-03-12', end: '2027-03-15' },
      check_out: '2027-03-15',
    })
  })

  test('leaves out a value a choice does not offer, an empty one and an unknown question', () => {
    expect(
      offeredPrefetchValues(
        app,
        form,
        { company: 'firm', size: 'size', nope: 'x', phone: 'p' },
        {
          firm: 'Weaving Collective',
          size: 'XL',
          x: 'y',
          p: '',
        }
      )
    ).toEqual({})
  })
})
