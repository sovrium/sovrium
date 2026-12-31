/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { TableDataProtectionSchema, type TableDataProtection } from './data-protection'

const decode = Schema.decodeUnknownSync(TableDataProtectionSchema)

describe('TableDataProtectionSchema', () => {
  test('accepts a block rule and a mask rule with the roles it reveals to', () => {
    const rules: TableDataProtection = decode([
      { detect: 'card-number', fields: ['notes'], action: 'block' },
      { detect: 'iban', action: 'mask', revealTo: ['billing'] },
    ])
    expect(rules.map((rule) => rule.action)).toEqual(['block', 'mask'])
  })

  test('refuses an unknown detector', () => {
    expect(() => decode([{ detect: 'passport', action: 'block' }])).toThrow()
  })

  test('refuses revealTo on a block rule', () => {
    expect(() =>
      decode([{ detect: 'card-number', action: 'block', revealTo: ['billing'] }])
    ).toThrow('`revealTo` belongs to a `mask` rule')
  })

  test('refuses an empty fields or revealTo list', () => {
    expect(() => decode([{ detect: 'email', fields: [], action: 'block' }])).toThrow(
      '`fields` lists no field'
    )
    expect(() => decode([{ detect: 'email', action: 'mask', revealTo: [] }])).toThrow(
      '`revealTo` lists no role'
    )
  })
})
