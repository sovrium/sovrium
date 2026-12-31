/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { toSafeClickDestination } from './click-destination'
import { toSafeContactAddress } from './contact-address-safety'

describe('toSafeClickDestination', () => {
  test.each([
    '/orders',
    '/a/b?c=d#e',
    'https://partners.example.org/help',
    'HTTPS://example.org',
    'mailto:sales@example.com',
    'tel:+33199001234',
    '#plans',
    '?billing=annual',
    'next',
  ])('follows %p as written', (address) => {
    expect(toSafeClickDestination(address)).toBe(address)
  })

  test.each([
    'javascript:alert(1)',
    ' javascript:void 0',
    'data:text/html,hi',
    '//evil.example',
    '/\\evil.example',
    'https://user:pw@example.org',
    'https://',
    'https:elsewhere.example',
    'vbscript:msgbox',
    '',
  ])('follows nothing for %p', (address) => {
    expect(toSafeClickDestination(address)).toBeUndefined()
  })

  test.each([
    'mailto:sales@example.com',
    'mailto:a%40b.c?subject=Hi',
    'tel:+33199001234',
    'MAILTO:a@b.c',
    'mailto:?subject=Hi',
    'tel:+33 1 99 00 12 34',
    'mailto:a@b.c#frag',
  ])('builds the contact address %p through the contact rule', (address) => {
    expect(toSafeClickDestination(address)).toBe(toSafeContactAddress(address))
  })

  test('follows nothing for a value that is not a string', () => {
    expect(toSafeClickDestination(undefined)).toBeUndefined()
    expect(toSafeClickDestination(42)).toBeUndefined()
  })
})
