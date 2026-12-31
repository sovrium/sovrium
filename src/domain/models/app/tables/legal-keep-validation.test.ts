/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateLegalKeep } from './legal-keep-validation'

const fields = [
  { name: 'number', type: 'single-line-text' },
  { name: 'issued_on', type: 'date' },
]

describe('validateLegalKeep', () => {
  test('accepts no keep, a date field, an intrinsic column, or no field at all', () => {
    expect(validateLegalKeep({ fields })).toBeUndefined()
    expect(validateLegalKeep({ fields, legalKeep: {} })).toBeUndefined()
    for (const field of ['issued_on', 'created_at', 'updated_at']) {
      expect(validateLegalKeep({ fields, legalKeep: { field } })).toBeUndefined()
    }
  })

  test('refuses a field the table has not, or one holding no date', () => {
    expect(validateLegalKeep({ fields, legalKeep: { field: 'paid_on' } })?.message).toContain(
      'names no field'
    )
    expect(validateLegalKeep({ fields, legalKeep: { field: 'number' } })?.message).toContain(
      'single-line-text field'
    )
  })

  test('refuses a keep beside a retention window', () => {
    const refusal = validateLegalKeep({ fields, legalKeep: {}, retention: { days: 30 } })
    expect(refusal?.message).toContain('contradict each other')
    expect(refusal?.path).toEqual(['legalKeep'])
  })
})
