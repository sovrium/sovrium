/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  BusinessRuleExemptRolesSchema,
  BusinessRuleMessageSchema,
  BusinessRuleNameSchema,
} from './rules-base'

const decodeName = Schema.decodeUnknownSync(BusinessRuleNameSchema)
const decodeMessage = Schema.decodeUnknownSync(BusinessRuleMessageSchema)
const decodeRoles = Schema.decodeUnknownSync(BusinessRuleExemptRolesSchema)

describe('BusinessRuleNameSchema', () => {
  test('accepts a kebab-case name', () => {
    expect(decodeName('invoice-frozen-once-validated')).toBe('invoice-frozen-once-validated')
    expect(decodeName('lock2')).toBe('lock2')
  })

  test('refuses a name that is not kebab-case', () => {
    expect(() => decodeName('Invoice-Lock')).toThrow()
    expect(() => decodeName('invoice_lock')).toThrow()
    expect(() => decodeName('invoice--lock')).toThrow()
    expect(() => decodeName('-invoice')).toThrow()
    expect(() => decodeName('')).toThrow()
  })

  test('refuses a name longer than 50 characters', () => {
    expect(decodeName('a'.repeat(50))).toHaveLength(50)
    expect(() => decodeName('a'.repeat(51))).toThrow()
  })
})

describe('BusinessRuleMessageSchema', () => {
  test('accepts plain text and a translation key', () => {
    expect(decodeMessage("The number can't change.")).toBe("The number can't change.")
    expect(decodeMessage('$t:invoiceLocked')).toBe('$t:invoiceLocked')
  })

  test('refuses an empty or blank message', () => {
    expect(() => decodeMessage('')).toThrow()
    expect(() => decodeMessage('   ')).toThrow()
  })
})

describe('BusinessRuleExemptRolesSchema', () => {
  test('accepts a list of role names, empty included', () => {
    expect(decodeRoles(['accountant'])).toEqual(['accountant'])
    expect(decodeRoles([])).toEqual([])
  })

  test('refuses an empty role name', () => {
    expect(() => decodeRoles([''])).toThrow()
  })
})
