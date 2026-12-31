/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AccordionTypeLiteral, accordionFields } from './accordion'

describe('AccordionTypeLiteral', () => {
  const decode = Schema.decodeUnknownSync(AccordionTypeLiteral)

  test('should accept "accordion"', () => {
    expect(decode('accordion')).toBe('accordion')
  })

  test('should reject other values', () => {
    expect(() => decode('collapsible')).toThrow()
  })
})

describe('accordionFields', () => {
  test('decodes accordionType, defaultOpen and refuses an invalid accordionType', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(accordionFields))
    expect(decode({ accordionType: 'multiple', defaultOpen: ['shipping'] })).toEqual({
      accordionType: 'multiple',
      defaultOpen: ['shipping'],
    })
    expect(() => decode({ accordionType: 'many' })).toThrow('at ["accordionType"]')
  })

  test('should include accordionType field', () => {
    expect(accordionFields.accordionType).toBeDefined()
  })

  test('should include defaultOpen field', () => {
    expect(accordionFields.defaultOpen).toBeDefined()
  })
})
