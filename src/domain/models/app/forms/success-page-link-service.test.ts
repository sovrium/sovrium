/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { successPageLinkOf } from './success-page-link-service'

describe('successPageLinkOf', () => {
  test('draws no link for a success page declaring neither key, nor for another success', () => {
    expect(successPageLinkOf({ type: 'successPage' })).toBeUndefined()
    expect(successPageLinkOf({ type: 'message', buttonLabel: 'Back' })).toBeUndefined()
    expect(successPageLinkOf(undefined)).toBeUndefined()
  })

  test('keeps the label and the declared path', () => {
    expect(
      successPageLinkOf({
        type: 'successPage',
        buttonLabel: 'Back to the shop',
        buttonHref: '/shop',
      })
    ).toEqual({ label: 'Back to the shop', href: '/shop' })
  })

  test('goes home when only the label is declared, and leaves the words to its caller otherwise', () => {
    expect(successPageLinkOf({ type: 'successPage', buttonLabel: 'Home' })).toEqual({
      label: 'Home',
      href: '/',
    })
    expect(successPageLinkOf({ type: 'successPage', buttonHref: '/next' })).toEqual({
      href: '/next',
    })
  })

  test('keeps an address a form may send its visitor to', () => {
    expect(successPageLinkOf({ type: 'successPage', buttonHref: 'https://example.com/a' })).toEqual(
      { href: 'https://example.com/a' }
    )
    expect(successPageLinkOf({ type: 'successPage', buttonHref: '?sent=1' })).toEqual({
      href: '?sent=1',
    })
  })

  test('sends any address leaving the site without a scheme, or carrying one it may not, home', () => {
    expect(successPageLinkOf({ type: 'successPage', buttonHref: '//evil.example' })?.href).toBe('/')
    expect(successPageLinkOf({ type: 'successPage', buttonHref: '/\\evil.example' })?.href).toBe(
      '/'
    )
    expect(
      successPageLinkOf({ type: 'successPage', buttonHref: 'javascript:alert(1)' })?.href
    ).toBe('/')
  })
})
