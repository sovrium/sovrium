/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { NavigationMenuTypeLiteral, navigationMenuFields } from './navigation-menu'

describe('NavigationMenuTypeLiteral', () => {
  test('decodes the literal value "navigation-menu"', () => {
    const result = Schema.decodeSync(NavigationMenuTypeLiteral)('navigation-menu')
    expect(result).toBe('navigation-menu')
  })

  test('rejects invalid values', () => {
    expect(() => Schema.decodeUnknownSync(NavigationMenuTypeLiteral)('other')).toThrow()
  })
})

describe('navigationMenuFields', () => {
  test('decodes openOnHover, triggerClassName and refuses an invalid openOnHover', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(navigationMenuFields))
    expect(decode({ openOnHover: true, triggerClassName: 'px-3' })).toEqual({
      openOnHover: true,
      triggerClassName: 'px-3',
    })
    expect(() => decode({ openOnHover: 'yes' })).toThrow('at ["openOnHover"]')
  })

  test('decodes layout bottom-bar beside the header default, and refuses another layout', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(navigationMenuFields))
    expect(decode({ layout: 'bottom-bar' }).layout).toBe('bottom-bar')
    expect(decode({ layout: 'header' }).layout).toBe('header')
    expect(() => decode({ layout: 'bottom-tabs' })).toThrow('at ["layout"]')
  })
})
