/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { legalKeepPlanOf } from './legal-keep-service'

const table = (legalKeep?: { years: number; field?: string }) => ({
  fields: [
    { name: 'issued_on', type: 'date' },
    { name: 'signed_at', type: 'datetime' },
  ],
  ...(legalKeep === undefined ? {} : { legalKeep }),
})

describe('legalKeepPlanOf', () => {
  test('a table stating nothing keeps nothing', () => {
    expect(legalKeepPlanOf(undefined)).toBeUndefined()
    expect(legalKeepPlanOf(table())).toBeUndefined()
  })

  test('a date is compared by the day, any other field by the instant', () => {
    expect(legalKeepPlanOf(table({ years: 10, field: 'issued_on' }))).toEqual({
      years: 10,
      column: 'issued_on',
      compare: 'day',
    })
    expect(legalKeepPlanOf(table({ years: 5, field: 'signed_at' }))?.compare).toBe('instant')
    expect(legalKeepPlanOf(table({ years: 5, field: 'created_at' }))?.compare).toBe('instant')
  })

  test('no field counts from the erasure', () => {
    expect(legalKeepPlanOf(table({ years: 5 }))).toEqual({ years: 5, compare: 'instant' })
  })
})
